// Da righe SQLite a oggetti come quelli che restituiva il server (stessi nomi e tipi dei modelli).
const HIDDEN = new Set(['uuid', 'sync_ts', 'cover_hash', 'back_cover_hash', 'image_hash'])
// colonna dell'indirizzo, colonna dell'impronta: sul telefono l'indirizzo vero lo decide chi ha scaricato i file
const IMAGE_COLUMNS = {
  issue: [['cover_url', 'cover_hash'], ['back_cover_url', 'back_cover_hash']],
  stories: [['image_url', 'image_hash']],
}
let imageResolver = () => null
export const setImageResolver = (fn) => {
  imageResolver = fn
}
const cache = new Map()

export async function tableColumns(run, table) {
  if (!cache.has(table)) {
    const rows = await run('SELECT name, type FROM pragma_table_info(?)', [table])
    cache.set(table, rows.filter(([name]) => !HIDDEN.has(name)).map(([name, type]) => ({ name, type: String(type) })))
  }
  return cache.get(table)
}

export const resetColumnCache = () => cache.clear()

const convert = (value, type) => (value === null || value === undefined ? null : /^BOOL/i.test(type) ? Boolean(value) : value)

// Legge più entità con una sola query. parts: [{ key, table, alias }]; from: testo SQL da FROM in poi.
export async function selectEntities(run, parts, from, params = []) {
  const metas = []
  const fields = []
  for (const part of parts) {
    const cols = await tableColumns(run, part.table)
    metas.push(cols)
    // nomi unici: sul telefono le righe arrivano come oggetti e due colonne «id» si sovrapporrebbero
    for (const c of cols) fields.push(`${part.alias}.${c.name} AS f${fields.length}`)
    for (const [, hashCol] of IMAGE_COLUMNS[part.table] ?? []) fields.push(`${part.alias}.${hashCol} AS f${fields.length}`)
  }
  const rows = await run(`SELECT ${fields.join(', ')} ${from}`, params)
  return rows.map((row) => {
    let at = 0
    const out = {}
    parts.forEach((part, i) => {
      const obj = {}
      for (const c of metas[i]) {
        obj[c.name] = convert(row[at], c.type)
        at += 1
      }
      for (const [urlCol] of IMAGE_COLUMNS[part.table] ?? []) {
        const url = row[at] ? imageResolver(row[at]) : null
        if (url) obj[urlCol] = url
        at += 1
      }
      out[part.key] = obj
    })
    return out
  })
}

export async function selectObjects(run, table, tail = '', params = []) {
  const [alias] = [table[0]]
  const found = await selectEntities(run, [{ key: 'row', table, alias }], `FROM ${table} ${alias} ${tail}`, params)
  return found.map((f) => f.row)
}
