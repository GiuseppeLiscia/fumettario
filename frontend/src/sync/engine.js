// Motore di sincronizzazione in JavaScript (porta di sync_engine.py): unione per record fra copie della stessa libreria.
// Stesso formato di file sul cloud del motore Python: i due si scambiano i dati senza distinzioni.
//
//   db       { run(sql, params), transaction(fn) }          (vedi schema.js)
//   storage  { listDirs, listFiles, read, write, remove, ensureDir }   tutte asincrone, i file sono Uint8Array
//
// Immagini: in questa versione viaggiano solo le impronte (cover_hash, ...) dentro i record; il trasferimento dei file
// (originali e miniature) si aggiunge a parte.
import { SCHEMA_VERSION, getMeta, isCurrent, libraryId, setApplying, upgrade } from './schema.js'
import { SyncError, canon, canonAscii, gunzip, gzip, now, sha1Hex, toBytes, toText, uuid4 } from './util.js'

export { SyncError }
export const ROOT = 'fumettario/v1'
export const NEW_LIBRARY = '__nuova__' // valore di `adopt`: crea una libreria nuova anche se nel cloud ce ne sono altre

const TYPES = [
  ['series', 'series'], ['issue', 'issue'], ['copy', 'copies'], ['story', 'stories'], ['loan', 'loans'],
  ['saved_filter', 'saved_filters'],
]
const TABLE = Object.fromEntries(TYPES)
const ORDER = { ...Object.fromEntries(TYPES.map(([typ], i) => [typ, i])), list: TYPES.length }
const REFS = {
  issue: { series_id: 'series' },
  copy: { issue_id: 'issue' },
  story: { issue_id: 'issue' },
  loan: { copy_id: 'copy', issue_id: 'issue' },
}
const CHILDREN = {
  issue: [['creators', 'creators', 'issue_id'], ['characters', 'characters', 'issue_id']],
  story: [['story_creators', 'creators', 'story_id'], ['story_characters', 'characters', 'story_id']],
}
const DEL_GUARD = {
  series: [['issue', 'series_id']],
  issue: [['copies', 'issue_id'], ['stories', 'issue_id'], ['loans', 'issue_id']],
  copy: [['loans', 'copy_id']],
}
const EXCLUDED = new Set(['id', 'uuid', 'sync_ts', 'cover_url', 'back_cover_url', 'image_url', 'publisher_id'])
const IMAGE_FIELDS = {
  issue: [['cover_url', 'cover_hash', 'ext_cover', 'cover'], ['back_cover_url', 'back_cover_hash', 'ext_back_cover', 'back']],
  story: [['image_url', 'image_hash', 'ext_image', 'story']],
}
const LOCAL_PREFIX = { cover: '/api/covers/', back: '/api/covers/', story: '/api/story-images/' }

const newStats = () => ({
  full_resync: false, missing_files: 0, missing_examples: [], images_up: 0, images_down: 0, applied: 0, ignored: 0,
  conflicts: 0, orphans: 0, merged: 0, refused_deletes: 0, pushed: 0, pulled_segments: 0, unreferenced: 0,
})

const newCtx = (run, batch = null, progress = null) => ({ run, batch, progress, cols: new Map(), pushTs: 0, trash: [], stats: newStats() })
const say = (progress, text) => progress && progress(text)
const bind = (v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v === undefined ? null : v)
const marks = (n) => Array(n).fill('?').join(', ')

async function meta(ctx, key, fallback = null) {
  const value = await getMeta(ctx.run, key)
  return value === null ? fallback : value
}

const setMeta = (ctx, key, value) =>
  ctx.run('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)', [key, String(value)])

async function ensureTables(run) {
  await run('CREATE TABLE IF NOT EXISTS sync_alias (from_uuid TEXT PRIMARY KEY, to_uuid TEXT NOT NULL)')
  await run('CREATE TABLE IF NOT EXISTS sync_applied (uuid TEXT PRIMARY KEY, ts INTEGER NOT NULL)')
  await run('CREATE TABLE IF NOT EXISTS sync_files (path TEXT PRIMARY KEY, size INTEGER, mtime INTEGER, hash TEXT)')
  await run(
    'CREATE TABLE IF NOT EXISTS sync_conflicts (id INTEGER PRIMARY KEY, uuid TEXT, type TEXT, kind TEXT, ' +
      'ts_local INTEGER, ts_remote INTEGER, payload TEXT, created_ts INTEGER)',
  )
}

