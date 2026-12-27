// Struttura di sincronizzazione: UUID, date di modifica, cancellazioni registrate (porta di sync_schema.py).
// Tutto passa da colonne e trigger di SQLite, quindi funziona con qualunque motore SQLite (Node, sqlite-wasm, nativo).
//
// L'oggetto `db` ha due metodi:
//   run(sql, params = [])   -> Promise<array di righe, ognuna un array di valori>
//   transaction(fn)         -> esegue fn(run) in una transazione (commit se riesce, rollback se lancia)

export const SCHEMA_VERSION = '3'
export const TRIGGER_VERSION = '1'

const NOW_MS = "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)"
const NEW_UUID =
  "lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2)" +
  " || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2)" +
  " || '-' || hex(randomblob(6)))"
const NOT_APPLYING = '(SELECT applying FROM sync_ctl) = 0'
const NEXT_TS = `max(${NOW_MS}, COALESCE(sync_ts, 0) + 1)`

export const RECORD_TABLES = {
  series: 'series',
  issue: 'issue',
  copies: 'copy',
  stories: 'story',
  loans: 'loan',
  saved_filters: 'saved_filter',
}
export const CHILD_TABLES = {
  creators: ['issue', 'issue_id'],
  characters: ['issue', 'issue_id'],
  story_creators: ['stories', 'story_id'],
  story_characters: ['stories', 'story_id'],
}
export const LIST_TABLE = 'list_values'
const IMAGE_HASH_COLUMNS = {
  issue: [['cover_hash', 'cover_url'], ['back_cover_hash', 'back_cover_url']],
  stories: [['image_hash', 'image_url']],
}

export async function tables(run) {
  return new Set((await run("SELECT name FROM sqlite_master WHERE type = 'table'")).map((r) => r[0]))
}

export async function columns(run, table) {
  return new Set((await run('SELECT name FROM pragma_table_info(?)', [table])).map((r) => r[0]))
}

export async function getMeta(run, key) {
  if (!(await tables(run)).has('sync_meta')) return null
  const rows = await run('SELECT value FROM sync_meta WHERE key = ?', [key])
  return rows.length ? rows[0][0] : null
}

export const libraryId = (run) => getMeta(run, 'library_id')

export async function setApplying(run, on) {
  await run('UPDATE sync_ctl SET applying = ?', [on ? 1 : 0])
}

export async function isCurrent(run) {
  return (await getMeta(run, 'schema')) === SCHEMA_VERSION && (await getMeta(run, 'triggers')) === TRIGGER_VERSION
}

function recordTriggers(table, kind) {
  return [
    `CREATE TRIGGER sync_${table}_ai AFTER INSERT ON ${table}
     WHEN NEW.uuid IS NULL OR NEW.sync_ts IS NULL
     BEGIN
       UPDATE ${table} SET uuid = COALESCE(uuid, ${NEW_UUID}), sync_ts = COALESCE(sync_ts, ${NOW_MS})
       WHERE rowid = NEW.rowid;
     END`,
    `CREATE TRIGGER sync_${table}_au AFTER UPDATE ON ${table}
     WHEN NEW.sync_ts IS OLD.sync_ts AND ${NOT_APPLYING}
     BEGIN
       UPDATE ${table} SET sync_ts = ${NEXT_TS} WHERE rowid = NEW.rowid;
     END`,
    `CREATE TRIGGER sync_${table}_ad AFTER DELETE ON ${table}
     WHEN OLD.uuid IS NOT NULL AND ${NOT_APPLYING}
     BEGIN
       INSERT OR REPLACE INTO sync_tombstones (uuid, type, ts) VALUES (OLD.uuid, '${kind}', ${NOW_MS});
     END`,
  ]
}

function childTriggers(table, parent, fk) {
  const bump = (row) => `UPDATE ${parent} SET sync_ts = ${NEXT_TS} WHERE id = ${row}.${fk};`
  return [
    `CREATE TRIGGER sync_${table}_ai AFTER INSERT ON ${table}
     WHEN NEW.uuid IS NULL
     BEGIN
       UPDATE ${table} SET uuid = ${NEW_UUID} WHERE rowid = NEW.rowid;
     END`,
    `CREATE TRIGGER sync_${table}_bi AFTER INSERT ON ${table}
     WHEN ${NOT_APPLYING}
     BEGIN
       ${bump('NEW')}
     END`,
    `CREATE TRIGGER sync_${table}_bu AFTER UPDATE ON ${table}
     WHEN ${NOT_APPLYING}
     BEGIN
       ${bump('NEW')}
     END`,
    `CREATE TRIGGER sync_${table}_bd AFTER DELETE ON ${table}
     WHEN ${NOT_APPLYING}
     BEGIN
       ${bump('OLD')}
     END`,
  ]
}

