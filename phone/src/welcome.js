// Primo avvio su un telefono vuoto: accesso a Google, scelta della collezione e primo download.
import { GoogleDriveStorage } from '../../frontend/src/sync/drive.js'
import { ROOT, sync } from '../../frontend/src/sync/engine.js'
import { downloadThumbs } from '../../frontend/src/sync/images.js'
import { applySchema, upgrade } from '../../frontend/src/sync/schema.js'
import { toText, uuid4 } from '../../frontend/src/sync/util.js'
import { syncGallery } from '../../frontend/src/localApi/gallery.js'
import baseSchema from './base-schema.json'

function add(parent, tag, text) {
  const el = document.createElement(tag)
  el.textContent = text
  el.style.cssText = tag === 'button' ? 'font-size:1.05rem;padding:14px;width:100%;margin:8px 0' : 'line-height:1.4'
  parent.appendChild(el)
  return el
}

export function showWelcome({ db, files, deviceId, authorize, store }) {
  const root = document.getElementById('root')
  root.textContent = ''
  const page = add(root, 'main', '')
  page.style.cssText = 'max-width:480px;margin:0 auto;padding:calc(env(safe-area-inset-top, 0px) + 32px) 20px 20px;text-align:center'
  add(page, 'h1', 'Benvenuto in Fumettario')
  add(page, 'p', 'Inizia subito, anche senza rete e senza account, oppure porta qui la collezione che hai sul computer.')
  const actions = add(page, 'div', '')
  const status = add(page, 'p', '')
  const say = (text) => { status.textContent = text }

  let token = null
  const getToken = async (force) => {
    token = await authorize({ interactive: true, invalidate: force && token ? token : undefined })
    return token
  }
  const storage = () => new GoogleDriveStorage({ getToken })

  const run = (button, work) => async () => {
    button.disabled = true
    try {
      await work()
    } catch (error) {
      say(error.message ?? String(error))
      button.disabled = false
    }
  }

  async function download(library) {
    const drive = storage()
    const has = await db.run("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'issue'")
    if (!has[0][0]) {
      const raw = await drive.read(`${ROOT}/${library}/schema.json`)
      if (!raw) throw new Error('Nel cloud manca una parte dei dati: sincronizza prima dal computer.')
      say('Preparo il database…')
      await db.transaction((r) => applySchema(r, JSON.parse(toText(raw))))
    }
    await sync(db, drive, deviceId(), { adopt: library, progress: say })
    await syncGallery({ run: db.run, storage: drive, library, files })
    say('Scarico le copertine: la prima volta può richiedere alcuni minuti…')
    await downloadThumbs({ run: db.run, storage: drive, library, files, progress: say })
    window.location.reload()
  }

  // collezione nuova sul telefono: la struttura è inclusa nell'app; il cloud si può collegare dopo
  async function create() {
    say('Preparo la collezione…')
    await db.transaction((r) => applySchema(r, baseSchema))
    await db.transaction((r) => upgrade(r, uuid4()))
    if (!(await db.run('SELECT count(*) FROM list_values'))[0][0]) {
      for (const [kind, name] of baseSchema.lists) await db.run('INSERT INTO list_values (kind, name) VALUES (?, ?)', [kind, name])
    }
    store.set('collection', '1')
    window.location.reload()
  }

  async function connect() {
    say('Collegamento a Google…')
    await getToken(false)
    store.set('cloudProvider', 'google')
    store.set('google', '1')
    const drive = storage()
    const libraries = []
    for (const id of await drive.listDirs(ROOT)) {
      const raw = await drive.read(`${ROOT}/${id}/library.json`)
      libraries.push({ id, name: (raw && JSON.parse(toText(raw)).name) || id.slice(0, 8) })
    }
    actions.textContent = ''
    if (!libraries.length) {
      say('In questo account non c’è ancora una collezione: sul computer apri «Sincronizzazione & Cloud», sincronizza e poi riprova.')
      const retry = add(actions, 'button', 'Riprova')
      retry.onclick = run(retry, connect)
      return
    }
    say('Scegli la collezione da portare sul telefono.')
    for (const { id, name } of libraries) {
      const button = add(actions, 'button', `Scarica «${name}»`)
      button.onclick = run(button, () => download(id))
    }
  }

  const fresh = add(actions, 'button', 'Inizia una nuova collezione')
  fresh.onclick = run(fresh, create)
  const start = add(actions, 'button', 'Ho già una collezione: accedi con Google')
  start.onclick = run(start, connect)
}
