// «Gestisci Liste» sul telefono (come list_manager.py e routers/list_manager.py).
import { ensureGallery } from './gallery.js'
import { HttpError } from './router.js'

const LABELS = { publisher: 'Casa Editrice', character: 'Personaggio', creator: 'Riconoscimenti', series: 'Serie', color: 'Colore', format: 'Formato', genre: 'Genere', language: 'Linguaggio', owner: 'Proprietario', storage_box: 'Storage Box', borrower: 'Prestato a' }
const USAGE = { publisher: [['issue', 'publisher']], format: [['issue', 'format']], language: [['issue', 'language']], color: [['issue', 'color'], ['stories', 'color']], owner: [['copies', 'owner']], storage_box: [['copies', 'storage_box']], borrower: [['loans', 'borrower']] }
const PEOPLE = { creator: { tables: [['creators', 'issue_id'], ['story_creators', 'story_id']], byRole: true }, character: { tables: [['characters', 'issue_id'], ['story_characters', 'story_id']], byRole: false } }

const fail = (message, status = 400) => { throw new HttpError(status, message) }
const tokens = (text) => String(text ?? '').split(',').map((t) => t.trim()).filter(Boolean)
const sortRule = (kind, name) => {
  const parts = name.trim().split(/\s+/)
  return kind === 'creator' && parts.length > 1 ? `${parts.at(-1)}, ${parts.slice(0, -1).join(' ')}` : name.trim()
}

function cleanName(kind, raw) {
  let text = String(raw ?? '')
  if (USAGE[kind] || kind === 'genre') text = text.replace(/,/g, ' ')
  text = text.replace(/\s+/g, ' ').trim()
  if (!text) fail('Il nome non può essere vuoto')
  return text.slice(0, kind === 'series' || PEOPLE[kind] ? 200 : 80)
}

async function items(run, kind) {
  if (!LABELS[kind]) fail('Elenco sconosciuto', 404)
  const counts = new Map()
  const add = (name, n) => counts.set(name, (counts.get(name) ?? 0) + n)
  if (kind === 'series') {
    for (const [title, n] of await run('SELECT s.title AS title, count(i.id) AS n FROM series s LEFT JOIN issue i ON i.series_id = s.id GROUP BY s.id')) add(title, n)
  } else if (PEOPLE[kind]) {
    for (const [table] of PEOPLE[kind].tables) for (const [name, n] of await run(`SELECT name, count(*) AS n FROM ${table} GROUP BY name`)) add(name, n)
  } else {
    for (const [name] of await run('SELECT name FROM list_values WHERE kind = ?', [kind])) add(name, 0)
    if (kind === 'genre') {
      for (const [value] of await run("SELECT genres FROM issue WHERE genres IS NOT NULL AND genres != ''")) for (const g of new Set(tokens(value))) add(g, 1)
    } else {
      for (const [table, column] of USAGE[kind]) for (const [name, n] of await run(`SELECT ${column} AS v, count(*) AS n FROM ${table} WHERE ${column} IS NOT NULL AND ${column} != '' GROUP BY ${column}`)) add(name, n)
    }
  }
  return [...counts].map(([name, used]) => ({ name, used })).sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase(), 'it'))
}

async function seriesId(run, title) {
  const [row] = await run('SELECT id FROM series WHERE title = ?', [title])
  return row ? row[0] : fail('Serie non trovata', 404)
}

async function replaceGenres(run, mapping) {
  for (const [id, value] of await run("SELECT id, genres FROM issue WHERE genres IS NOT NULL AND genres != ''")) {
    const old = tokens(value)
    const next = [...new Set(old.map((t) => (mapping.has(t) ? mapping.get(t) : t)).filter(Boolean))]
    if (JSON.stringify(next) !== JSON.stringify(old)) await run('UPDATE issue SET genres = ? WHERE id = ?', [next.join(', ') || null, id])
  }
}

async function renamePeople(run, kind, old, next) {
  for (const [table] of PEOPLE[kind].tables) {
    await run(`UPDATE ${table} SET sort_name = ? WHERE name = ? AND (sort_name IS NULL OR sort_name = '' OR sort_name = ?)`, [sortRule(kind, next), old, sortRule(kind, old)])
    await run(`UPDATE ${table} SET name = ? WHERE name = ?`, [next, old])
  }
}

const storeValue = async (run, kind, name) => {
  if (!(await run('SELECT name FROM list_values WHERE kind = ? AND name = ?', [kind, name])).length) await run('INSERT INTO list_values (kind, name) VALUES (?, ?)', [kind, name])
}
const forget = (run, kind, name) => run('DELETE FROM list_values WHERE kind = ? AND name = ?', [kind, name])

// albo rimasto senza copie: se ne va con storie, autori, personaggi e immagini
export async function deleteIssueIfOrphan(run, id) {
  if ((await run('SELECT id FROM copies WHERE issue_id = ? LIMIT 1', [id])).length) return
  await ensureGallery(run)
  for (const table of ['story_creators', 'story_characters', 'story_extra_images']) await run(`DELETE FROM ${table} WHERE story_id IN (SELECT id FROM stories WHERE issue_id = ?)`, [id])
  for (const table of ['stories', 'creators', 'characters']) await run(`DELETE FROM ${table} WHERE issue_id = ?`, [id])
  await run('DELETE FROM issue WHERE id = ?', [id])
}