async function dataCols(ctx, typ) {
  const key = `rec:${typ}`
  if (!ctx.cols.has(key)) {
    const refcols = new Set(Object.keys(REFS[typ] ?? {}))
    const all = (await ctx.run('SELECT name FROM pragma_table_info(?)', [TABLE[typ]])).map((r) => r[0])
    ctx.cols.set(key, all.filter((c) => !EXCLUDED.has(c) && !refcols.has(c)))
  }
  return ctx.cols.get(key)
}

async function childCols(ctx, table, fk) {
  const key = `child:${table}`
  if (!ctx.cols.has(key)) {
    const all = (await ctx.run('SELECT name FROM pragma_table_info(?)', [table])).map((r) => r[0])
    ctx.cols.set(key, all.filter((c) => c !== 'id' && c !== 'uuid' && c !== fk))
  }
  return ctx.cols.get(key)
}

async function alias(ctx, u) {
  for (let i = 0; i < 5; i += 1) {
    const rows = await ctx.run('SELECT to_uuid FROM sync_alias WHERE from_uuid = ?', [u])
    if (!rows.length) break
    u = rows[0][0]
  }
  return u
}

async function resolve(ctx, typ, u) {
  if (u === null || u === undefined) return null
  const rows = await ctx.run(`SELECT id FROM ${TABLE[typ]} WHERE uuid = ?`, [await alias(ctx, u)])
  return rows.length ? rows[0][0] : null
}

async function tombstone(ctx, u) {
  const rows = await ctx.run('SELECT ts FROM sync_tombstones WHERE uuid = ?', [u])
  return rows.length ? rows[0][0] : null
}

async function unpushed(ctx, u, lts) {
  return lts > ctx.pushTs && !(await ctx.run('SELECT 1 FROM sync_applied WHERE uuid = ? AND ts = ?', [u, lts])).length
}

async function conflict(ctx, typ, u, kind, tsLocal, tsRemote, payload) {
  ctx.stats.conflicts += 1
  await ctx.run(
    'INSERT INTO sync_conflicts (uuid, type, kind, ts_local, ts_remote, payload, created_ts) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [u, typ, kind, tsLocal, tsRemote, canon(payload), now()],
  )
}

// ---------- Lettura: da riga a record ----------

async function payload(ctx, typ, rid) {
  const table = TABLE[typ]
  const cols = await dataCols(ctx, typ)
  const row = (await ctx.run(`SELECT ${cols.join(', ')} FROM ${table} WHERE id = ?`, [rid]))[0]
  const d = {}
  cols.forEach((c, i) => { d[c] = row[i] })
  for (const [col, ptype] of Object.entries(REFS[typ] ?? {})) {
    const rows = await ctx.run(
      `SELECT uuid FROM ${TABLE[ptype]} WHERE id = (SELECT ${col} FROM ${table} WHERE id = ?)`, [rid])
    d[col.slice(0, -3)] = rows.length ? rows[0][0] : null
  }
  for (const [ctable, key, fk] of CHILDREN[typ] ?? []) {
    const ccols = await childCols(ctx, ctable, fk)
    const rows = await ctx.run(`SELECT ${ccols.join(', ')} FROM ${ctable} WHERE ${fk} = ? ORDER BY id`, [rid])
    d[key] = rows.map((r) => Object.fromEntries(ccols.map((c, i) => [c, r[i]])))
  }
  const fields = IMAGE_FIELDS[typ] ?? []
  if (fields.length) {
    const urls = (await ctx.run(`SELECT ${fields.map((f) => f[0]).join(', ')} FROM ${table} WHERE id = ?`, [rid]))[0]
    fields.forEach(([, hashCol, extKey, kind], i) => {
      const url = urls[i]
      const local = Boolean(url) && url.startsWith(LOCAL_PREFIX[kind])
      if (local && !d[hashCol]) delete d[hashCol] // file locale mancante: non si dice nulla sull'immagine
      else d[extKey] = url && !local ? url : null
    })
  }
  return d
}

async function collect(ctx, since) {
  const out = []
  for (const [typ, table] of TYPES) {
    const rows = await ctx.run(
      `SELECT id, uuid, sync_ts FROM ${table} WHERE sync_ts > ? AND NOT EXISTS ` +
        `(SELECT 1 FROM sync_applied a WHERE a.uuid = ${table}.uuid AND a.ts = ${table}.sync_ts) ORDER BY id`,
      [since],
    )
    for (const [rid, u, ts] of rows) {
      const d = await payload(ctx, typ, rid)
      if (Object.keys(REFS[typ] ?? {}).some((col) => d[col.slice(0, -3)] === null)) {
        ctx.stats.unreferenced += 1 // punta a un record che non esiste più: non si invia
        continue
      }
      out.push({ t: typ, id: u, ts, d })
    }
  }
  for (const [kind, name, ts] of await ctx.run('SELECT kind, name, sync_ts FROM list_values WHERE sync_ts > ? ORDER BY id', [since])) {
    const key = `${kind}|${name.toLowerCase()}`
    if (!(await ctx.run('SELECT 1 FROM sync_applied WHERE uuid = ? AND ts = ?', [key, ts])).length) {
      out.push({ t: 'list', id: key, ts, d: { kind, name } })
    }
  }
  const stones = await ctx.run(
    'SELECT uuid, type, ts FROM sync_tombstones t WHERE ts > ? AND NOT EXISTS ' +
      '(SELECT 1 FROM sync_applied a WHERE a.uuid = t.uuid AND a.ts = t.ts)',
    [since],
  )
  for (const [u, typ, ts] of stones) out.push({ t: typ, id: u, ts, del: true })
  return out
}

