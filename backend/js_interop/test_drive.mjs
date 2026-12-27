// Prove del driver di Google Drive in JavaScript con un finto Drive, e del motore che ci lavora sopra.
//   node test_drive.mjs                        tutte le prove
//   node test_drive.mjs --dump DIR --db FILE   in più: salva l'albero dei file di Drive in DIR e il database di A in FILE
import assert from 'node:assert/strict'
import { argv } from 'node:process'
import { CloudAuthError, CloudError, GoogleDriveStorage } from '../../frontend/src/sync/drive.js'
import { contentDigest, sync } from '../../frontend/src/sync/engine.js'
import { applySchema } from '../../frontend/src/sync/schema.js'
import { openNodeDb } from './node_db.mjs'
import { fakeDrive } from './fake_drive.mjs'

const args = Object.fromEntries(argv.slice(2).reduce((acc, v, i, all) => (i % 2 === 0 ? [...acc, [v.replace(/^--/, ''), all[i + 1]]] : acc), []))
const enc = new TextEncoder()
const dec = new TextDecoder()

// stessa struttura di prova usata dai test Python
const SCHEMA = [
  'CREATE TABLE series (id INTEGER PRIMARY KEY, title VARCHAR NOT NULL, publisher_id INTEGER, start_year INTEGER, notes VARCHAR)',
  'CREATE TABLE issue (id INTEGER PRIMARY KEY, series_id INTEGER NOT NULL, number VARCHAR NOT NULL, title VARCHAR, genres VARCHAR, publisher VARCHAR, cover_url VARCHAR, back_cover_url VARCHAR)',
  'CREATE TABLE copies (id INTEGER PRIMARY KEY, issue_id INTEGER NOT NULL, status VARCHAR NOT NULL, notes VARCHAR, owner VARCHAR)',
  'CREATE TABLE stories (id INTEGER PRIMARY KEY, issue_id INTEGER NOT NULL, position INTEGER, title VARCHAR, updated_at VARCHAR, image_url VARCHAR)',
  'CREATE TABLE loans (id INTEGER PRIMARY KEY, copy_id INTEGER NOT NULL, issue_id INTEGER NOT NULL, borrower VARCHAR NOT NULL, loan_date DATE NOT NULL)',
  'CREATE TABLE saved_filters (id INTEGER PRIMARY KEY, name VARCHAR NOT NULL, definition VARCHAR NOT NULL)',
  'CREATE TABLE creators (id INTEGER PRIMARY KEY, issue_id INTEGER NOT NULL, role VARCHAR NOT NULL, name VARCHAR NOT NULL)',
  'CREATE TABLE characters (id INTEGER PRIMARY KEY, issue_id INTEGER NOT NULL, name VARCHAR NOT NULL)',
  'CREATE TABLE story_creators (id INTEGER PRIMARY KEY, story_id INTEGER NOT NULL, role VARCHAR NOT NULL, name VARCHAR NOT NULL)',
  'CREATE TABLE story_characters (id INTEGER PRIMARY KEY, story_id INTEGER NOT NULL, name VARCHAR NOT NULL)',
  'CREATE TABLE list_values (id INTEGER PRIMARY KEY, kind VARCHAR NOT NULL, name VARCHAR NOT NULL)',
]
const schema = { tables: SCHEMA.map((sql) => ({ name: /CREATE TABLE (\w+)/.exec(sql)[1], sql })), indexes: [] }

async function newDb(path = ':memory:') {
  const db = openNodeDb(path, { objectRows: true }) // righe come oggetti, come il plugin del telefono
  await db.transaction((run) => applySchema(run, schema))
  return db
}

function driveFor(fake, sleeps = []) {
  let cached = fake.state.valid
  const getToken = async (force) => {
    if (force) cached = fake.state.valid
    return cached
  }
  return new GoogleDriveStorage({ getToken, fetchFn: fake.fetchFn, sleep: async (ms) => { sleeps.push(ms) } })
}

let done = 0

