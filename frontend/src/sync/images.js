// Miniature delle copertine: il computer le pubblica nel cloud (thumbs/<sha256>.jpg), il telefono le scarica e le tiene.
// Funziona con qualunque archiviazione (`storage`, come per il motore) e qualunque deposito di file (`files`):
//   files.list()                -> Promise<Set di nomi già presenti>
//   files.write(name, bytes)    -> Promise
import { ROOT } from './engine.js'

const thumbName = (hash) => `${hash.split('.')[0]}.jpg`

// Impronte (sha256.estensione) di tutte le immagini che i record dichiarano
export async function declaredImages(run) {
  const rows = await run(
    `SELECT cover_hash FROM issue WHERE cover_hash IS NOT NULL
     UNION SELECT back_cover_hash FROM issue WHERE back_cover_hash IS NOT NULL
     UNION SELECT image_hash FROM stories WHERE image_hash IS NOT NULL`,
  )
  return rows.map((r) => r[0])
}

// Scarica le miniature che mancano, più file alla volta. Restituisce { downloaded, present, missing }.
export async function downloadThumbs({ run, storage, library, files, workers = 6, progress = null }) {
  const have = await files.list()
  const names = [...new Set((await declaredImages(run)).map(thumbName))]
  const todo = names.filter((n) => !have.has(n))
  const stats = { downloaded: 0, present: names.length - todo.length, missing: 0 }
  let next = 0
  const worker = async () => {
    for (;;) {
      const i = next
      next += 1
      if (i >= todo.length) return
      const bytes = await storage.read(`${ROOT}/${library}/thumbs/${todo[i]}`)
      if (bytes === null) stats.missing += 1 // il computer non l'ha ancora pubblicata
      else {
        await files.write(todo[i], bytes)
        stats.downloaded += 1
      }
      if (progress && (stats.downloaded + stats.missing) % 50 === 0) {
        progress(`Miniature scaricate: ${stats.downloaded + stats.missing}/${todo.length}`)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(workers, todo.length || 1)) }, worker))
  if (progress && todo.length) progress(`Miniature scaricate: ${todo.length}/${todo.length}`)
  return stats
}

export { thumbName }