// elimina una serie con i suoi albi, le copie, i prestiti, le storie e le persone
async function deleteSeries(run, id) {
  await ensureGallery(run)
  const issues = '(SELECT id FROM issue WHERE series_id = ?)'
  for (const table of ['story_creators', 'story_characters', 'story_extra_images']) await run(`DELETE FROM ${table} WHERE story_id IN (SELECT id FROM stories WHERE issue_id IN ${issues})`, [id])
  await run(`DELETE FROM loans WHERE copy_id IN (SELECT id FROM copies WHERE issue_id IN ${issues})`, [id])
  for (const table of ['stories', 'copies', 'creators', 'characters']) await run(`DELETE FROM ${table} WHERE issue_id IN ${issues}`, [id])
  await run('DELETE FROM issue WHERE series_id = ?', [id])
  await run('DELETE FROM series WHERE id = ?', [id])
}

export function registerListManagerHandlers(router, { transaction }) {
  const path = '/api/manage-lists/:kind'
  router.add('GET', path, async ({ run, params }) => ({
    kind: params.kind, items: await items(run, params.kind), label: LABELS[params.kind],
    can_add: !PEOPLE[params.kind], can_unused: !PEOPLE[params.kind],
  }))

  router.add('POST', path, async ({ run, params, body }) => {
    const { kind } = params
    if (PEOPLE[kind]) fail('I nomi dei creatori e dei personaggi si aggiungono dalla scheda dei fumetti')
    const existing = await items(run, kind)
    const name = cleanName(kind, body.name)
    if (existing.some((i) => i.name.toLowerCase() === name.toLowerCase())) fail('Esiste già un elemento con questo nome', 409)
    if (kind === 'series') await run('INSERT INTO series (title) VALUES (?)', [name])
    else await run('INSERT INTO list_values (kind, name) VALUES (?, ?)', [kind, name])
    return { name }
  })

  router.add('PATCH', path, async ({ params, body }) => transaction(async (run) => {
    const { kind } = params
    const names = (await items(run, kind)).map((i) => i.name)
    if (!names.includes(body.old)) fail('Elemento non trovato', 404)
    const name = cleanName(kind, body.new)
    if (name === body.old) return { name }
    if (names.some((n) => n !== body.old && n.toLowerCase() === name.toLowerCase())) fail('Esiste già un elemento con questo nome: per riunirli usa «Unisci»', 409)
    if (kind === 'series') await run('UPDATE series SET title = ? WHERE id = ?', [name, await seriesId(run, body.old)])
    else if (PEOPLE[kind]) await renamePeople(run, kind, body.old, name)
    else {
      if (kind === 'genre') await replaceGenres(run, new Map([[body.old, name]]))
      else for (const [table, column] of USAGE[kind]) await run(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`, [name, body.old])
      await run('UPDATE list_values SET name = ? WHERE kind = ? AND name = ?', [name, kind, body.old])
      await storeValue(run, kind, name)
    }
    return { name }
  }))

  router.add('POST', `${path}/delete`, async ({ params, body }) => transaction(async (run) => {
    const { kind } = params
    const used = new Map((await items(run, kind)).map((i) => [i.name, i.used]))
    if (body.names.some((n) => !used.has(n))) fail('Elemento non trovato', 404)
    if (body.names.some((n) => used.get(n)) && !body.force) fail('Alcuni elementi sono in uso: conferma per toglierli da tutti i fumetti', 409)
    for (const name of body.names) {
      if (kind === 'series') await deleteSeries(run, await seriesId(run, name))
      else if (PEOPLE[kind]) for (const [table] of PEOPLE[kind].tables) await run(`DELETE FROM ${table} WHERE name = ?`, [name])
      else {
        if (kind === 'genre') await replaceGenres(run, new Map([[name, null]]))
        else if (kind === 'borrower') await run('DELETE FROM loans WHERE borrower = ?', [name])
        else for (const [table, column] of USAGE[kind]) await run(`UPDATE ${table} SET ${column} = NULL WHERE ${column} = ?`, [name])
        await forget(run, kind, name)
      }
    }
    return { deleted: body.names.length }
  }))

  router.add('POST', `${path}/merge`, async ({ params, body }) => transaction(async (run) => {
    const { kind } = params
    const names = [...new Set(body.names)]
    const { target } = body
    if (names.length < 2 || !names.includes(target)) fail('Scegli almeno due elementi e quello da mantenere')
    const existing = new Set((await items(run, kind)).map((i) => i.name))
    if (names.some((n) => !existing.has(n))) fail('Elemento non trovato', 404)
    const sources = names.filter((n) => n !== target)
    if (kind === 'series') {
      const keep = await seriesId(run, target)
      for (const source of sources) {
        const id = await seriesId(run, source)
        await run('UPDATE issue SET series_id = ? WHERE series_id = ?', [keep, id])
        await run('DELETE FROM series WHERE id = ?', [id])
      }
    } else if (PEOPLE[kind]) {
      for (const source of sources) await renamePeople(run, kind, source, target)
      for (const [table, parent] of PEOPLE[kind].tables) {
        const group = `${parent}, name${PEOPLE[kind].byRole ? ', role' : ''}`
        await run(`DELETE FROM ${table} WHERE name = ? AND id NOT IN (SELECT min(id) FROM ${table} WHERE name = ? GROUP BY ${group})`, [target, target])
      }
    } else {
      if (kind === 'genre') await replaceGenres(run, new Map(sources.map((s) => [s, target])))
      else for (const [table, column] of USAGE[kind]) for (const s of sources) await run(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`, [target, s])
      for (const s of sources) await forget(run, kind, s)
      await storeValue(run, kind, target)
    }
    return { ok: true }
  }))
}