// 1. scrittura nidificata, lettura, elenchi, sovrascrittura senza doppioni, cancellazione
{
  const fake = fakeDrive()
  const drive = driveFor(fake)
  assert.deepEqual(await drive.listDirs('fumettario/v1'), [])
  assert.equal(await drive.read('a/b/c.txt'), null)
  await drive.write('fumettario/v1/L1/library.json', enc.encode('{"x": 1}'))
  await drive.write('fumettario/v1/L1/devices/A/seg-000001.jsonl.gz', enc.encode('uno'))
  await drive.write('fumettario/v1/L1/devices/B/seg-000001.jsonl.gz', enc.encode('due'))
  assert.deepEqual(await drive.listDirs('fumettario/v1'), ['L1'])
  assert.deepEqual(await drive.listDirs('fumettario/v1/L1/devices'), ['A', 'B'])
  assert.deepEqual(await drive.listFiles('fumettario/v1/L1'), ['library.json'])
  assert.equal(dec.decode(await drive.read('fumettario/v1/L1/devices/B/seg-000001.jsonl.gz')), 'due')
  await drive.write('fumettario/v1/L1/library.json', enc.encode('{"x": 2}'))
  assert.equal(dec.decode(await drive.read('fumettario/v1/L1/library.json')), '{"x": 2}')
  assert.equal([...fake.state.files.values()].filter((f) => f.name === 'library.json').length, 1)
  await drive.remove('fumettario/v1/L1/devices/B/seg-000001.jsonl.gz')
  assert.equal(await drive.read('fumettario/v1/L1/devices/B/seg-000001.jsonl.gz'), null)
  await drive.remove('fumettario/v1/L1/non-esiste')
  const fresh = driveFor(fake) // un'altra sincronizzazione vede lo stesso
  assert.equal(dec.decode(await fresh.read('fumettario/v1/L1/library.json')), '{"x": 2}')
  await assert.rejects(() => drive.read('../x'), CloudError)
  done += 1
}

// 2. elenchi lunghi su più pagine
{
  const fake = fakeDrive()
  const drive = driveFor(fake)
  for (let i = 0; i < 10; i += 1) await drive.write(`f/blobs/f${i}.jpg`, new Uint8Array([i]))
  const names = await driveFor(fake).listFiles('f/blobs')
  assert.deepEqual(names, Array.from({ length: 10 }, (_, i) => `f${i}.jpg`).sort())
  assert.ok(fake.state.calls.filter((c) => c[2].includes('pageToken')).length >= 3)
  done += 1
}

// 3. token scaduto (401): si chiede un token nuovo e si riprova
{
  const fake = fakeDrive()
  const drive = driveFor(fake)
  await drive.write('x/y.bin', new Uint8Array([1, 2, 3]))
  fake.state.valid = 'AT-NUOVO' // Google non riconosce più il token che il driver ha in mano
  assert.deepEqual([...(await drive.read('x/y.bin'))], [1, 2, 3])
  assert.ok(fake.state.calls.length > 0)
  done += 1
}

// 4. limite di richieste e errori del server: nuovi tentativi con attesa crescente
{
  const fake = fakeDrive()
  const sleeps = []
  const drive = driveFor(fake, sleeps)
  await drive.write('x/y.bin', enc.encode('ciao'))
  fake.state.failOnce.push({ method: 'GET', needle: 'alt=media', statuses: [429, 503] })
  assert.equal(dec.decode(await drive.read('x/y.bin')), 'ciao')
  assert.equal(sleeps.length, 2)
  assert.ok(sleeps[1] > sleeps[0])
  done += 1
}

