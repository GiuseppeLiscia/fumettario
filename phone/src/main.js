// Prova sul telefono in tre passi: SQLite, accesso a Google Drive, sincronizzazione vera.
import { GoogleDriveStorage, staticToken } from '../../frontend/src/sync/drive.js'
import { ROOT, sync } from '../../frontend/src/sync/engine.js'
import { downloadThumbs } from '../../frontend/src/sync/images.js'
import { applySchema, upgrade } from '../../frontend/src/sync/schema.js'
import { toText, uuid4 } from '../../frontend/src/sync/util.js'
import { openPhoneDb, phoneStats } from './sqlite-db.js'
import { openThumbFiles } from './thumb-files.js'

const $ = (id) => document.getElementById(id)
const log = (text) => {
  $('log').textContent += `${text}\n`
}
const secs = (from) => `${((performance.now() - from) / 1000).toFixed(2)} s`

function deviceId() {
  let id = localStorage.getItem('deviceId')
  if (!id) {
    id = `TEL-${uuid4().slice(0, 6)}`
    localStorage.setItem('deviceId', id)
  }
  return id
}

function drive() {
  const token = $('token').value.trim()
  if (!token) throw new Error('Incolla prima il token di accesso.')
  return new GoogleDriveStorage({ getToken: staticToken(token) })
}

// invoca un passo e ne mostra l'esito (anche l'errore completo: serve a capire cosa non va)
async function step(title, work) {
  log(`\n=== ${title}`)
  const started = performance.now()
  try {
    await work()
    log(`Fatto in ${secs(started)}`)
  } catch (error) {
    log(`ERRORE: ${error.constructor?.name ?? 'Errore'}: ${error.message ?? error}`)
  }
}

async function testSqlite() {
  const db = await openPhoneDb('prova')
  try {
    phoneStats.calls = 0
    phoneStats.ms = 0
    await db.run('DROP TABLE IF EXISTS t')
    await db.run('CREATE TABLE t (id INTEGER PRIMARY KEY, a TEXT, b REAL)')
    const t1 = performance.now()
    await db.transaction(async (run) => {
      for (let i = 0; i < 1000; i += 1) await run('INSERT INTO t (a, b) VALUES (?, ?)', [`riga ${i}`, i / 2])
    })
    log(`1000 inserimenti in una transazione: ${secs(t1)}`)
    const t2 = performance.now()
    for (let i = 0; i < 200; i += 1) await db.run('SELECT a, b FROM t WHERE id = ?', [i + 1])
    log(`200 letture singole: ${secs(t2)}`)
    const t3 = performance.now()
    const group = Array.from({ length: 1000 }, (_, i) => ({ statement: 'INSERT INTO t (a, b) VALUES (?, ?)', values: [`gruppo ${i}`, i] }))
    await db.transaction(async (_run, batch) => {
      await batch(group)
    })
    log(`1000 inserimenti a gruppi (executeSet): ${secs(t3)} — via usata: ${phoneStats.batchPath || '?'}`)
    log(`Righe (devono essere 2000): ${JSON.stringify(await db.run('SELECT count(*) FROM t'))}`)

    // quello che usa il motore: trigger, pragma_table_info, colonne aggiunte
    await db.run('DROP TABLE IF EXISTS series')
    await db.run('CREATE TABLE series (id INTEGER PRIMARY KEY, title TEXT NOT NULL)')
    await db.transaction((run) => upgrade(run, uuid4()))
    await db.run("INSERT INTO series (title) VALUES ('Prova')")
    log(`Trigger di sincronizzazione: ${JSON.stringify(await db.run('SELECT title, uuid, sync_ts FROM series'))}`)
    log(`Chiamate al plugin: ${phoneStats.calls}, media ${(phoneStats.ms / phoneStats.calls).toFixed(2)} ms ciascuna (le singole: la media non comprende i gruppi)`)
    log(`Come sono passate le istruzioni DDL: ${phoneStats.ddlPath}`)
  } finally {
    await db.close()
  }
}

async function pasteToken() {
  try {
    $('token').value = (await navigator.clipboard.readText()).trim()
    log(`Token incollato (${$('token').value.length} caratteri)`)
  } catch {
    log('Il telefono non permette di leggere gli appunti da qui: tocca a lungo il campo del token e scegli «Incolla».')
  }
}

async function listLibraries() {
  const storage = drive()
  const ids = await storage.listDirs(ROOT)
  const select = $('libs')
  select.innerHTML = ''
  for (const id of ids) {
    const raw = await storage.read(`${ROOT}/${id}/library.json`)
    const name = raw ? JSON.parse(toText(raw)).name : ''
    const option = document.createElement('option')
    option.value = id
    option.textContent = `${name || '(senza nome)'} – ${id.slice(0, 8)}`
    select.appendChild(option)
  }
  log(`Librerie nel cloud: ${ids.length}`)
}

