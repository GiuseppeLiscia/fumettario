// Albi sul telefono: modifica, creazione, duplicazione, crediti, storie, serie ed elenchi (come i router Python).
import { ensureGallery } from './gallery.js'
import { HttpError } from './router.js'
import { selectObjects, tableColumns } from './serialize.js'

const TEXT = ['title', 'release_date', 'authors', 'barcode', 'subtitle', 'plot', 'genres', 'language', 'color', 'format', 'publisher', 'variant', 'dimensions']
const RANGES = { pages: [0, 100000], pub_day: [1, 31], pub_month: [1, 12], pub_year: [1800, 2100] }
const LISTS = ['format', 'language', 'color', 'storage_box', 'genre', 'publisher', 'owner', 'borrower']
const bad = (message) => { throw new HttpError(422, message) }
const trim = (v) => (v ?? '').trim() || null

function issueData(body) {
  const out = {}
  for (const k of [...TEXT, ...Object.keys(RANGES), 'number', 'tpb', 'cover_price', 'cover_currency']) if (body[k] !== undefined) out[k] = body[k]
  for (const [k, [min, max]] of Object.entries(RANGES)) {
    if (out[k] != null && !(Number.isInteger(out[k]) && out[k] >= min && out[k] <= max)) bad(`Valore non valido: ${k}`)
  }
  if (out.cover_price != null && !(out.cover_price >= 0)) bad('Prezzo di copertina non valido')
  if ('cover_currency' in out && !['EUR', 'ITL', 'USD'].includes(out.cover_currency)) bad('Valuta non valida')
  if ('tpb' in out) {
    if (typeof out.tpb !== 'boolean') bad('TPB non valido')
    out.tpb = out.tpb ? 1 : 0
  }
  if ('number' in out && !String(out.number ?? '').trim()) bad('Il numero è obbligatorio')
  return out
}

async function insert(run, table, data) {
  const cols = Object.keys(data)
  await run(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, Object.values(data))
  return (await run(`SELECT max(id) FROM ${table}`))[0][0]
}

const one = async (run, table, id) => (await selectObjects(run, table, `WHERE ${table[0]}.id = ?`, [Number(id)]))[0]
const need = async (run, table, id, message) => (await one(run, table, id)) ?? (() => { throw new HttpError(404, message) })()

// solo i valori diversi da quelli salvati: una riga non toccata non deve risultare modificata
export async function changedOnly(run, table, id, data) {
  const cols = Object.keys(data)
  if (!cols.length) return []
  const [row] = await run(`SELECT ${cols.join(', ')} FROM ${table} WHERE id = ?`, [Number(id)])
  return cols.map((c, i) => [c, data[c], row[i]]).filter(([, next, old]) => next !== old)
}

export async function update(run, table, id, data) {
  const diff = await changedOnly(run, table, id, data)
  if (diff.length) await run(`UPDATE ${table} SET ${diff.map(([c]) => `${c} = ?`).join(', ')} WHERE id = ?`, [...diff.map((d) => d[1]), Number(id)])
  return diff.length > 0
}

const PEOPLE = { creators: ['role', 'name', 'sort_name'], characters: ['name', 'sort_name', 'real_name'] }

// vero se creatori e personaggi salvati sono già quelli richiesti
async function samePeople(run, key, id, prefix, data) {
  for (const [kind, cols] of Object.entries(PEOPLE)) {
    const old = await run(`SELECT ${cols.join(', ')} FROM ${prefix}${kind} WHERE ${key} = ? ORDER BY id`, [id])
    const next = (data[kind] ?? []).filter((c) => trim(c.name))
      .map((c) => cols.map((col) => (col === 'role' ? trim(c.role) ?? 'Creatore' : trim(c[col]))))
    if (JSON.stringify(old.map((r) => cols.map((_, i) => r[i]))) !== JSON.stringify(next)) return false
  }
  return true
}

// copia righe figlie cambiando il riferimento al padre
const clone = (run, table, key, cols, from, to) =>
  run(`INSERT INTO ${table} (${key}, ${cols}) SELECT ?, ${cols} FROM ${table} WHERE ${key} = ? ORDER BY id`, [to, from])

