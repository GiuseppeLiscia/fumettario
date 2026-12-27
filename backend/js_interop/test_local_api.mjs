// Prove del livello locale /api con un database che ha la struttura vera dei modelli (colonne e tipi di models.py).
import assert from 'node:assert/strict'
import { createLocalFetch } from '../../frontend/src/localApi/index.js'
import { setImageResolver } from '../../frontend/src/localApi/serialize.js'
import { upgrade } from '../../frontend/src/sync/schema.js'
import { openNodeDb } from './node_db.mjs'

const SCHEMA = [
  'CREATE TABLE series (id INTEGER PRIMARY KEY, title VARCHAR NOT NULL, publisher_id INTEGER, start_year INTEGER, notes VARCHAR, uuid TEXT, sync_ts INTEGER)',
  `CREATE TABLE issue (id INTEGER PRIMARY KEY, series_id INTEGER NOT NULL, number VARCHAR NOT NULL, title VARCHAR, tpb BOOLEAN NOT NULL DEFAULT 0,
    genres VARCHAR, publisher VARCHAR, release_date DATE, cover_url VARCHAR, back_cover_url VARCHAR, barcode VARCHAR, uuid TEXT, sync_ts INTEGER,
    cover_hash TEXT, back_cover_hash TEXT)`,
  `CREATE TABLE copies (id INTEGER PRIMARY KEY, issue_id INTEGER NOT NULL, status VARCHAR NOT NULL, condition VARCHAR, is_read BOOLEAN NOT NULL DEFAULT 0,
    times_read INTEGER NOT NULL DEFAULT 0, rating INTEGER, read_date DATE, purchase_date DATE, storage_box VARCHAR, notes VARCHAR,
    owner VARCHAR, purchase_price FLOAT, purchase_currency VARCHAR NOT NULL DEFAULT 'EUR', estimated_value FLOAT, estimated_currency VARCHAR NOT NULL DEFAULT 'EUR', uuid TEXT, sync_ts INTEGER)`,
  'CREATE TABLE creators (id INTEGER PRIMARY KEY, issue_id INTEGER NOT NULL, role VARCHAR NOT NULL, name VARCHAR NOT NULL, sort_name VARCHAR, uuid TEXT)',
  'CREATE TABLE characters (id INTEGER PRIMARY KEY, issue_id INTEGER NOT NULL, name VARCHAR NOT NULL, sort_name VARCHAR, real_name VARCHAR, uuid TEXT)',
  'CREATE TABLE stories (id INTEGER PRIMARY KEY, issue_id INTEGER NOT NULL, position INTEGER, title VARCHAR, image_url VARCHAR, uuid TEXT, sync_ts INTEGER, image_hash TEXT)',
  'CREATE TABLE story_creators (id INTEGER PRIMARY KEY, story_id INTEGER NOT NULL, role VARCHAR NOT NULL, name VARCHAR NOT NULL, sort_name VARCHAR, uuid TEXT)',
  'CREATE TABLE story_characters (id INTEGER PRIMARY KEY, story_id INTEGER NOT NULL, name VARCHAR NOT NULL, sort_name VARCHAR, real_name VARCHAR, uuid TEXT)',
  'CREATE TABLE loans (id INTEGER PRIMARY KEY, copy_id INTEGER NOT NULL, issue_id INTEGER NOT NULL, borrower VARCHAR NOT NULL, loan_date DATE NOT NULL, returned_date DATE, notes VARCHAR, uuid TEXT, sync_ts INTEGER)',
  'CREATE TABLE saved_filters (id INTEGER PRIMARY KEY, name VARCHAR NOT NULL, definition VARCHAR NOT NULL, uuid TEXT, sync_ts INTEGER)',
  'CREATE TABLE list_values (id INTEGER PRIMARY KEY, kind VARCHAR NOT NULL, name VARCHAR NOT NULL, sync_ts INTEGER)',
]
const db = openNodeDb(':memory:', { objectRows: true }) // come il plugin del telefono
for (const sql of SCHEMA) await db.run(sql)
const q = (sql, params) => db.run(sql, params)
await q("INSERT INTO series (id, title, uuid, sync_ts) VALUES (1, 'Tex', 'u1', 1), (2, 'dylan dog', 'u2', 1), (3, 'Zagor', 'u3', 1)")
await q("INSERT INTO issue (id, series_id, number, title, tpb, uuid, sync_ts, cover_hash) VALUES (1, 1, '10', 'Dieci', 0, 'a', 1, 'h'), (2, 1, '2', 'Due', 1, 'b', 1, 'h'), (3, 1, '2bis', NULL, 0, 'c', 1, 'h'), (4, 2, '1', 'L''alba', 0, 'd', 1, 'h')")
await q("INSERT INTO copies (id, issue_id, status, is_read, purchase_price, purchase_currency, uuid, sync_ts) VALUES (1, 1, 'owned', 1, 5.5, 'EUR', 'x1', 1), (2, 2, 'owned', 0, 3, 'USD', 'x2', 1), (3, 3, 'wishlist', 0, NULL, 'EUR', 'x3', 1), (4, 4, 'owned', 0, 2, 'EUR', 'x4', 1)")
await q("INSERT INTO creators (issue_id, role, name, sort_name) VALUES (1, 'Disegni', 'Galep', 'Galep'), (1, 'Testi', 'Bonelli', 'Bonelli'), (4, 'Testi', 'Bonelli', 'Bonelli')")
await q("INSERT INTO characters (issue_id, name, sort_name, real_name) VALUES (1, 'Tex Willer', 'Willer', NULL)")
await q("INSERT INTO stories (id, issue_id, position, title) VALUES (1, 1, 0, 'Prima storia'), (2, 1, 1, 'Seconda')")
await q("INSERT INTO story_creators (story_id, role, name) VALUES (1, 'Disegni', 'Galep')")
await q("INSERT INTO loans (copy_id, issue_id, borrower, loan_date, returned_date) VALUES (1, 1, 'Marco', '2026-01-05', NULL), (1, 1, 'Anna', '2025-06-01', '2025-07-01'), (2, 1, 'Fuori', '2026-02-02', NULL)")
await q("INSERT INTO list_values (kind, name) VALUES ('genre', 'western'), ('genre', 'Horror'), ('publisher', 'Bonelli'), ('colore_sconosciuto', 'x')")
await q("INSERT INTO saved_filters (name, definition) VALUES ('Western', '{\"conditions\": []}')")

