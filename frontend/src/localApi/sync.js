// /api/sync sul telefono: stesse risposte del server, per riusare il pannello «Sincronizzazione & Cloud».
import { GoogleDriveStorage } from '../sync/drive.js'
import { ROOT, sync } from '../sync/engine.js'
import { downloadThumbs } from '../sync/images.js'
import { toText } from '../sync/util.js'
import { ensureGallery, syncGallery } from './gallery.js'
import { uploadPending } from './covers.js'
import { HttpError } from './router.js'

const IDLE = { state: 'idle', message: '', stats: null, error: '', library: '', started: 0, finished: 0 }
const NAME = 'Telefono'

export function registerSyncHandlers(router, { store, cloud }) {
  let job = IDLE
  let token = null

  const getToken = async (force, interactive = false) => {
    token = await cloud.authorize({ interactive, invalidate: force && token ? token : undefined })
    return token
  }
  const storage = () => new GoogleDriveStorage({ getToken })
  const connected = () => store.get('cloudProvider') === 'google' && store.get('google') === '1'

  const status = async (run) => {
    const meta = Object.fromEntries(await run('SELECT key, value FROM sync_meta').catch(() => []))
    return {
      phone: true,
      provider: store.get('cloudProvider') ?? '',
      folder: '',
      google: { builtin: true, custom: false, client_id: '', configured: true, connected: store.get('google') === '1', login: 'idle', login_error: '' },
      library: { name: NAME, library_id: meta.library_id ?? '', synced_before: Boolean(meta.cloud_id), last_sync: meta.last_sync ? Number(meta.last_sync) : null },
      job,
    }
  }

  router.add('GET', '/api/sync/status', async ({ run }) => status(run))
  router.add('PUT', '/api/sync/provider', async ({ run, body }) => {
    if (!['', 'google'].includes(body.provider)) throw new HttpError(400, 'Servizio non valido')
    store.set('cloudProvider', body.provider)
    return status(run)
  })
  router.add('POST', '/api/sync/google/connect', async () => {
    try {
      await getToken(false, true)
    } catch (error) {
      throw new HttpError(400, error.message ?? String(error))
    }
    store.set('google', '1')
    return { url: '' }
  })
  router.add('POST', '/api/sync/google/disconnect', async ({ run }) => {
    store.set('google', '')
    token = null
    return status(run)
  })
  router.add('GET', '/api/sync/libraries', async () => {
    const drive = storage()
    const out = []
    for (const id of await drive.listDirs(ROOT)) {
      const raw = await drive.read(`${ROOT}/${id}/library.json`)
      out.push({ library_id: id, name: raw ? JSON.parse(toText(raw)).name ?? '' : '', devices: [] })
    }
    return out
  })
  router.add('POST', '/api/sync/run', async ({ run, body }) => {
    if (!connected()) throw new HttpError(400, 'Google Drive non è collegato.')
    if (job.state === 'running') throw new HttpError(409, 'Una sincronizzazione è già in corso.')
    const adopt = body.mode === 'adopt' ? body.library_id : body.mode === 'new' ? '__nuova__' : null
    job = { ...IDLE, state: 'running', library: NAME, started: Date.now() }
    const say = (message) => { job = { ...job, message } }
    // il lavoro prosegue da solo: il pannello legge lo stato ogni secondo
    const work = async () => {
      const drive = storage()
      // prima le foto nuove, così il computer le trova quando riceve i dati
      // solo se già collegato: una collezione nata sul telefono potrebbe ancora unirsi a un'altra libreria
      const meta = Object.fromEntries(await cloud.db.run('SELECT key, value FROM sync_meta'))
      const library = meta.cloud_id ? meta.library_id : null
      say('Invio delle copertine nuove…')
      let sent = library ? await uploadPending({ store, files: cloud.files, storage: drive, library }) : 0
      const stats = await sync(cloud.db, drive, cloud.deviceId(), { adopt, name: NAME, progress: say })
      sent += await uploadPending({ store, files: cloud.files, storage: drive, library: stats.library_id })
      await syncGallery({ run: cloud.db.run, storage: drive, library: stats.library_id, files: cloud.files })
      const thumbs = await downloadThumbs({ run: cloud.db.run, storage: drive, library: stats.library_id, files: cloud.files, progress: say })
      return {
        applied: stats.applied, pushed: stats.pushed, conflicts: stats.conflicts, compacted: stats.compacted, full_resync: stats.full_resync,
        images_down: thumbs.downloaded, images_up: sent, missing_files: 0,
      }
    }
    work().then(
      (stats) => { job = { ...job, state: 'done', message: '', stats, finished: Date.now() } },
      (error) => { job = { ...job, state: 'error', message: '', error: error.message ?? String(error), finished: Date.now() } },
    )
    return status(run)
  })

  // copertina originale: dalla memoria del telefono, oppure (se richiesto) dal cloud
  router.add('POST', '/api/sync/original', async ({ run, body }) => {
    // conta solo il nome del file: il percorso prima cambia secondo il telefono
    const sha = /([0-9a-f]{64})\.jpg/i.exec(body.src ?? '')?.[1].toLowerCase()
    if (!sha) throw new HttpError(400, `Immagine non riconosciuta: …${String(body.src).slice(-60)}`)
    await ensureGallery(run)
    const rows = await run(
      `SELECT cover_hash FROM issue WHERE cover_hash LIKE ?
       UNION SELECT back_cover_hash FROM issue WHERE back_cover_hash LIKE ?
       UNION SELECT image_hash FROM stories WHERE image_hash LIKE ?
       UNION SELECT image_url FROM story_extra_images WHERE image_url LIKE ?`,
      [`${sha}.%`, `${sha}.%`, `${sha}.%`, `${sha}.%`])
    const hash = rows[0]?.[0]
    if (!hash) throw new HttpError(404, 'Immagine non trovata')
    const saved = await cloud.files.fullUrl(hash)
    if (saved || !body.download) return { url: saved }
    if (!connected()) throw new HttpError(400, 'Collega prima Google Drive in Gestione Account.')
    const library = (await run("SELECT value FROM sync_meta WHERE key = 'library_id'"))[0]?.[0]
    const bytes = await storage().read(`${ROOT}/${library}/blobs/${hash}`)
    if (!bytes) throw new HttpError(404, "L'originale non è ancora nel cloud: sincronizza dal computer.")
    await cloud.files.saveFull(hash, bytes)
    return { url: await cloud.files.fullUrl(hash) }
  })

  return () => job.state === 'running'
}
