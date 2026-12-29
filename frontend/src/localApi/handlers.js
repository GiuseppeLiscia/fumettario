// Gestori delle chiamate /api per l'app del telefono (sola lettura nella prima versione).
// Ogni gestore riproduce la risposta del corrispondente router Python.
import { update } from './issues.js'
import { deleteIssueIfOrphan } from './lists.js'
import { HttpError } from './router.js'
import { selectEntities, selectObjects } from './serialize.js'

const LIST_KINDS = ['format', 'language', 'color', 'storage_box', 'genre', 'publisher', 'owner']

const numberKey = (number) => {
  const m = /^\s*(\d+)/.exec(number ?? '')
  return m ? [0, Number(m[1]), number] : [1, 0, number ?? '']
}
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const compareKeys = (a, b) => {
  for (let i = 0; i < a.length; i += 1) {
    const c = compare(a[i], b[i])
    if (c) return c
  }
  return 0
}

async function copiesView(run, { status, seriesId, q }) {
  const where = []
  const params = []
  if (status) {
    where.push('c.status = ?')
    params.push(status)
  }
  if (seriesId) {
    where.push('i.series_id = ?')
    params.push(Number(seriesId))
  }
  const text = (q ?? '').trim()
  if (text) {
    where.push("(lower(s.title) LIKE lower(?) OR lower(COALESCE(i.title, '')) LIKE lower(?))")
    params.push(`%${text}%`, `%${text}%`)
  }
  const found = await selectEntities(
    run,
    [{ key: 'copy', table: 'copies', alias: 'c' }, { key: 'issue', table: 'issue', alias: 'i' }, { key: 'series', table: 'series', alias: 's' }],
    `FROM copies c JOIN issue i ON c.issue_id = i.id JOIN series s ON i.series_id = s.id ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`,
    params,
  )
  const key = (r) => [r.series.title.toLowerCase(), numberKey(r.issue.number), r.issue.id, r.copy.id]
  return found.sort((a, b) => {
    const ka = key(a)
    const kb = key(b)
    return compare(ka[0], kb[0]) || compareKeys(ka[1], kb[1]) || compare(ka[2], kb[2]) || compare(ka[3], kb[3])
  })
}

const COPY_FIELDS = [
  'status', 'condition', 'purchase_price', 'purchase_date', 'estimated_value', 'notes', 'rating', 'storage_box', 'owner',
  'is_read', 'times_read', 'read_date', 'purchase_currency', 'estimated_currency',
]
const CURRENCIES = ['EUR', 'ITL', 'USD']
const bool = (v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v)

// stesse regole di CopyCreate / CopyUpdate del server (stato, voto, numero di letture, valute)
function checkCopyData(data, partial) {
  const out = {}
  for (const field of COPY_FIELDS) if (field in data && (!partial || data[field] !== undefined)) out[field] = data[field]
  if ('status' in out && !['owned', 'wishlist'].includes(out.status)) throw new HttpError(422, 'Stato non valido')
  if (out.rating !== null && out.rating !== undefined && !(Number.isInteger(out.rating) && out.rating >= 0 && out.rating <= 10)) {
    throw new HttpError(422, 'Il voto deve essere un numero da 0 a 10')
  }
  if (out.times_read !== null && out.times_read !== undefined && !(Number.isInteger(out.times_read) && out.times_read >= 0 && out.times_read <= 100000)) {
    throw new HttpError(422, 'Numero di letture non valido')
  }
  for (const field of ['purchase_currency', 'estimated_currency']) {
    if (field in out && out[field] !== null && !CURRENCIES.includes(out[field])) throw new HttpError(422, 'Valuta non valida')
  }
  return out
}

const oneCopy = async (run, id) => (await selectObjects(run, 'copies', 'WHERE c.id = ?', [Number(id)]))[0]