// Impronta del contenuto (per le prove). Con numeri decimali interi (5.0) può differire da quella di Python.
export async function contentDigest(db) {
  return db.transaction(async (run) => {
    const ctx = newCtx(run)
    const parts = []
    for (const [typ, table] of TYPES) {
      for (const [rid, u] of await run(`SELECT id, uuid FROM ${table} ORDER BY uuid`)) {
        const d = await payload(ctx, typ, rid)
        for (const key of ['creators', 'characters']) {
          if (key in d) d[key] = d[key].map(canon).sort().map((s) => JSON.parse(s))
        }
        for (const [, hashCol, extKey] of IMAGE_FIELDS[typ] ?? []) {
          if (!(hashCol in d)) d[hashCol] = null
          if (!(extKey in d)) d[extKey] = null
        }
        parts.push(`${typ}|${u}|${canon(d)}\n`)
      }
    }
    for (const [kind, name] of await run('SELECT kind, lower(name) FROM list_values ORDER BY kind, lower(name)')) {
      parts.push(`list|${kind}|${name}\n`)
    }
    return (await sha1Hex(parts.join(''))).slice(0, 12)
  })
}

// ---------- Scrittura: da record a riga ----------

async function dropImage(ctx, table, lid, urlCol, kind) {
  const rows = await ctx.run(`SELECT ${urlCol} FROM ${table} WHERE id = ?`, [lid])
  const url = rows.length ? rows[0][0] : null
  if (url && url.startsWith(LOCAL_PREFIX[kind])) ctx.trash.push({ table, id: lid, column: urlCol, url, kind })
}

async function applyImageFields(ctx, typ, lid, d) {
  const table = TABLE[typ]
  for (const [urlCol, hashCol, extKey, kind] of IMAGE_FIELDS[typ] ?? []) {
    if (!(extKey in d)) continue
    if (d[extKey]) {
      await dropImage(ctx, table, lid, urlCol, kind)
      await ctx.run(`UPDATE ${table} SET ${urlCol} = ? WHERE id = ?`, [d[extKey], lid])
    } else if (hashCol in d && d[hashCol] === null) {
      await dropImage(ctx, table, lid, urlCol, kind)
      await ctx.run(`UPDATE ${table} SET ${urlCol} = NULL WHERE id = ?`, [lid])
    }
  }
}

async function writeRow(ctx, typ, lid, u, ts, d) {
  const table = TABLE[typ]
  const cols = (await dataCols(ctx, typ)).filter((c) => c in d)
  const values = cols.map((c) => bind(d[c]))
  for (const [col, ptype] of Object.entries(REFS[typ] ?? {})) {
    const pid = await resolve(ctx, ptype, d[col.slice(0, -3)])
    if (pid === null) return null
    cols.push(col)
    values.push(pid)
  }
  if (lid === null) {
    await ctx.run(`INSERT INTO ${table} (${['uuid', 'sync_ts', ...cols].join(', ')}) VALUES (${marks(cols.length + 2)})`, [u, ts, ...values])
    lid = (await ctx.run(`SELECT id FROM ${table} WHERE uuid = ?`, [u]))[0][0]
  } else {
    const sets = ['sync_ts', ...cols].map((c) => `${c} = ?`).join(', ')
    await ctx.run(`UPDATE ${table} SET ${sets} WHERE id = ?`, [ts, ...values, lid])
  }
  for (const [ctable, key, fk] of CHILDREN[typ] ?? []) {
    await ctx.run(`DELETE FROM ${ctable} WHERE ${fk} = ?`, [lid])
    const ccols = await childCols(ctx, ctable, fk)
    for (const item of d[key] ?? []) {
      const have = ccols.filter((c) => c in item)
      await ctx.run(
        `INSERT INTO ${ctable} (${[fk, ...have].join(', ')}) VALUES (${marks(have.length + 1)})`,
        [lid, ...have.map((c) => bind(item[c]))],
      )
    }
  }
  await applyImageFields(ctx, typ, lid, d)
  return lid
}