async function runSync() {
  const library = $('libs').value
  if (!library) throw new Error('Elenca e scegli prima una libreria.')
  const storage = drive()
  const db = await openPhoneDb('fumettario')
  try {
    phoneStats.calls = 0
    phoneStats.ms = 0
    const has = await db.run("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'issue'")
    if (has[0][0] === 0) {
      const raw = await storage.read(`${ROOT}/${library}/schema.json`)
      if (!raw) throw new Error('Nel cloud manca schema.json: sincronizza prima dal computer con la versione nuova.')
      await db.transaction((run) => applySchema(run, JSON.parse(toText(raw))))
      log('Struttura delle tabelle creata dal cloud.')
    }
    const started = performance.now()
    const stats = await sync(db, storage, deviceId(), { adopt: library, progress: (text) => log(text) })
    log(`Gruppi di scrittura: ${phoneStats.batches} (${phoneStats.batchPath || 'nessuno'})`)
    log(`Sincronizzazione: ${secs(started)}`)
    log(JSON.stringify(stats))
    for (const table of ['series', 'issue', 'copies', 'stories', 'loans', 'creators', 'characters', 'list_values']) {
      log(`${table}: ${(await db.run(`SELECT count(*) FROM ${table}`))[0][0]}`)
    }
    await fetchThumbs(db, storage, library)
    log(`Tempo totale nel plugin: ${(phoneStats.ms / 1000).toFixed(1)} s, in ${phoneStats.calls} chiamate singole e ${phoneStats.batches} gruppi`)
  } finally {
    await db.close()
  }
}

function showMissing() {
  const calls = JSON.parse(localStorage.getItem('fumettario.phone.missing') ?? '[]')
  log(calls.length ? `Chiamate dell'interfaccia non ancora disponibili:\n${calls.join('\n')}` : 'Nessuna chiamata mancante finora.')
}

async function copyLog() {
  await navigator.clipboard.writeText($('log').textContent)
  log('Risultato copiato negli appunti.')
}

async function editTest() {
  const db = await openPhoneDb('fumettario')
  try {
    const has = await db.run("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'issue'")
    if (!has[0][0]) throw new Error('Il database del telefono è vuoto: premi prima «Sincronizza».')
    const rows = await db.run('SELECT id, title FROM issue ORDER BY id LIMIT 1')
    if (!rows.length) throw new Error('Non ci sono albi: sincronizza prima.')
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ')
    await db.run('UPDATE issue SET title = ? WHERE id = ?', [`Prova telefono ${stamp}`, rows[0][0]])
    log(`Albo ${rows[0][0]}: titolo cambiato (era: ${rows[0][1]}). Ora premi «Sincronizza»: la modifica parte verso il cloud.`)
  } finally {
    await db.close()
  }
}

// miniature delle copertine: dal cloud alla memoria dell'app (si scarica solo ciò che manca)
async function fetchThumbs(db, storage, library) {
  const started = performance.now()
  const files = await openThumbFiles()
  const stats = await downloadThumbs({ run: db.run, storage, library, files, progress: (text) => log(text) })
  log(`Miniature: ${stats.downloaded} scaricate, ${stats.present} già presenti, ${stats.missing} non ancora nel cloud (${secs(started)})`)
}

async function runThumbs() {
  const storage = drive()
  const db = await openPhoneDb('fumettario')
  try {
    const rows = await db.run("SELECT value FROM sync_meta WHERE key = 'library_id'")
    if (!rows.length) throw new Error('Sincronizza prima i dati.')
    await fetchThumbs(db, storage, rows[0][0])
  } finally {
    await db.close()
  }
}

async function resetDb() {
  const db = await openPhoneDb('fumettario')
  await db.remove()
  log('Database del telefono cancellato.')
}

$('btn-sqlite').addEventListener('click', () => step('Prova SQLite', testSqlite))
$('btn-paste').addEventListener('click', () => step('Incolla il token', pasteToken))
$('btn-libs').addEventListener('click', () => step('Librerie nel cloud', listLibraries))
$('btn-sync').addEventListener('click', () => step('Sincronizzazione', runSync))
$('btn-edit').addEventListener('click', () => step('Modifica di prova', editTest))
$('btn-thumbs').addEventListener('click', () => step('Miniature delle copertine', runThumbs))
$('btn-reset').addEventListener('click', () => step('Cancella il database', resetDb))
$('btn-copy').addEventListener('click', () => step('Copia il risultato', copyLog))
$('btn-missing').addEventListener('click', showMissing)
if (new URLSearchParams(location.search).get('messaggio') === 'vuoto') {
  log('Il database del telefono è vuoto: premi «Sincronizza» (dopo aver incollato il token) e poi «Apri la collezione».')
}
log(`Dispositivo: ${deviceId()}`)