const store = new Map()
const missing = []
const locales = {
  'it-IT': { _meta: { name: 'Italiano', nativeName: 'Italiano', locale: 'it-IT' }, strings: {} },
  'en-US': { _meta: { name: 'Inglese', nativeName: 'English', locale: 'en-US' }, strings: { Ciao: 'Hello' } },
}
const localFetch = createLocalFetch({
  run: db.run, locales, store: { get: (k) => store.get(k), set: (k, v) => store.set(k, v) },
  realFetch: async () => new Response('esterno', { status: 200 }), onMissing: (m) => missing.push(m),
})
const get = async (path) => {
  const res = await localFetch(path)
  return { status: res.status, body: res.status === 204 ? null : await res.json() }
}
let done = 0

// accesso, lingua, traduzioni
assert.deepEqual((await get('/api/auth/status')).body, { username: 'Telefono', setup_needed: false })
assert.deepEqual((await get('/api/language')).body, { language: 'it-IT' })
await localFetch('/api/language', { method: 'PUT', body: JSON.stringify({ language: 'en-US' }) })
assert.deepEqual((await get('/api/language')).body, { language: 'en-US' })
assert.equal((await localFetch('/api/language', { method: 'PUT', body: JSON.stringify({ language: 'xx' }) })).status, 400)
const langs = (await get('/api/locales')).body
assert.deepEqual(langs.map((l) => [l.code, l.source, l.count]), [['it-IT', true, 0], ['en-US', false, 1]])
assert.deepEqual((await get('/api/locales/en-US')).body, { code: 'en-US', locale: 'en-US', strings: { Ciao: 'Hello' } })
assert.equal((await get('/api/locales/xx-XX')).status, 404)
done += 1

