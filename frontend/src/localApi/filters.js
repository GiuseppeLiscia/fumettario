// Filtri avanzati sul telefono (come filter_engine.py e routers/filters.py).
import { HttpError } from './router.js'
import { selectObjects } from './serialize.js'

const TEXT = ['series', 'title', 'subtitle', 'plot', 'publisher', 'format', 'dimensions', 'language', 'color', 'variant', 'barcode', 'notes', 'condition', 'owner', 'storage_box', 'status']
const LISTS = ['genre', 'character', 'creator', 'story_title']
const NUMBERS = ['pages', 'year', 'cover_price', 'purchase_price', 'estimated_value', 'rating', 'times_read', 'index']
const TYPES = Object.fromEntries([['any', 'any'], ['number', 'issue_number'], ['is_read', 'bool'], ['tpb', 'bool'], ['purchase_date', 'date'], ['read_date', 'date'],
  ...TEXT.map((f) => [f, 'text']), ...LISTS.map((f) => [f, 'list']), ...NUMBERS.map((f) => [f, 'number'])])
const TEXT_OPS = ['contains', 'equals', 'not_equals', 'starts', 'ends', 'empty', 'not_empty']
const COMPARE = ['equals', 'not_equals', 'lt', 'gt', 'empty', 'not_empty']
const OPS = { text: TEXT_OPS, list: TEXT_OPS, any: TEXT_OPS.slice(0, 5), issue_number: [...TEXT_OPS, 'lt', 'gt'], number: COMPARE, date: COMPARE, bool: ['equals', 'not_equals'] }
const FOLDERS = ['series', 'publisher', 'format', 'color', 'owner', 'storage_box', 'year', 'genre', 'character', 'status', 'loan']

const fail = (message, status = 400) => { throw new HttpError(status, message) }
const isRole = (f) => typeof f === 'string' && f.startsWith('role:') && f.length > 5
const typeOf = (f) => (isRole(f) ? 'list' : TYPES[f] ?? fail(`Campo sconosciuto: ${f}`))

function compile(raw) {
  let count = 0
  const check = (node, depth) => {
    count += 1
    if (count > 200 || depth > 8) fail('Il filtro è troppo complesso')
    if (node?.type === 'group' && ['AND', 'OR'].includes(node.op) && Array.isArray(node.children ?? [])) (node.children ?? []).forEach((c) => check(c, depth + 1))
    else if (node?.type !== 'condition') fail('Filtro non valido')
    else if (!OPS[typeOf(node.field)].includes(node.op)) fail(`Confronto non valido per il campo ${node.field}`)
  }
  check(raw?.root, 0)
  if (raw.root.type !== 'group') fail('Filtro non valido')
  return { root: raw.root, cs: Boolean(raw.case_sensitive) }
}

function toNumber(raw) {
  let s = String(raw ?? '').replace(/\s/g, '')
  if (s.includes(',')) s = (s.includes('.') ? s.replace(/\./g, '') : s).replace(',', '.')
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '')
  return s && Number.isFinite(Number(s)) ? Number(s) : null
}

// intervallo [dal, al] in formato ISO da «g/m/aaaa», «aaaa-mm-gg», «m/aaaa» o «aaaa»
function dateRange(raw) {
  const s = String(raw ?? '').trim()
  const iso = (y, m, d) => {
    const date = new Date(Date.UTC(y, m - 1, d))
    return date.getUTCMonth() === m - 1 && date.getUTCDate() === Number(d) ? date.toISOString().slice(0, 10) : null
  }
  let m
  let span = null
  if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) span = [iso(+m[3], +m[2], +m[1]), iso(+m[3], +m[2], +m[1])]
  else if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) span = [iso(+m[1], +m[2], +m[3]), iso(+m[1], +m[2], +m[3])]
  else if ((m = /^(\d{1,2})\/(\d{4})$/.exec(s)) && +m[1] >= 1 && +m[1] <= 12) span = [iso(+m[2], +m[1], 1), iso(+m[2], +m[1], new Date(Date.UTC(+m[2], +m[1], 0)).getUTCDate())]
  else if (/^\d{4}$/.test(s)) span = [`${s}-01-01`, `${s}-12-31`]
  return span?.[0] ? span : null
}

function testText(op, actual, value, cs) {
  let a = String(actual ?? '')
  if (op === 'empty') return !a.trim()
  if (op === 'not_empty') return Boolean(a.trim())
  let v = value
  if (!cs) [a, v] = [a.toLowerCase(), v.toLowerCase()]
  return { contains: a.includes(v), equals: a === v, not_equals: a !== v, starts: a.startsWith(v), ends: a.endsWith(v) }[op]
}

