// Copertine sul telefono: la foto resta nell'app finché la sincronizzazione non la porta nel cloud (blobs/ e thumbs/).
import { ROOT } from '../sync/engine.js'
import { sha256Hex } from '../sync/util.js'
import { HttpError } from './router.js'

const KEY = 'pendingImages'
const pending = (store) => JSON.parse(store.get(KEY) || '[]')
const COLUMNS = { front: ['cover_url', 'cover_hash'], back: ['back_cover_url', 'back_cover_hash'] }

export async function uploadPending({ store, files, storage, library }) {
  let sent = 0
  for (const hash of pending(store)) {
    const sha = hash.split('.')[0]
    const bytes = await files.readOriginal(hash)
    if (bytes) {
      await storage.write(`${ROOT}/${library}/blobs/${hash}`, bytes)
      await storage.write(`${ROOT}/${library}/thumbs/${sha}.jpg`, await files.readThumb(`${sha}.jpg`))
      sent += 1
    }
    store.set(KEY, JSON.stringify(pending(store).filter((h) => h !== hash)))
    await files.removeOriginal(hash)
  }
  return sent
}

export function registerCoverHandlers(router, { store, files, gcd }) {
  router.add('GET', '/api/account/storage', async ({ run }) => {
    // con SELECT: il telefono legge solo così (un PRAGMA diretto viene rifiutato)
    const [[bytes]] = await run('SELECT p.page_count * s.page_size AS bytes FROM pragma_page_count() AS p, pragma_page_size() AS s')
    // le immagini delle storie si riconoscono dall'impronta; tutto il resto sono copertine
    const stories = new Set()
    for (const table of ['stories', 'story_extra_images']) {
      const column = table === 'stories' ? 'image_hash' : 'image_url'
      const rows = await run(`SELECT ${column} FROM ${table} WHERE ${column} IS NOT NULL`).catch(() => [])
      for (const [hash] of rows) stories.add(String(hash).split('.')[0])
    }
    const sizes = { database: bytes, covers: 0, story_images: 0 }
    for (const { name, size } of (await files?.sizes?.()) ?? []) sizes[stories.has(name.split('.')[0]) ? 'story_images' : 'covers'] += size
    const info = await gcd?.info?.()
    if (info) sizes.indices = (info.size ?? 0) + (info.full_size ?? 0)
    const total = Object.values(sizes).reduce((a, b) => a + b, 0)
    return { database: 'Telefono', sizes, total, all_libraries: total }
  })

  const setImage = async (run, id, side, url, hash) => {
    const columns = COLUMNS[side ?? 'front']
    if (!columns) throw new HttpError(422, 'Lato non valido')
    if (!(await run('SELECT id FROM issue WHERE id = ?', [Number(id)])).length) throw new HttpError(404, 'Albo non trovato')
    await run(`UPDATE issue SET ${columns[0]} = ?, ${columns[1]} = ? WHERE id = ?`, [url, hash, Number(id)])
    return { ok: true }
  }

  router.add('POST', '/api/issues/:id/cover', async ({ run, params, query, body }) => {
    if (!files) throw new HttpError(400, 'Memoria delle immagini non disponibile')
    let image
    try {
      image = await files.prepare(body)
    } catch {
      throw new HttpError(400, 'Formato non supportato (usa JPEG, PNG o WebP)')
    }
    const sha = await sha256Hex(image.bytes)
    const hash = `${sha}.${image.ext}`
    await files.saveOriginal(hash, image.bytes)
    await files.write(`${sha}.jpg`, image.thumb)
    store.set(KEY, JSON.stringify([...new Set([...pending(store), hash])]))
    return setImage(run, params.id, query.get('side'), null, hash)
  })
  router.add('DELETE', '/api/issues/:id/cover', async ({ run, params, query }) => setImage(run, params.id, query.get('side'), null, null))
  router.add('POST', '/api/issues/:id/cover-url', async ({ run, params, body }) => {
    if (!/^https?:\/\//.test(body.url ?? '')) throw new HttpError(400, 'Indirizzo non valido')
    return setImage(run, params.id, body.side, body.url, null)
  })
}