async function addPeople(run, key, id, prefix, data) {
  for (const c of data.creators ?? []) {
    if (trim(c.name)) await insert(run, `${prefix}creators`, { [key]: id, role: trim(c.role) ?? 'Creatore', name: trim(c.name), sort_name: trim(c.sort_name) })
  }
  for (const c of data.characters ?? []) {
    if (trim(c.name)) await insert(run, `${prefix}characters`, { [key]: id, name: trim(c.name), sort_name: trim(c.sort_name), real_name: trim(c.real_name) })
  }
}

const deleteStoryPeople = async (run, id) => {
  await run('DELETE FROM story_creators WHERE story_id = ?', [id])
  await run('DELETE FROM story_characters WHERE story_id = ?', [id])
}

async function storiesOf(run, issueId) {
  const stories = await selectObjects(run, 'stories', 'WHERE s.issue_id = ? ORDER BY s.position, s.id', [issueId])
  for (const s of stories) {
    s.creators = await selectObjects(run, 'story_creators', 'WHERE s.story_id = ? ORDER BY s.id', [s.id])
    s.characters = await selectObjects(run, 'story_characters', 'WHERE s.story_id = ? ORDER BY s.id', [s.id])
  }
  return stories
}

export function registerIssueHandlers(router, { transaction }) {
  router.add('GET', '/api/issues', async ({ run, query }) => (query.get('barcode')
    ? selectObjects(run, 'issue', 'WHERE i.barcode = ?', [query.get('barcode')])
    : selectObjects(run, 'issue')))

  router.add('POST', '/api/issues', async ({ run, body }) => {
    await need(run, 'series', body.series_id, 'Serie non trovata')
    if (!String(body.number ?? '').trim()) bad('Il numero è obbligatorio')
    const data = { tpb: 0, cover_currency: 'EUR', ...issueData(body), series_id: Number(body.series_id) }
    // copertina trovata online: si tiene l'indirizzo (non le miniature del telefono)
    if (/^https?:\/\//.test(body.cover_url ?? '') && !body.cover_url.includes('/thumbs')) data.cover_url = body.cover_url
    return one(run, 'issue', await insert(run, 'issue', data))
  })

  router.add('PATCH', '/api/issues/:id', async ({ run, params, body }) => {
    await need(run, 'issue', params.id, 'Albo non trovato')
    const data = issueData(body)
    await update(run, 'issue', params.id, data)
    return one(run, 'issue', params.id)
  })

  router.add('POST', '/api/copies/:id/duplicate', async ({ params }) => transaction(async (run) => {
    const source = await need(run, 'copies', params.id, 'Copia non trovata')
    const columns = async (table, skip) => (await tableColumns(run, table)).map((c) => c.name).filter((n) => !skip.includes(n))

    // nuovo albo: le copertine restano le stesse immagini (si copia l'impronta), il PC ne crea i file
    const cols = await columns('issue', ['id', 'cover_url', 'back_cover_url'])
    const external = (c) => `CASE WHEN ${c} LIKE '/api/%' THEN NULL ELSE ${c} END`
    await run(
      `INSERT INTO issue (${cols.join(', ')}, cover_url, back_cover_url, cover_hash, back_cover_hash)
       SELECT ${cols.join(', ')}, ${external('cover_url')}, ${external('back_cover_url')}, cover_hash, back_cover_hash FROM issue WHERE id = ?`,
      [source.issue_id])
    const issueId = (await run('SELECT max(id) FROM issue'))[0][0]

    await clone(run, 'creators', 'issue_id', 'role, name, sort_name', source.issue_id, issueId)
    await clone(run, 'characters', 'issue_id', 'name, sort_name, real_name', source.issue_id, issueId)
    await ensureGallery(run)
    const storyCols = (await columns('stories', ['id', 'issue_id', 'image_url'])).join(', ')
    for (const [storyId] of await run('SELECT id FROM stories WHERE issue_id = ? ORDER BY position, id', [source.issue_id])) {
      await run(
        `INSERT INTO stories (issue_id, ${storyCols}, image_url, image_hash)
         SELECT ?, ${storyCols}, ${external('image_url')}, image_hash FROM stories WHERE id = ?`,
        [issueId, storyId])
      const newStory = (await run('SELECT max(id) FROM stories'))[0][0]
      await clone(run, 'story_extra_images', 'story_id', 'image_url', storyId, newStory)
      await clone(run, 'story_creators', 'story_id', 'role, name, sort_name', storyId, newStory)
      await clone(run, 'story_characters', 'story_id', 'name, sort_name, real_name', storyId, newStory)
    }
    const copyCols = (await columns('copies', ['id', 'issue_id'])).join(', ')
    await run(`INSERT INTO copies (issue_id, ${copyCols}) SELECT ?, ${copyCols} FROM copies WHERE id = ?`, [issueId, source.id])
    const copy = await one(run, 'copies', (await run('SELECT max(id) FROM copies'))[0][0])
    const issue = await one(run, 'issue', issueId)
    return { copy, issue, series: await one(run, 'series', issue.series_id) }
  }))

  router.add('PUT', '/api/issues/:id/credits', async ({ params, body }) => transaction(async (run) => {
    const id = Number(params.id)
    await need(run, 'issue', id, 'Albo non trovato')
    if (body.creators?.length > 200 || body.characters?.length > 200) throw new HttpError(400, 'Troppe voci')
    if (!(await samePeople(run, 'issue_id', id, '', body))) {
      await run('DELETE FROM creators WHERE issue_id = ?', [id])
      await run('DELETE FROM characters WHERE issue_id = ?', [id])
      await addPeople(run, 'issue_id', id, '', body)
    }
    return {
      creators: await selectObjects(run, 'creators', 'WHERE c.issue_id = ? ORDER BY c.id', [id]),
      characters: await selectObjects(run, 'characters', 'WHERE c.issue_id = ? ORDER BY c.id', [id]),
    }
  }))

  router.add('PUT', '/api/issues/:id/stories', async ({ params, body }) => transaction(async (run) => {
    const issueId = Number(params.id)
    await need(run, 'issue', issueId, 'Albo non trovato')
    const items = body.stories ?? []
    if (items.length > 300) throw new HttpError(400, 'Troppe storie')
    const existing = (await run('SELECT id FROM stories WHERE issue_id = ?', [issueId])).map((r) => r[0])
    for (const id of existing) {
      if (items.some((s) => s.id === id)) continue
      await deleteStoryPeople(run, id)
      await run('DELETE FROM stories WHERE id = ?', [id])
    }
    const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19)
    for (const [position, item] of items.entries()) {
      const data = {
        position, title: trim(item.title), issue_number: trim(item.issue_number), start_page: item.start_page ?? 0,
        pages: item.pages ?? null, color: item.color || null, rating: item.rating || null,
        plot: item.plot || null, notes: item.notes || null,
      }
      let id = item.id
      if (existing.includes(id)) {
        const same = await samePeople(run, 'story_id', id, 'story_', item)
        if (!same) {
          await deleteStoryPeople(run, id)
          await addPeople(run, 'story_id', id, 'story_', item)
        }
        if ((await update(run, 'stories', id, data)) || !same) await run('UPDATE stories SET updated_at = ? WHERE id = ?', [now, id])
      } else {
        id = await insert(run, 'stories', { ...data, updated_at: now, issue_id: issueId })
        await addPeople(run, 'story_id', id, 'story_', item)
      }
    }
    return storiesOf(run, issueId)
  }))

  router.add('POST', '/api/series', async ({ run, body }) => {
    if (!trim(body.title)) bad('Il titolo della serie è obbligatorio')
    return one(run, 'series', await insert(run, 'series', { title: trim(body.title), start_year: body.start_year ?? null, notes: body.notes ?? null }))
  })

  router.add('POST', '/api/lists/:kind', async ({ run, params, body }) => {
    if (!LISTS.includes(params.kind)) throw new HttpError(404, 'Elenco sconosciuto')
    const name = String(body.name ?? '').replace(/,/g, ' ').replace(/\s+/g, ' ').trim()
    if (!name || name.length > 80) throw new HttpError(400, 'Nome non valido')
    const found = (await run('SELECT name FROM list_values WHERE kind = ?', [params.kind])).find(([n]) => n.toLowerCase() === name.toLowerCase())
    if (found) return { name: found[0] }
    await insert(run, 'list_values', { kind: params.kind, name })
    return { name }
  })
}