// copie: forma {copy, issue, series}, booleani veri, campi nascosti assenti, ordinamento come il server
{
  const { body } = await get('/api/copies')
  assert.deepEqual(body.map((r) => `${r.series.title}|${r.issue.number}`), ['dylan dog|1', 'Tex|2', 'Tex|2bis', 'Tex|10'])
  assert.equal(body[1].issue.tpb, true)
  assert.equal(body[0].issue.tpb, false)
  assert.equal(body[0].copy.is_read, false)
  assert.equal(body[3].copy.is_read, true)
  assert.ok(!('uuid' in body[0].copy) && !('sync_ts' in body[0].issue) && !('cover_hash' in body[0].issue))
  assert.equal(body[3].copy.purchase_price, 5.5)
  assert.equal(body[0].issue.release_date, null)
  done += 1
}
// filtri semplici: stato, serie, testo (anche sul titolo dell'albo, senza distinguere le maiuscole)
{
  assert.equal((await get('/api/copies?status=wishlist')).body.length, 1)
  assert.equal((await get('/api/copies?series_id=1')).body.length, 3)
  assert.deepEqual((await get('/api/copies?q=ALBA')).body.map((r) => r.issue.id), [4])
  assert.deepEqual((await get('/api/copies?q=tex')).body.length, 3)
  const r = await localFetch('/api/copies/query', { method: 'POST', body: JSON.stringify({ status: 'owned', q: '' }) })
  assert.equal((await r.json()).length, 3)
  const adv = await localFetch('/api/copies/query', { method: 'POST', body: JSON.stringify({ filter: { conditions: [{ field: 'x' }] } }) })
  assert.equal(adv.status, 400)
  done += 1
}
// serie, panoramica, albi di una serie, crediti, storie
{
  assert.deepEqual((await get('/api/series')).body.map((s) => s.title), ['Tex', 'Zagor', 'dylan dog']) // ordine binario come SQLite
  const ov = (await get('/api/series-overview')).body
  assert.deepEqual(ov.map((o) => [o.series.title, o.issues, o.copies]), [['Tex', 3, 3], ['Zagor', 0, 0], ['dylan dog', 1, 1]])
  assert.deepEqual((await get('/api/series/1/issues')).body.map((i) => i.number), ['2', '2bis', '10'])
  const cr = (await get('/api/issues/1/credits')).body
  assert.deepEqual(cr.creators.map((c) => c.name), ['Galep', 'Bonelli'])
  assert.equal(cr.characters[0].name, 'Tex Willer')
  const st = (await get('/api/issues/1/stories')).body
  assert.deepEqual(st.map((s) => [s.title, s.creators.length, s.characters.length]), [['Prima storia', 1, 0], ['Seconda', 0, 0]])
  assert.deepEqual((await get('/api/credit-suggestions')).body.creators.map((c) => c.name).sort(), ['Bonelli', 'Galep'])
  done += 1
}
// liste, filtri salvati, prestiti, statistiche, database
{
  const lists = (await get('/api/lists')).body
  assert.deepEqual(lists.genre, ['Horror', 'western'])
  assert.deepEqual(lists.publisher, ['Bonelli'])
  assert.ok(!('colore_sconosciuto' in lists) && Array.isArray(lists.owner))
  assert.deepEqual((await get('/api/filters')).body, [{ id: 1, name: 'Western', definition: { conditions: [] } }])
  assert.deepEqual((await get('/api/loans?open_only=true')).body.map((l) => l.borrower), ['Marco']) // «Fuori» ha il numero di copia ma un altro albo
  assert.equal((await get('/api/loans?copy_id=1')).body.length, 2)
  assert.equal((await get('/api/loans')).body[0].returned_date, null)
  assert.deepEqual((await get('/api/stats')).body, { series: 3, owned: 3, wishlist: 1, total_spent: { EUR: 7.5, USD: 3 }, estimated_value: {} })
  const dbs = (await get('/api/databases')).body
  assert.equal(dbs.active, 'Telefono')
  assert.equal(dbs.databases[0].issues, 4)
  done += 1
}
// le tre entità di una copia hanno ciascuna il proprio id e il proprio titolo (colonne con lo stesso nome)
{
  const { body } = await get('/api/copies?q=alba')
  assert.deepEqual([body[0].copy.id, body[0].issue.id, body[0].series.id], [4, 4, 2])
  assert.deepEqual([body[0].issue.title, body[0].series.title], ["L'alba", 'dylan dog'])
  assert.equal(body[0].issue.series_id, 2)
  assert.equal((await localFetch('/api/auth/logout', { method: 'POST' })).status, 200)
  done += 1
}
// copertine: l'indirizzo della miniatura sostituisce quello dell'albo solo dove il file c'è sul telefono
{
  await q("UPDATE issue SET cover_hash = 'aaa.jpg', cover_url = 'https://vecchio.it/x.jpg' WHERE id = 1")
  await q("UPDATE issue SET cover_hash = 'bbb.png' WHERE id = 2")
  setImageResolver((hash) => (hash === 'aaa.jpg' ? 'https://localhost/_capacitor_file_/aaa.jpg' : null))
  const { body } = await get('/api/copies')
  const byIssue = Object.fromEntries(body.map((r) => [r.issue.id, r.issue]))
  assert.equal(byIssue[1].cover_url, 'https://localhost/_capacitor_file_/aaa.jpg')
  assert.equal(byIssue[2].cover_url, null) // l'impronta c'è ma il file non è ancora sul telefono
  assert.equal(byIssue[3].cover_url, null)
  assert.ok(!('cover_hash' in byIssue[1]) && !('back_cover_hash' in byIssue[1]))
  setImageResolver(() => null)
  done += 1
}
// modifiche alle copie: aggiunta con i valori di partenza, modifica parziale, cancellazione con i prestiti; regole del server
{
  const send = (method, path, data) => localFetch(path, { method, body: data === undefined ? undefined : JSON.stringify(data) })
  const made = await (await send('POST', '/api/copies', { issue_id: 3, status: 'owned', notes: 'nuova', is_read: true })).json()
  assert.equal(made.issue_id, 3)
  assert.deepEqual([made.status, made.is_read, made.times_read, made.purchase_currency, made.notes], ['owned', true, 0, 'EUR', 'nuova'])
  assert.equal((await send('POST', '/api/copies', { issue_id: 999 })).status, 404)
  assert.equal((await send('POST', '/api/copies', { issue_id: 3, status: 'boh' })).status, 422)
  assert.equal((await send('POST', '/api/copies', { issue_id: 3, rating: 11 })).status, 422)
  assert.equal((await send('POST', '/api/copies', { issue_id: 3, purchase_currency: 'GBP' })).status, 422)
  const patched = await (await send('PATCH', `/api/copies/${made.id}`, { rating: 8, is_read: false, owner: 'Io' })).json()
  assert.deepEqual([patched.rating, patched.is_read, patched.owner, patched.notes], [8, false, 'Io', 'nuova']) // il resto non cambia
  assert.equal((await send('PATCH', '/api/copies/9999', { rating: 1 })).status, 404)
  assert.equal((await send('PATCH', `/api/copies/${made.id}`, { times_read: -1 })).status, 422)
  await q("INSERT INTO loans (copy_id, issue_id, borrower, loan_date) VALUES (?, 3, 'Luca', '2026-03-03')", [made.id])
  assert.equal((await send('DELETE', `/api/copies/${made.id}`)).status, 200)
  assert.equal((await q('SELECT count(*) FROM copies WHERE id = ?', [made.id]))[0][0], 0)
  assert.equal((await q('SELECT count(*) FROM loans WHERE copy_id = ?', [made.id]))[0][0], 0)
  assert.equal((await send('DELETE', `/api/copies/${made.id}`)).status, 404)
  done += 1
}
// le modifiche passano dai trigger di sincronizzazione: nuova riga con UUID, modifica con data nuova, cancellazione registrata
{
  await db.transaction((run) => upgrade(run, 'lib-di-prova'))
  const send = (method, path, data) => localFetch(path, { method, body: data === undefined ? undefined : JSON.stringify(data) })
  const made = await (await send('POST', '/api/copies', { issue_id: 3 })).json()
  const row = (await q('SELECT uuid, sync_ts FROM copies WHERE id = ?', [made.id]))[0]
  assert.match(row[0], /^[0-9a-f-]{36}$/)
  await new Promise((r) => setTimeout(r, 5))
  await send('PATCH', `/api/copies/${made.id}`, { notes: 'cambiata' })
  assert.ok((await q('SELECT sync_ts FROM copies WHERE id = ?', [made.id]))[0][0] > row[1])
  await send('DELETE', `/api/copies/${made.id}`)
  assert.deepEqual((await q('SELECT type FROM sync_tombstones WHERE uuid = ?', [row[0]])), [['copy']])
  done += 1
}
// ciò che non c'è ancora: errore leggibile e registro; gli indirizzi esterni passano
{
  const r = await get('/api/non-disponibile')
  assert.equal(r.status, 404)
  assert.match(r.body.detail, /telefono/)
  assert.deepEqual(missing, ['GET /api/non-disponibile'])
  const ext = await localFetch('https://example.com/x')
  assert.equal(await ext.text(), 'esterno')
  const up = await localFetch('/api/copies/query', { method: 'POST', body: new Blob(['x']) })
  assert.equal(up.status, 400)
  done += 1
}
db.close()
console.log(`OK: ${done} prove superate`)