function listTriggers() {
  const t = LIST_TABLE
  const newKey = "NEW.kind || '|' || lower(NEW.name)"
  const oldKey = "OLD.kind || '|' || lower(OLD.name)"
  return [
    `CREATE TRIGGER sync_${t}_ai AFTER INSERT ON ${t}
     WHEN NEW.sync_ts IS NULL
     BEGIN
       UPDATE ${t} SET sync_ts = ${NOW_MS} WHERE rowid = NEW.rowid;
     END`,
    `CREATE TRIGGER sync_${t}_ak AFTER INSERT ON ${t}
     WHEN ${NOT_APPLYING}
     BEGIN
       DELETE FROM sync_tombstones WHERE uuid = ${newKey};
     END`,
    `CREATE TRIGGER sync_${t}_au AFTER UPDATE ON ${t}
     WHEN NEW.sync_ts IS OLD.sync_ts AND ${NOT_APPLYING}
     BEGIN
       UPDATE ${t} SET sync_ts = ${NEXT_TS} WHERE rowid = NEW.rowid;
     END`,
    `CREATE TRIGGER sync_${t}_ako AFTER UPDATE ON ${t}
     WHEN (OLD.kind != NEW.kind OR lower(OLD.name) != lower(NEW.name)) AND ${NOT_APPLYING}
     BEGIN
       INSERT OR REPLACE INTO sync_tombstones (uuid, type, ts) VALUES (${oldKey}, 'list', ${NOW_MS});
       DELETE FROM sync_tombstones WHERE uuid = ${newKey};
     END`,
    `CREATE TRIGGER sync_${t}_ad AFTER DELETE ON ${t}
     WHEN ${NOT_APPLYING}
     BEGIN
       INSERT OR REPLACE INTO sync_tombstones (uuid, type, ts) VALUES (${oldKey}, 'list', ${NOW_MS});
     END`,
  ]
}

// Porta un database allo schema di sincronizzazione (ripetibile: si può rilanciare dopo un'interruzione).
export async function upgrade(run, newLibraryId) {
  await run('CREATE TABLE IF NOT EXISTS sync_meta (key TEXT PRIMARY KEY, value TEXT)')
  await run('CREATE TABLE IF NOT EXISTS sync_ctl (applying INTEGER NOT NULL DEFAULT 0)')
  await run('INSERT INTO sync_ctl (applying) SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM sync_ctl)')
  await run('CREATE TABLE IF NOT EXISTS sync_tombstones (uuid TEXT PRIMARY KEY, type TEXT NOT NULL, ts INTEGER NOT NULL)')

  for (const [name] of await run("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'sync!_%' ESCAPE '!'")) {
    await run(`DROP TRIGGER IF EXISTS ${name}`)
  }

  const present = await tables(run)
  const withUuid = [...Object.keys(RECORD_TABLES), ...Object.keys(CHILD_TABLES)].filter((t) => present.has(t))
  const withTs = [...Object.keys(RECORD_TABLES), LIST_TABLE].filter((t) => present.has(t))

  for (const table of withUuid) {
    if (!(await columns(run, table)).has('uuid')) await run(`ALTER TABLE ${table} ADD COLUMN uuid TEXT`)
    await run(`UPDATE ${table} SET uuid = ${NEW_UUID} WHERE uuid IS NULL`)
    await run(`CREATE UNIQUE INDEX IF NOT EXISTS ux_${table}_uuid ON ${table} (uuid)`)
  }
  for (const table of withTs) {
    if (!(await columns(run, table)).has('sync_ts')) await run(`ALTER TABLE ${table} ADD COLUMN sync_ts INTEGER`)
    await run(`UPDATE ${table} SET sync_ts = ${NOW_MS} WHERE sync_ts IS NULL`)
  }
  for (const [table, pairs] of Object.entries(IMAGE_HASH_COLUMNS)) {
    if (!present.has(table)) continue
    const have = await columns(run, table)
    for (const [hashCol, urlCol] of pairs) {
      if (have.has(hashCol)) continue
      await run(`ALTER TABLE ${table} ADD COLUMN ${hashCol} TEXT`)
      if (have.has(urlCol)) {
        await run(`UPDATE ${table} SET sync_ts = max(${NOW_MS}, COALESCE(sync_ts, 0) + 1) WHERE ${urlCol} IS NOT NULL`)
      }
    }
  }

  for (const [table, kind] of Object.entries(RECORD_TABLES)) {
    if (present.has(table)) for (const sql of recordTriggers(table, kind)) await run(sql)
  }
  for (const [table, [parent, fk]] of Object.entries(CHILD_TABLES)) {
    if (present.has(table) && present.has(parent)) for (const sql of childTriggers(table, parent, fk)) await run(sql)
  }
  if (present.has(LIST_TABLE)) for (const sql of listTriggers()) await run(sql)

  await run("INSERT OR IGNORE INTO sync_meta (key, value) VALUES ('library_id', ?)", [newLibraryId])
  await run("INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('triggers', ?)", [TRIGGER_VERSION])
  await run("INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('schema', ?)", [SCHEMA_VERSION]) // per ultimo
}

// Crea (o completa) le tabelle della libreria a partire da schema.json, pubblicato dal computer nel cloud.
export async function applySchema(run, schema) {
  const present = await tables(run)
  for (const t of schema.tables) {
    if (!present.has(t.name)) {
      await run(t.sql.replace(/^CREATE TABLE /, 'CREATE TABLE IF NOT EXISTS '))
      continue
    }
    // tabella già presente: si aggiungono le colonne che mancano (struttura più recente sul computer)
    const want = `__want_${t.name}`
    await run(t.sql.replace(/^CREATE TABLE \S+/, `CREATE TEMP TABLE ${want}`))
    const have = await columns(run, t.name)
    for (const [name, type] of await run('SELECT name, type FROM pragma_table_info(?, ?)', [want, 'temp'])) {
      if (!have.has(name)) await run(`ALTER TABLE ${t.name} ADD COLUMN ${name} ${type}`)
    }
    await run(`DROP TABLE temp.${want}`)
  }
  for (const i of schema.indexes) {
    await run(i.sql.replace(/^CREATE (UNIQUE )?INDEX /, 'CREATE $1INDEX IF NOT EXISTS '))
  }
}