// 5. errori comprensibili: spazio esaurito, accesso negato
{
  const reply = (status, reason) => async () => new Response(JSON.stringify({ error: { code: status, message: 'm', errors: [{ reason }] } }), { status })
  const make = (fetchFn) => new GoogleDriveStorage({ getToken: async () => 'T', fetchFn, sleep: async () => {} })
  await assert.rejects(() => make(reply(403, 'storageQuotaExceeded')).write('x/y.bin', enc.encode('1')), (e) => e instanceof CloudError && e.message.includes('esaurito'))
  await assert.rejects(() => make(reply(403, 'forbidden')).listFiles('x'), CloudAuthError)
  await assert.rejects(() => make(reply(400, 'badRequest')).listFiles('x'), (e) => e instanceof CloudError && !(e instanceof CloudAuthError))
  done += 1
}

// 6. file grande (caricamento «resumable»)
{
  const fake = fakeDrive()
  const drive = driveFor(fake)
  const big = new Uint8Array(4 * 1024 * 1024 + 1000).map((_, i) => (i * 7) % 251)
  await drive.write('f/blobs/grande.bin', big)
  assert.deepEqual(await driveFor(fake).read('f/blobs/grande.bin'), big)
  await drive.write('f/blobs/grande.bin', big.slice().reverse())
  assert.deepEqual(await driveFor(fake).read('f/blobs/grande.bin'), big.slice().reverse())
  assert.ok(fake.state.calls.some((c) => c[1].startsWith('/upload/session/')))
  done += 1
}

// 7. il motore di sincronizzazione sopra il driver: due database JavaScript si scambiano i dati passando da Drive
const fake = fakeDrive()
const A = await newDb(args.db ?? ':memory:')
{
  await A.run("INSERT INTO series (title) VALUES ('Dylan Dog'), ('Tex')")
  await A.run("INSERT INTO issue (series_id, number, genres) SELECT id, '1', 'Horror' FROM series WHERE title = 'Dylan Dog'")
  await A.run("INSERT INTO issue (series_id, number, title) SELECT id, '2', 'Due' FROM series WHERE title = 'Dylan Dog'")
  await A.run("INSERT INTO issue (series_id, number) SELECT id, '1' FROM series WHERE title = 'Tex'")
  await A.run("INSERT INTO copies (issue_id, status) SELECT id, 'owned' FROM issue")
  await A.run("INSERT INTO creators (issue_id, role, name) SELECT id, 'Disegnatore', 'Stano' FROM issue WHERE number = '1'")
  await A.run("INSERT INTO list_values (kind, name) VALUES ('publisher', 'Bonelli')")
  const first = await sync(A, driveFor(fake), 'A', { name: 'Prova' })
  assert.equal(first.pushed, 2 + 3 + 3 + 1) // 2 serie, 3 albi, 3 copie, 1 valore di lista
  const libs = await driveFor(fake).listDirs('fumettario/v1')
  assert.equal(libs.length, 1)
  const B = await newDb()
  const second = await sync(B, driveFor(fake), 'B', { adopt: libs[0] })
  assert.equal(second.applied, 9)
  assert.equal(second.conflicts, 0)
  assert.equal(await contentDigest(A), await contentDigest(B))
  for (const [db, dev] of [[A, 'A'], [B, 'B'], [A, 'A']]) { // nessun rimbalzo
    const s = await sync(db, driveFor(fake), dev)
    assert.equal(s.pushed + s.applied, 0, `${dev}: ${JSON.stringify(s)}`)
  }
  await B.run("UPDATE issue SET title = 'Da B' WHERE number = '2'")
  await B.run("DELETE FROM copies WHERE id = (SELECT min(id) FROM copies)")
  await sync(B, driveFor(fake), 'B')
  await sync(A, driveFor(fake), 'A')
  assert.deepEqual(await A.run("SELECT title FROM issue WHERE number = '2'"), [['Da B']])
  assert.deepEqual(await A.run('SELECT count(*) FROM copies'), [[2]])
  assert.equal(await contentDigest(A), await contentDigest(B))
  done += 1
}

if (args.dump) {
  await fake.dump(args.dump)
  console.log(JSON.stringify({ library: (await driveFor(fake).listDirs('fumettario/v1'))[0] }))
}
A.close()
console.log(`OK: ${done} prove superate`)
