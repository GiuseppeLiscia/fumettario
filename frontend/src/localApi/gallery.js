// Immagini aggiuntive delle storie sul telefono: rotte e sincronizzazione (come gallery_sync.py).
// Nella tabella image_url contiene l'impronta del file («sha256.ext»).
import { ROOT } from '../sync/engine.js'
import { sha256Hex } from '../sync/util.js'
import { HttpError } from './router.js'

const thumb = (hash) => `${hash.split('.')[0]}.jpg`

export async function ensureGallery(run) {
  await run('CREATE TABLE IF NOT EXISTS story_extra_images (id INTEGER PRIMARY KEY AUTOINCREMENT, story_id INTEGER NOT NULL, image_url TEXT NOT NULL)')
  await run('CREATE TABLE IF NOT EXISTS gallery_base (story_uuid TEXT PRIMARY KEY, hashes TEXT NOT NULL)')
  await run('CREATE TRIGGER IF NOT EXISTS story_extra_images_ad AFTER DELETE ON stories BEGIN DELETE FROM story_extra_images WHERE story_id = OLD.id; END')
}

export async function syncGallery({ run, storage, library, files }) {
  await ensureGallery(run)
  const root = `${ROOT}/${library}`
  const raw = await storage.read(`${root}/gallery.json`)
  const remote = raw ? JSON.parse(new TextDecoder().decode(raw)) : {}
  const base = new Map((await run('SELECT story_uuid, hashes FROM gallery_base')).map(([u, h]) => [u, JSON.parse(h)]))
  const have = await files.list()
  let changed = false
  for (const [storyId, uid] of await run('SELECT id, uuid FROM stories WHERE uuid IS NOT NULL')) {
    const mine = new Map((await run('SELECT image_url, id FROM story_extra_images WHERE story_id = ?', [storyId])))
    const theirs = remote[uid] ?? []
    const old = base.get(uid) ?? []
    if (!mine.size && !theirs.length && !old.length) continue
    const merged = [...new Set([...theirs, ...mine.keys()])].filter((h) => (mine.has(h) && theirs.includes(h)) || !old.includes(h))
    for (const h of merged.filter((x) => !theirs.includes(x))) {
      const bytes = await files.readOriginal(h)
      if (!bytes) continue
      await storage.write(`${root}/blobs/${h}`, bytes)
      await storage.write(`${root}/thumbs/${thumb(h)}`, await files.readThumb(thumb(h)))
      await files.removeOriginal(h)
    }
    for (const h of merged) {
      // il telefono tiene solo la miniatura
      if (!have.has(thumb(h))) {
        const bytes = await storage.read(`${root}/thumbs/${thumb(h)}`)
        if (bytes) await files.write(thumb(h), bytes)
      }
      if (!mine.has(h)) await run('INSERT INTO story_extra_images (story_id, image_url) VALUES (?, ?)', [storyId, h])
    }
    for (const [h, rowId] of mine) if (!merged.includes(h)) await run('DELETE FROM story_extra_images WHERE id = ?', [rowId])
    await run('INSERT OR REPLACE INTO gallery_base (story_uuid, hashes) VALUES (?, ?)', [uid, JSON.stringify(merged)])
    if (JSON.stringify(merged) !== JSON.stringify(theirs)) {
      remote[uid] = merged
      changed = true
    }
  }
  if (changed) await storage.write(`${root}/gallery.json`, new TextEncoder().encode(JSON.stringify(remote)))
}

export function registerGalleryHandlers(router, { files }) {
  if (!files) return
  router.add('GET', '/api/stories/:id/images', async ({ run, params }) => {
    await ensureGallery(run)
    await files.list()
    const rows = await run('SELECT id, image_url FROM story_extra_images WHERE story_id = ? ORDER BY id', [Number(params.id)])
    return rows.map(([id, hash]) => ({ id, image_url: files.url(thumb(hash)) }))
  })
  router.add('POST', '/api/stories/:id/images', async ({ run, params, body }) => {
    await ensureGallery(run)
    if (!(await run('SELECT id FROM stories WHERE id = ?', [Number(params.id)])).length) throw new HttpError(404, 'Storia non trovata')
    const image = await files.prepare(body)
    const sha = await sha256Hex(image.bytes)
    const hash = `${sha}.${image.ext}`
    await files.saveOriginal(hash, image.bytes)
    await files.write(`${sha}.jpg`, image.thumb)
    await run('INSERT INTO story_extra_images (story_id, image_url) VALUES (?, ?)', [Number(params.id), hash])
    const [[id]] = await run('SELECT max(id) FROM story_extra_images')
    return { id, image_url: files.url(`${sha}.jpg`) }
  })
  router.add('DELETE', '/api/stories/:id/images/:image', async ({ run, params }) => {
    await run('DELETE FROM story_extra_images WHERE id = ? AND story_id = ?', [Number(params.image), Number(params.id)])
    return { ok: true }
  })
}