export function registerHandlers(router, { store, locales }) {
  // ---- accesso: sul telefono non c'è login
  router.add('GET', '/api/auth/status', async () => ({ username: 'Telefono', setup_needed: false }))
  router.add('POST', '/api/auth/logout', async () => ({ ok: true })) // sul telefono non c'è un accesso da chiudere
  router.add('GET', '/api/account', async () => ({ username: 'Telefono', display_name: 'Telefono', is_owner: true, role: 'owner' }))

  // ---- lingua e traduzioni (i file stanno dentro l'app; locales: codice -> { _meta, strings })
  const SOURCE = 'it-IT'
  router.add('GET', '/api/language', async () => ({ language: store.get('language') ?? SOURCE }))
  router.add('PUT', '/api/language', async ({ body }) => {
    if (!locales[body.language]) throw new HttpError(400, 'Lingua non disponibile')
    store.set('language', body.language)
    return { language: body.language }
  })
  router.add('GET', '/api/locales', async () =>
    Object.entries(locales)
      .map(([code, file]) => {
        const name = String(file._meta?.name ?? code)
        return {
          code, name, nativeName: String(file._meta?.nativeName ?? name), locale: String(file._meta?.locale ?? code),
          source: code === SOURCE, count: Object.keys(file.strings ?? {}).length,
        }
      })
      .sort((x, y) => Number(y.source) - Number(x.source) || x.name.localeCompare(y.name)))
  router.add('GET', '/api/locales/:code', async ({ params }) => {
    const file = locales[params.code]
    if (!file) throw new HttpError(404, 'Lingua non disponibile')
    return { code: params.code, locale: String(file._meta?.locale ?? params.code), strings: file.strings ?? {} }
  })

  // ---- database: sul telefono ce n'è uno solo
  router.add('GET', '/api/databases', async ({ run }) => {
    const count = await run('SELECT count(*) FROM issue').catch(() => [[null]])
    return { active: 'Telefono', databases: [{ name: 'Telefono', issues: count[0][0], size: 0, modified: null }] }
  })
  router.add('GET', '/api/settings', async () => ({ backup_auto: false, backup_keep: 5 }))

  // ---- collezione
  router.add('GET', '/api/copies', async ({ run, query }) =>
    copiesView(run, { status: query.get('status'), seriesId: query.get('series_id'), q: query.get('q') }))
  router.add('POST', '/api/copies/query', async ({ run, body }) => {
    if (body?.filter && (body.filter.groups?.length || body.filter.conditions?.length)) {
      throw new HttpError(400, 'I filtri avanzati non sono ancora disponibili sul telefono')
    }
    return copiesView(run, { status: body?.status, seriesId: body?.series_id, q: body?.q })
  })
  // ---- copie: aggiunta, modifica, cancellazione (le date di modifica le registrano i trigger di sincronizzazione)
  router.add('POST', '/api/copies', async ({ run, body }) => {
    const issue = await run('SELECT id FROM issue WHERE id = ?', [Number(body?.issue_id)])
    if (!issue.length) throw new HttpError(404, 'Albo non trovato')
    const data = {
      status: 'owned', is_read: false, times_read: 0, purchase_currency: 'EUR', estimated_currency: 'EUR',
      ...checkCopyData(body, false),
    }
    const cols = ['issue_id', ...Object.keys(data)]
    await run(`INSERT INTO copies (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, [Number(body.issue_id), ...Object.values(data).map(bool)])
    const id = (await run('SELECT max(id) FROM copies'))[0][0]
    return oneCopy(run, id)
  })
  router.add('PATCH', '/api/copies/:id', async ({ run, params, body }) => {
    if (!(await oneCopy(run, params.id))) throw new HttpError(404, 'Copia non trovata')
    const data = checkCopyData(body ?? {}, true)
    await update(run, 'copies', params.id, Object.fromEntries(Object.entries(data).map(([k, v]) => [k, bool(v)])))
    return oneCopy(run, params.id)
  })
  router.add('DELETE', '/api/copies/:id', async ({ run, params }) => {
    const copy = await oneCopy(run, params.id)
    if (!copy) throw new HttpError(404, 'Copia non trovata')
    await run('DELETE FROM loans WHERE copy_id = ?', [Number(params.id)])
    await run('DELETE FROM copies WHERE id = ?', [Number(params.id)])
    await deleteIssueIfOrphan(run, copy.issue_id)
    return { ok: true }
  })
  router.add('GET', '/api/series', async ({ run }) => selectObjects(run, 'series', 'ORDER BY s.title'))
  router.add('GET', '/api/series-overview', async ({ run }) => {
    const series = await selectObjects(run, 'series', 'ORDER BY s.title')
    // una sola query con i conteggi (nomi di colonna espliciti: il plugin del telefono restituisce oggetti)
    const counts = await run(
      `SELECT s.id AS series_id,
              (SELECT count(*) FROM issue i WHERE i.series_id = s.id) AS n_issues,
              (SELECT count(*) FROM copies c JOIN issue i ON c.issue_id = i.id WHERE i.series_id = s.id) AS n_copies
       FROM series s`,
    )
    const byId = new Map(counts.map((row) => [row[0], row]))
    return series.map((s) => ({ series: s, issues: byId.get(s.id)?.[1] ?? 0, copies: byId.get(s.id)?.[2] ?? 0 }))
  })
  router.add('GET', '/api/series/:id/issues', async ({ run, params }) => {
    const found = await selectObjects(run, 'issue', 'WHERE i.series_id = ?', [Number(params.id)])
    return found.sort((a, b) => compareKeys(numberKey(a.number), numberKey(b.number)) || a.id - b.id)
  })
  router.add('GET', '/api/issues/:id/credits', async ({ run, params }) => ({
    creators: await selectObjects(run, 'creators', 'WHERE c.issue_id = ? ORDER BY c.id', [Number(params.id)]),
    characters: await selectObjects(run, 'characters', 'WHERE c.issue_id = ? ORDER BY c.id', [Number(params.id)]),
  }))
  router.add('GET', '/api/issues/:id/stories', async ({ run, params }) => {
    const stories = await selectObjects(run, 'stories', 'WHERE s.issue_id = ? ORDER BY s.position, s.id', [Number(params.id)])
    const ids = stories.map((s) => s.id)
    const creators = {}
    const characters = {}
    if (ids.length) {
      const marks = ids.map(() => '?').join(', ')
      for (const c of await selectObjects(run, 'story_creators', `WHERE s.story_id IN (${marks}) ORDER BY s.id`, ids)) (creators[c.story_id] ??= []).push(c)
      for (const c of await selectObjects(run, 'story_characters', `WHERE s.story_id IN (${marks}) ORDER BY s.id`, ids)) (characters[c.story_id] ??= []).push(c)
    }
    return stories.map((s) => ({ ...s, creators: creators[s.id] ?? [], characters: characters[s.id] ?? [] }))
  })
  router.add('GET', '/api/credit-suggestions', async ({ run }) => ({
    creators: (await run('SELECT DISTINCT name, sort_name FROM creators')).map(([name, sort_name]) => ({ name, sort_name })),
    characters: (await run('SELECT DISTINCT name, sort_name, real_name FROM characters')).map(([name, sort_name, real_name]) => ({ name, sort_name, real_name })),
  }))
  router.add('GET', '/api/lists', async ({ run }) => {
    const out = Object.fromEntries(LIST_KINDS.map((k) => [k, []]))
    for (const [kind, name] of await run('SELECT kind, name FROM list_values')) if (out[kind]) out[kind].push(name)
    for (const kind of LIST_KINDS) out[kind].sort((a, b) => compare(a.toLowerCase(), b.toLowerCase()))
    return out
  })
  router.add('GET', '/api/filters', async ({ run }) => {
    const rows = await run('SELECT id, name, definition FROM saved_filters')
    return rows.map(([id, name, definition]) => ({ id, name, definition: JSON.parse(definition) }))
  })
  router.add('GET', '/api/loans', async ({ run, query }) => {
    const where = ['l.issue_id = c.issue_id']
    const params = []
    if (query.get('copy_id')) {
      where.push('l.copy_id = ?')
      params.push(Number(query.get('copy_id')))
    }
    if (query.get('open_only') === 'true') where.push('l.returned_date IS NULL')
    const found = await selectEntities(
      run, [{ key: 'loan', table: 'loans', alias: 'l' }],
      `FROM loans l JOIN copies c ON l.copy_id = c.id WHERE ${where.join(' AND ')} ORDER BY l.loan_date DESC, l.id DESC`, params)
    return found.map((f) => f.loan)
  })
  router.add('GET', '/api/stats', async ({ run }) => {
    const one = async (sql) => (await run(sql))[0][0]
    const totals = async (price, currency) => {
      const out = {}
      for (const [code, total] of await run(`SELECT ${currency}, COALESCE(SUM(${price}), 0) FROM copies WHERE status = 'owned' GROUP BY ${currency}`)) {
        if (total) out[code || 'EUR'] = (out[code || 'EUR'] ?? 0) + total
      }
      return out
    }
    return {
      series: await one('SELECT count(*) FROM series'),
      owned: await one("SELECT count(*) FROM copies WHERE status = 'owned'"),
      wishlist: await one("SELECT count(*) FROM copies WHERE status = 'wishlist'"),
      total_spent: await totals('purchase_price', 'purchase_currency'),
      estimated_value: await totals('estimated_value', 'estimated_currency'),
    }
  })
}