function testMany(op, items, value, cs) {
  if (op === 'empty') return !items.length
  if (op === 'not_empty') return items.length > 0
  if (op === 'not_equals') return !items.some((i) => testText('equals', i, value, cs))
  return items.some((i) => testText(op, i, value, cs))
}

function testOrdered(op, actual, range) {
  const empty = actual == null || actual === ''
  if (op === 'empty') return empty
  if (op === 'not_empty') return !empty
  if (!range) return false
  if (empty) return op === 'not_equals'
  const [start, end] = range
  const inside = actual >= start && actual <= end
  return { equals: inside, not_equals: !inside, lt: actual < start, gt: actual > end }[op]
}

// true/false, oppure null se la condizione o il gruppo non è compilato
function evaluate(node, rec, cs) {
  let result
  if (node.type === 'group') {
    const results = (node.children ?? []).map((c) => evaluate(c, rec, cs)).filter((r) => r !== null)
    if (!results.length) return null
    result = node.op === 'AND' ? results.every(Boolean) : results.some(Boolean)
  } else {
    const { field, op } = node
    const value = String(node.value || '')
    if (!['empty', 'not_empty'].includes(op) && !value.trim()) return null
    const type = typeOf(field)
    if (type === 'any') {
      const all = [...TEXT, 'number', 'pages', 'year', 'cover_price', 'purchase_price', 'estimated_value'].map((k) => rec[k]).filter((v) => v != null && v !== '')
      result = testMany(op, [...all.map(String), ...LISTS.flatMap((k) => rec[k])], value, cs)
    } else if (type === 'list') result = testMany(op, isRole(field) ? rec.roles[field.slice(5).toLowerCase()] ?? [] : rec[field], value, cs)
    else if (type === 'text') result = testText(op, rec[field], value, cs)
    else if (type === 'issue_number' && (op === 'lt' || op === 'gt')) {
      const [a, b] = [parseInt(rec.number, 10), parseInt(value, 10)]
      result = op === 'lt' ? a < b : a > b
    } else if (type === 'issue_number') result = testText(op, rec.number, value, cs)
    else if (type === 'number') {
      const n = toNumber(value)
      result = testOrdered(op, rec[field] == null ? null : Number(rec[field]), n === null ? null : [n, n])
    } else if (type === 'date') result = testOrdered(op, rec[field], dateRange(value))
    else {
      const word = value.trim().toLowerCase()
      const wanted = ['si', 'sì', 'yes', 'true', '1', 'vero'].includes(word) ? true : ['no', 'false', '0', 'falso'].includes(word) ? false : null
      result = wanted !== null && (op === 'equals') === (Boolean(rec[field]) === wanted)
    }
  }
  return node.not ? !result : result
}

async function loadExtras(run) {
  const by = async (sql) => {
    const map = new Map()
    for (const [id, ...row] of await run(sql)) map.set(id, [...(map.get(id) ?? []), row])
    return map
  }
  return {
    creators: await by('SELECT issue_id AS i, role, name FROM creators UNION ALL SELECT s.issue_id, c.role, c.name FROM story_creators c JOIN stories s ON s.id = c.story_id'),
    characters: await by('SELECT issue_id AS i, name FROM characters UNION ALL SELECT s.issue_id, c.name FROM story_characters c JOIN stories s ON s.id = c.story_id'),
    stories: await by('SELECT issue_id, title FROM stories WHERE title IS NOT NULL ORDER BY position, id'),
    loans: await by('SELECT l.copy_id, l.borrower FROM loans l JOIN copies c ON c.id = l.copy_id AND c.issue_id = l.issue_id WHERE l.returned_date IS NULL'),
  }
}

function record({ copy, issue, series }, x) {
  const roles = {}
  const creator = []
  for (const [role, name] of x.creators.get(issue.id) ?? []) {
    (roles[String(role).toLowerCase()] ??= []).push(name)
    creator.push(name)
  }
  const pick = (from, keys) => Object.fromEntries(keys.map((k) => [k, from[k]]))
  return {
    ...pick(issue, ['title', 'subtitle', 'plot', 'publisher', 'format', 'dimensions', 'language', 'color', 'variant', 'barcode', 'number', 'pages', 'cover_price', 'tpb']),
    ...pick(copy, ['notes', 'condition', 'owner', 'storage_box', 'purchase_price', 'estimated_value', 'is_read', 'purchase_date', 'read_date']),
    series: series.title, year: issue.pub_year, rating: copy.rating || null, times_read: copy.times_read || 0, index: copy.id,
    status: copy.status === 'owned' ? 'Posseduto' : 'Lista desideri', statusRaw: copy.status, loan: x.loans.get(copy.id)?.[0]?.[0],
    genre: String(issue.genres ?? '').split(',').map((g) => g.trim()).filter(Boolean),
    character: (x.characters.get(issue.id) ?? []).map((r) => r[0]), creator, roles, story_title: (x.stories.get(issue.id) ?? []).map((r) => r[0]),
  }
}