const markApplied = (ctx, u, ts) => ctx.run('INSERT OR REPLACE INTO sync_applied (uuid, ts) VALUES (?, ?)', [u, ts])

async function insertSeries(ctx, u, ts, d) {
  const same = await ctx.run(
    'SELECT id, uuid FROM series WHERE lower(title) = lower(?) AND uuid != ? ORDER BY uuid LIMIT 1', [d.title || '', u])
  if (!same.length) return (await writeRow(ctx, 'series', null, u, ts, d)) !== null
  const [localId, localUuid] = same[0]
  ctx.stats.merged += 1
  if (localUuid < u) { // sopravvive quella locale; i riferimenti a `u` vanno su di lei
    await ctx.run('INSERT OR REPLACE INTO sync_alias (from_uuid, to_uuid) VALUES (?, ?)', [u, localUuid])
    return true
  }
  const newId = await writeRow(ctx, 'series', null, u, ts, d)
  const t = now()
  await ctx.run('UPDATE issue SET series_id = ?, sync_ts = max(?, COALESCE(sync_ts, 0) + 1) WHERE series_id = ?', [newId, t, localId])
  await ctx.run('DELETE FROM series WHERE id = ?', [localId])
  await ctx.run("INSERT OR REPLACE INTO sync_tombstones (uuid, type, ts) VALUES (?, 'series', ?)", [localUuid, t])
  await ctx.run('INSERT OR REPLACE INTO sync_alias (from_uuid, to_uuid) VALUES (?, ?)', [localUuid, u])
  return true
}

async function applyList(ctx, r) {
  const { id: key, ts, d } = r
  const rows = await ctx.run("SELECT id, sync_ts, name FROM list_values WHERE kind || '|' || lower(name) = ?", [key])
  if (rows.length) {
    const [lid, lts, lname] = rows[0]
    if (lts >= ts) {
      if (lname === d.name) await markApplied(ctx, key, lts) // già uguale: niente da rimandare
      ctx.stats.ignored += 1
      return
    }
    await ctx.run('UPDATE list_values SET name = ?, sync_ts = ? WHERE id = ?', [d.name, ts, lid])
  } else {
    await ctx.run('INSERT INTO list_values (kind, name, sync_ts) VALUES (?, ?, ?)', [d.kind, d.name, ts])
  }
  await markApplied(ctx, key, ts)
  ctx.stats.applied += 1
}

async function applyUpsert(ctx, r) {
  const { t: typ, id: u, ts, d } = r
  const tomb = await tombstone(ctx, u)
  if (tomb !== null && tomb >= ts) {
    ctx.stats.ignored += 1 // cancellato dopo (o nello stesso istante)
    return
  }
  if (typ === 'list') return applyList(ctx, r)
  const table = TABLE[typ]
  const local = await ctx.run(`SELECT id, sync_ts FROM ${table} WHERE uuid = ?`, [u])
  if (!local.length) {
    const ok = typ === 'series' ? await insertSeries(ctx, u, ts, d) : (await writeRow(ctx, typ, null, u, ts, d)) !== null
    if (!ok) {
      ctx.stats.orphans += 1 // il genitore non c'è più: si cancella ovunque
      await ctx.run('INSERT OR REPLACE INTO sync_tombstones (uuid, type, ts) VALUES (?, ?, ?)', [u, typ, now()])
      return
    }
    if ((await ctx.run(`SELECT 1 FROM ${table} WHERE uuid = ?`, [u])).length) await markApplied(ctx, u, ts)
    ctx.stats.applied += 1
    return
  }
  const [lid, lts] = local[0]
  const mine = await payload(ctx, typ, lid)
  if (canon(mine) === canon(d)) {
    ctx.stats.ignored += 1
    return
  }
  const remoteWins = ts > lts || (ts === lts && (await sha1Hex(canon(d))) > (await sha1Hex(canon(mine))))
  if (!remoteWins) {
    if (await unpushed(ctx, u, lts)) await conflict(ctx, typ, u, 'remoto_scartato', lts, ts, d)
    ctx.stats.ignored += 1
    return
  }
  if (await unpushed(ctx, u, lts)) await conflict(ctx, typ, u, 'locale_sovrascritto', lts, ts, mine)
  if ((await writeRow(ctx, typ, lid, u, ts, d)) === null) {
    ctx.stats.orphans += 1
    return
  }
  await markApplied(ctx, u, ts)
  ctx.stats.applied += 1
}

