// Prova del download delle miniature con un cloud e un deposito di file finti.
import assert from 'node:assert/strict'
import { downloadThumbs, thumbName } from '../../frontend/src/sync/images.js'
import { openNodeDb } from './node_db.mjs'

const db = openNodeDb(':memory:', { objectRows: true })
await db.run('CREATE TABLE issue (id INTEGER PRIMARY KEY, cover_hash TEXT, back_cover_hash TEXT)')
await db.run('CREATE TABLE stories (id INTEGER PRIMARY KEY, image_hash TEXT)')
const h = (n) => `${String(n).padStart(64, '0')}.jpg`
for (let i = 1; i <= 120; i += 1) await db.run('INSERT INTO issue (cover_hash, back_cover_hash) VALUES (?, ?)', [h(i), i % 4 === 0 ? `${h(1000 + i).split('.')[0]}.png` : null])
await db.run('INSERT INTO stories (image_hash) VALUES (?), (?)', [h(1), h(5000)]) // una ripetuta, una nuova
await db.run('INSERT INTO issue (cover_hash) VALUES (NULL)')

const cloud = new Map()
for (let i = 1; i <= 120; i += 1) if (i !== 7) cloud.set(`fumettario/v1/L/thumbs/${thumbName(h(i))}`, new Uint8Array([i])) // la 7 non c'è
for (let i = 1; i <= 120; i += 1) if (i % 4 === 0) cloud.set(`fumettario/v1/L/thumbs/${thumbName(h(1000 + i))}`, new Uint8Array([9]))
cloud.set(`fumettario/v1/L/thumbs/${thumbName(h(5000))}`, new Uint8Array([8]))
const reads = []
const storage = { read: async (path) => { reads.push(path); return cloud.get(path) ?? null } }
const stored = new Map([[thumbName(h(2)), new Uint8Array([2])]]) // una già sul telefono
const files = { list: async () => new Set(stored.keys()), write: async (name, bytes) => stored.set(name, bytes) }

const logs = []
const stats = await downloadThumbs({ run: db.run, storage, library: 'L', files, workers: 5, progress: (t) => logs.push(t) })
// 120 copertine + 30 retro + 1 immagine di storia nuova (l'altra è la copertina 1) = 151 miniature, una già presente
assert.deepEqual(stats, { downloaded: 149, present: 1, missing: 1 })
assert.equal(stored.size, 150)
assert.ok(stored.has(thumbName(h(1))) && !stored.has(thumbName(h(7))))
assert.equal(reads.length, 150) // niente scaricamenti doppi né della miniatura già presente
assert.ok(logs.some((t) => t.includes('/150')))
// un secondo giro scarica solo ciò che mancava (la 7 non c'è ancora nel cloud)
reads.length = 0
cloud.set(`fumettario/v1/L/thumbs/${thumbName(h(7))}`, new Uint8Array([7]))
const again = await downloadThumbs({ run: db.run, storage, library: 'L', files, workers: 3 })
assert.deepEqual(again, { downloaded: 1, present: 150, missing: 0 })
assert.equal(reads.length, 1)
console.log('OK: 2 prove superate')
db.close()