function folderValues(rec, by) {
  if (isRole(by)) return rec.roles[by.slice(5).toLowerCase()] ?? []
  if (by === 'genre' || by === 'character') return rec[by].filter(Boolean)
  if (by === 'status') return [rec.statusRaw === 'wishlist' ? 'Lista desideri' : 'Nella collezione']
  const value = String(rec[by] ?? '').trim()
  return value ? [value] : []
}

export function registerFilterHandlers(router) {
  const toRow = ([id, name, definition]) => ({ id, name, definition: JSON.parse(definition) })
  const one = async (run, id) => {
    const [row] = await run('SELECT id, name, definition FROM saved_filters WHERE id = ?', [Number(id)])
    return row ? toRow(row) : fail('Filtro non trovato', 404)
  }
  const cleanName = (raw) => String(raw ?? '').split(/\s+/).filter(Boolean).join(' ').slice(0, 80) || fail('Il nome non può essere vuoto')
  const dump = (definition) => {
    compile(definition)
    const text = JSON.stringify(definition)
    return text.length > 60000 ? fail('Il filtro è troppo grande', 413) : text
  }

  router.add('GET', '/api/filters', async ({ run }) => (await run('SELECT id, name, definition FROM saved_filters')).map(toRow)
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase(), 'it') || a.id - b.id))
  router.add('POST', '/api/filters', async ({ run, body }) => {
    await run('INSERT INTO saved_filters (name, definition) VALUES (?, ?)', [cleanName(body.name), dump(body.definition)])
    return one(run, (await run('SELECT max(id) FROM saved_filters'))[0][0])
  })
  router.add('PATCH', '/api/filters/:id', async ({ run, params, body }) => {
    const old = await one(run, params.id)
    await run('UPDATE saved_filters SET name = ?, definition = ? WHERE id = ?',
      [body.name == null ? old.name : cleanName(body.name), body.definition == null ? JSON.stringify(old.definition) : dump(body.definition), old.id])
    return one(run, old.id)
  })
  router.add('DELETE', '/api/filters/:id', async ({ run, params }) => {
    await run('DELETE FROM saved_filters WHERE id = ?', [(await one(run, params.id)).id])
    return { ok: true }
  })
  router.add('GET', '/api/filter-fields', async ({ run }) => {
    const rows = await run('SELECT role FROM creators UNION SELECT role FROM story_creators')
    return { roles: rows.map((r) => r[0]).filter(Boolean).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase(), 'it')) }
  })

  router.add('POST', '/api/copies/query', async ({ run, body }) => {
    const filter = body.filter ? compile(body.filter) : null
    const by = body.folder_by
    if (by && !FOLDERS.includes(by) && !isRole(by)) fail('Cartella sconosciuta')
    const issues = new Map((await selectObjects(run, 'issue')).map((i) => [i.id, i]))
    const series = new Map((await selectObjects(run, 'series')).map((s) => [s.id, s]))
    const q = body.q?.trim().toLowerCase()
    let rows = (await selectObjects(run, 'copies'))
      .map((copy) => ({ copy, issue: issues.get(copy.issue_id) }))
      .filter((r) => r.issue && series.has(r.issue.series_id))
      .map((r) => ({ ...r, series: series.get(r.issue.series_id) }))
      .filter((r) => (!body.status || r.copy.status === body.status)
        && (body.series_id == null || r.issue.series_id === body.series_id)
        && (!q || `${r.series.title}\n${r.issue.title ?? ''}`.toLowerCase().includes(q)))
    if (filter || by) {
      const extras = await loadExtras(run)
      rows = rows.filter((r) => {
        const rec = record(r, extras)
        if (by && body.folder_value != null) {
          const values = folderValues(rec, by)
          if (body.folder_value === '__none__' ? values.length : !values.includes(body.folder_value)) return false
        }
        return !filter || evaluate(filter.root, rec, filter.cs) !== false
      })
    }
    const num = (i) => parseInt(i.number, 10) || 0
    return rows.sort((a, b) => a.series.title.toLowerCase().localeCompare(b.series.title.toLowerCase(), 'it')
      || num(a.issue) - num(b.issue) || String(a.issue.number).localeCompare(String(b.issue.number)) || a.issue.id - b.issue.id || a.copy.id - b.copy.id)
  })
}