async function applyDelete(ctx, r) {
  const { t: typ, id: u, ts } = r
  const known = await tombstone(ctx, u)
  if (known !== null && known >= ts) {
    ctx.stats.ignored += 1
    return
  }
  if (typ === 'list') {
    const rows = await ctx.run("SELECT id, sync_ts FROM list_values WHERE kind || '|' || lower(name) = ?", [u])
    if (rows.length && rows[0][1] > ts) {
      ctx.stats.ignored += 1
      return
    }
    if (rows.length) await ctx.run('DELETE FROM list_values WHERE id = ?', [rows[0][0]])
  } else {
    const table = TABLE[typ]
    const rows = await ctx.run(`SELECT id, sync_ts FROM ${table} WHERE uuid = ?`, [u])
    if (rows.length) {
      const [lid, lts] = rows[0]
      if (lts > ts) { // modificato dopo la cancellazione: vince la modifica
        ctx.stats.ignored += 1
        return
      }
      for (const [ctable, col] of DEL_GUARD[typ] ?? []) {
        if ((await ctx.run(`SELECT 1 FROM ${ctable} WHERE ${col} = ? LIMIT 1`, [lid])).length) {
          ctx.stats.refused_deletes += 1 // qui ci sono ancora figli: la cancellazione non vale
          await conflict(ctx, typ, u, 'cancellazione_rifiutata', lts, ts, {})
          await ctx.run(`UPDATE ${table} SET sync_ts = max(?, COALESCE(sync_ts, 0) + 1) WHERE id = ?`, [now(), lid])
          return
        }
      }
      for (const [ctable, , fk] of CHILDREN[typ] ?? []) await ctx.run(`DELETE FROM ${ctable} WHERE ${fk} = ?`, [lid])
      await ctx.run(`DELETE FROM ${table} WHERE id = ?`, [lid])
    }
  }
  await ctx.run('INSERT OR REPLACE INTO sync_tombstones (uuid, type, ts) VALUES (?, ?, ?)', [u, typ, ts])
  await markApplied(ctx, u, ts)
  ctx.stats.applied += 1
}

// Applicazione veloce: sul telefono ogni chiamata a SQLite costa alcuni millisecondi, quindi i record nuovi (il caso
// tipico del primo collegamento) si preparano in memoria e si scrivono a gruppi, senza leggere il database una volta per
// record. Tutto ciò che richiede un confronto (righe già presenti, serie omonime, cancellazioni di righe esistenti)
// passa dal percorso lento, che ha le stesse regole.
async function createFast(ctx) {
  const ids = Object.fromEntries(TYPES.map(([typ]) => [typ, new Map()])) // uuid -> [id, sync_ts]
  const tomb = new Map() // uuid -> ts della cancellazione
  const aliases = new Map()
  const titles = new Map() // titolo di serie in minuscolo -> uuid
  const lists = new Map() // «tipo|nome» -> true
  let pending = []

  const loadIds = async (typ) => {
    ids[typ].clear()
    for (const [u, id, ts] of await ctx.run(`SELECT uuid, id, sync_ts FROM ${TABLE[typ]}`)) ids[typ].set(u, [id, ts])
  }
  const loadTomb = async () => {
    tomb.clear()
    for (const [u, ts] of await ctx.run('SELECT uuid, ts FROM sync_tombstones')) tomb.set(u, ts)
  }
  const loadAliases = async () => {
    aliases.clear()
    for (const [from, to] of await ctx.run('SELECT from_uuid, to_uuid FROM sync_alias')) aliases.set(from, to)
  }
  const loadTitles = async () => {
    titles.clear()
    for (const [title, u] of await ctx.run('SELECT lower(title), uuid FROM series')) titles.set(title, u)
  }
  const loadLists = async () => {
    lists.clear()
    for (const [key] of await ctx.run("SELECT kind || '|' || lower(name) FROM list_values")) lists.set(key, true)
  }
  for (const [typ] of TYPES) await loadIds(typ)
  await Promise.all([loadTomb(), loadAliases(), loadTitles(), loadLists()])

  const queue = (statement, values) => pending.push({ statement, values })
  const flush = async () => {
    if (!pending.length) return
    const batch = pending
    pending = []
    if (ctx.batch) await ctx.batch(batch)
    else for (const item of batch) await ctx.run(item.statement, item.values)
  }
  const resolveAlias = (u) => {
    for (let i = 0; i < 5 && aliases.has(u); i += 1) u = aliases.get(u)
    return u
  }
  const applied = (u, ts) => queue('INSERT OR REPLACE INTO sync_applied (uuid, ts) VALUES (?, ?)', [u, ts])

  // true = gestito qui; false = serve il percorso lento
  async function tryUpsert(r) {
    const { t: typ, id: u, ts, d } = r
    const stone = tomb.get(u)
    if (stone !== undefined && stone >= ts) {
      ctx.stats.ignored += 1
      return true
    }
    if (typ === 'list') {
      if (lists.has(u)) return false
      queue('INSERT INTO list_values (kind, name, sync_ts) VALUES (?, ?, ?)', [d.kind, d.name, ts])
      applied(u, ts)
      lists.set(u, true)
      ctx.stats.applied += 1
      return true
    }
    if (ids[typ].has(u)) return false
    if (typ === 'series' && titles.has((d.title || '').toLowerCase())) return false
    const refs = Object.entries(REFS[typ] ?? {})
    const parents = []
    for (const [col, ptype] of refs) {
      const given = d[col.slice(0, -3)]
      const parent = given === null || given === undefined ? null : resolveAlias(given)
      if (parent === null || !ids[ptype].has(parent)) { // il genitore non c'è più: si cancella ovunque
        ctx.stats.orphans += 1
        const t = now()
        queue('INSERT OR REPLACE INTO sync_tombstones (uuid, type, ts) VALUES (?, ?, ?)', [u, typ, t])
        tomb.set(u, t)
        return true
      }
      parents.push(parent)
    }
    const table = TABLE[typ]
    const cols = (await dataCols(ctx, typ)).filter((c) => c in d)
    const names = ['uuid', 'sync_ts', ...cols, ...refs.map(([col]) => col)]
    const slots = ['?', '?', ...cols.map(() => '?'), ...refs.map(([, ptype]) => `(SELECT id FROM ${TABLE[ptype]} WHERE uuid = ?)`)]
    queue(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${slots.join(', ')})`, [u, ts, ...cols.map((c) => bind(d[c])), ...parents])
    for (const [ctable, key, fk] of CHILDREN[typ] ?? []) {
      const ccols = await childCols(ctx, ctable, fk)
      for (const item of d[key] ?? []) {
        const have = ccols.filter((c) => c in item)
        queue(
          `INSERT INTO ${ctable} (${[fk, ...have].join(', ')}) VALUES ((SELECT id FROM ${table} WHERE uuid = ?), ${marks(have.length)})`,
          [u, ...have.map((c) => bind(item[c]))],
        )
      }
    }
    for (const [urlCol, , extKey] of IMAGE_FIELDS[typ] ?? []) {
      if (d[extKey]) queue(`UPDATE ${table} SET ${urlCol} = ? WHERE uuid = ?`, [d[extKey], u]) // indirizzo esterno
    }
    applied(u, ts)
    ids[typ].set(u, [null, ts])
    if (typ === 'series') titles.set((d.title || '').toLowerCase(), u)
    ctx.stats.applied += 1
    return true
  }

  async function tryDelete(r) {
    const { t: typ, id: u, ts } = r
    const known = tomb.get(u)
    if (known !== undefined && known >= ts) {
      ctx.stats.ignored += 1
      return true
    }
    if (typ === 'list' ? lists.has(u) : ids[typ].has(u)) return false
    queue('INSERT OR REPLACE INTO sync_tombstones (uuid, type, ts) VALUES (?, ?, ?)', [u, typ, ts])
    applied(u, ts)
    tomb.set(u, ts)
    ctx.stats.applied += 1
    return true
  }

  // dopo il percorso lento si riallinea ciò che può aver cambiato
  async function refresh(typ, u) {
    const rows = await ctx.run('SELECT ts FROM sync_tombstones WHERE uuid = ?', [u])
    if (rows.length) tomb.set(u, rows[0][0])
    else tomb.delete(u)
    if (typ === 'series') {
      await loadIds('series')
      await loadIds('issue')
      await Promise.all([loadTitles(), loadAliases(), loadTomb()])
    } else if (typ === 'list') {
      await loadLists()
    } else {
      const own = await ctx.run(`SELECT id, sync_ts FROM ${TABLE[typ]} WHERE uuid = ?`, [u])
      if (own.length) ids[typ].set(u, [own[0][0], own[0][1]])
      else ids[typ].delete(u)
    }
  }

  return {
    flush,
    async upsert(r) {
      if (await tryUpsert(r)) return
      await flush()
      await applyUpsert(ctx, r)
      await refresh(r.t, r.id)
    },
    async remove(r) {
      if (await tryDelete(r)) return
      await flush()
      await applyDelete(ctx, r)
      await refresh(r.t, r.id)
    },
  }
}

async function applyBatch(ctx, records) {
  const latest = new Map()
  for (const r of records) {
    const key = `${r.t}\u0000${r.id}`
    const old = latest.get(key)
    if (!old || r.ts > old.ts || (r.ts === old.ts && r.del)) latest.set(key, r)
  }
  const all = [...latest.values()]
  const ups = all.filter((r) => !r.del).sort((a, b) => ORDER[a.t] - ORDER[b.t] || a.ts - b.ts)
  const dels = all.filter((r) => r.del).sort((a, b) => ORDER[b.t] - ORDER[a.t] || a.ts - b.ts)
  const fast = await createFast(ctx)
  const total = ups.length + dels.length
  let n = 0
  const tick = () => {
    n += 1
    if (ctx.progress && n % 500 === 0) ctx.progress(`Applicati ${n} record su ${total}…`)
  }
  for (const r of ups) {
    await fast.upsert(r)
    tick()
  }
  await fast.flush()
  for (const r of dels) {
    await fast.remove(r)
    tick()
  }
  await fast.flush()
}

// ---------- Cloud: libreria, segmenti, ciclo completo ----------

async function segments(storage, lib, dev) {
  const folder = `${ROOT}/${lib}/devices/${dev}`
  const out = []
  for (const name of await storage.listFiles(folder)) {
    const m = /^seg-(\d+)\.jsonl\.gz$/.exec(name)
    if (m) out.push([Number(m[1]), `${folder}/${name}`])
  }
  return out.sort((a, b) => a[0] - b[0])
}

const COMPACT_FROM = 10 // con almeno tanti segmenti propri si compattano

async function compactedUpto(storage, lib, dev) {
  const raw = await storage.read(`${ROOT}/${lib}/devices/${dev}/compacted.json`)
  return raw ? JSON.parse(toText(raw)).upto : 0
}

// Riunisce i segmenti di un dispositivo (solo i propri), come compact() di sync_engine.py
export async function compact(storage, lib, dev) {
  const seg = await segments(storage, lib, dev)
  if (seg.length < COMPACT_FROM) return 0
  const latest = new Map()
  for (const [, path] of seg) {
    for (const r of await decode(await storage.read(path))) {
      const key = `${r.t}|${r.id}`
      const old = latest.get(key)
      latest.delete(key)
      latest.set(key, old && old.ts > r.ts ? old : r)
    }
  }
  const [last, target] = seg[seg.length - 1]
  await storage.write(`${ROOT}/${lib}/devices/${dev}/compacted.json`, toBytes(JSON.stringify({ upto: last })))
  await storage.write(target, await encode([...latest.values()]))
  for (const [, path] of seg.slice(0, -1)) await storage.remove(path)
  return seg.length - 1
}

async function encode(records) {
  return gzip(toBytes(records.map((r) => canonAscii(r) + '\n').join('')))
}

async function decode(bytes) {
  // si divide solo sui "\n": split(/\r?\n|\u2028/) spezzerebbe i testi che contengono U+2028 o U+0085
  return toText(await gunzip(bytes)).split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line))
}

async function resetCursors(ctx) {
  await ctx.run("DELETE FROM sync_meta WHERE key LIKE 'cursor:%' OR key IN ('push_ts', 'seq')")
  await ctx.run('DELETE FROM sync_applied')
  ctx.stats.full_resync = true
}

// Struttura delle tabelle per chi scarica da zero (come export_schema di sync_engine.py)
async function publishSchema(run, storage, lib) {
  const path = `${ROOT}/${lib}/schema.json`
  if ((await storage.read(path)) !== null) return // quella del computer non si tocca
  const own = "name NOT LIKE 'sqlite!_%' ESCAPE '!'"
  const tables = await run(`SELECT name, sql FROM sqlite_master WHERE type = 'table' AND ${own} AND name NOT LIKE 'sync!_%' ESCAPE '!' AND name != 'android_metadata' ORDER BY name`)
  const indexes = await run(`SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL AND ${own} AND name NOT LIKE 'ux!_%' ESCAPE '!' ORDER BY name`)
  await storage.write(path, toBytes(canon({
    format: 1, sync_schema: SCHEMA_VERSION,
    tables: tables.map(([name, sql]) => ({ name, sql })), indexes: indexes.map(([name, table, sql]) => ({ name, table, sql })),
  })))
}

async function ensureLibrary(ctx, storage, deviceId, adopt, name) {
  let lib = await libraryId(ctx.run)
  let raw = await storage.read(`${ROOT}/${lib}/library.json`)
  if (raw === null) {
    const others = await storage.listDirs(ROOT)
    if (others.length && !others.includes(lib) && adopt !== NEW_LIBRARY) {
      if (adopt === null || adopt === undefined) {
        throw new SyncError(`Nel cloud c'è già un'altra libreria (${others.join(', ')}): per collegarti indica quale usare.`)
      }
      if (!others.includes(adopt)) throw new SyncError(`La libreria ${adopt} non esiste nel cloud.`)
      await setMeta(ctx, 'library_id', adopt)
      lib = adopt
      raw = await storage.read(`${ROOT}/${lib}/library.json`)
    }
  }
  let info = raw ? JSON.parse(toText(raw)) : null
  if (info === null) { // libreria nuova in questo cloud
    info = { library_id: lib, name: name || '', schema: SCHEMA_VERSION, created: now(), cloud_id: uuid4() }
    await storage.write(`${ROOT}/${lib}/library.json`, toBytes(canon(info)))
  } else if (!info.cloud_id) { // creata da una versione precedente
    info.cloud_id = uuid4()
    await storage.write(`${ROOT}/${lib}/library.json`, toBytes(canon(info)))
  }
  if ((await meta(ctx, 'cloud_id')) !== info.cloud_id) {
    await resetCursors(ctx)
    await setMeta(ctx, 'cloud_id', info.cloud_id)
  }
  if ((await meta(ctx, 'device')) !== deviceId) { // questa copia del database era di un altro dispositivo
    await resetCursors(ctx)
    await setMeta(ctx, 'device', deviceId)
  }
  return lib
}

// Un ciclo completo: scarica e applica ciò che hanno scritto gli altri, poi invia le modifiche locali.
// Restituisce le statistiche; `trash` elenca le immagini locali da togliere (a cura di chi gestisce i file).
export async function sync(db, storage, deviceId, { adopt = null, name = null, progress = null, onTrash = null } = {}) {
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(deviceId || '')) {
    throw new SyncError('Il nome del dispositivo può contenere solo lettere, numeri, - e _.')
  }
  await ensureUpgraded(db)
  let stats = newStats()
  let lib = null
  await db.transaction(async (run, batch) => {
    const ctx = newCtx(run, batch, progress)
    await ensureTables(run)
    say(progress, 'Controllo del cloud…')
    lib = await ensureLibrary(ctx, storage, deviceId, adopt, name)
    ctx.pushTs = Number(await meta(ctx, 'push_ts', 0))
    const records = []
    const cursors = {}
    for (const dev of await storage.listDirs(`${ROOT}/${lib}/devices`)) {
      let cur = Number(await meta(ctx, `cursor:${dev}`, 0))
      if (dev === deviceId) cur = Math.max(cur, Number(await meta(ctx, 'seq', 0))) // dei propri si leggono solo quelli mai visti
      const fresh = (await segments(storage, lib, dev)).filter(([n]) => n > cur)
      for (const [i, [n]] of fresh.entries()) {
        const previous = i ? fresh[i - 1][0] : cur > 0 && dev !== deviceId ? cur : null
        if (previous !== null && n !== previous + 1 && n !== (await compactedUpto(storage, lib, dev))) {
          throw new SyncError(`Mancano dei segmenti di ${dev} (serve uno snapshot, non ancora implementato).`)
        }
      }
      for (const [n, path] of fresh) {
        records.push(...(await decode(await storage.read(path))))
        cursors[dev] = n
        ctx.stats.pulled_segments += 1
      }
    }
    if (records.length) {
      say(progress, `Applicazione di ${new Set(records.map((r) => `${r.t}|${r.id}`)).size} record…`)
      await setApplying(run, true)
      try {
        await applyBatch(ctx, records)
      } finally {
        await setApplying(run, false)
      }
    }
    for (const [dev, n] of Object.entries(cursors)) await setMeta(ctx, `cursor:${dev}`, n)
    stats = ctx.stats
    if (onTrash && ctx.trash.length) onTrash(ctx.trash)
  })
  await db.transaction(async (run) => { // invio
    const ctx = newCtx(run)
    say(progress, 'Invio delle modifiche…')
    const out = await collect(ctx, Number(await meta(ctx, 'push_ts', 0)))
    stats.unreferenced = ctx.stats.unreferenced
    if (out.length) {
      const seg = await segments(storage, lib, deviceId)
      const seq = Math.max(Number(await meta(ctx, 'seq', 0)), seg.length ? seg[seg.length - 1][0] : 0) + 1
      await storage.write(`${ROOT}/${lib}/devices/${deviceId}/seg-${String(seq).padStart(6, '0')}.jsonl.gz`, await encode(out))
      await setMeta(ctx, 'seq', seq)
      await setMeta(ctx, 'push_ts', Math.max(...out.map((r) => r.ts)))
      stats.pushed = out.length
    }
    await setMeta(ctx, 'last_sync', now())
  })
  await publishSchema(db.run, storage, lib)
  stats.compacted = await compact(storage, lib, deviceId)
  stats.library_id = lib
  return stats
}

async function ensureUpgraded(db) {
  const current = await db.transaction((run) => isCurrent(run))
  if (!current) await db.transaction((run) => upgrade(run, uuid4()))
}
