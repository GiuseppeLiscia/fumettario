// Importazione XML (Comic Collector / Fumettario) e TXT sul telefono, come import_parsers.py e importer.py. Senza copertine.
import { HttpError } from './router.js'

const fail = (m) => { throw new HttpError(400, m) }
const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim() || null
const int = (v) => { const m = /\d+/.exec(v ?? ''); return m ? Number(m[0]) : null }
const num = (v) => {
  let s = /\d[\d.,]*/.exec(v ?? '')?.[0]
  if (!s) return null
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.')
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '')
  return Number.isFinite(Number(s)) ? Number(s) : null
}
const price = (text, plain) => [num(plain) ?? num(text), /\$/.test(text ?? '') ? 'USD' : /₤|\blire\b|\blit\b|\bL\./i.test(text ?? '') ? 'ITL' : 'EUR']
const status = (t) => (/non\s+present|not\s+in/i.test(t ?? '') ? 'missing' : /desider|wish|ordin/i.test(t ?? '') ? 'wishlist' : 'owned')
const barcode = (v) => { const d = String(v ?? '').replace(/\D/g, ''); return d.length >= 8 ? d : clean(v) }
const format = (v) => {
  const text = clean(v)
  const m = /(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*cm/i.exec(text ?? '')
  if (!m) return [text, null]
  const rest = clean(text.replace(m[0], ' ').replace(/^[\s,;-]+|[\s,;-]+$/g, ''))
  return [rest && rest[0].toUpperCase() + rest.slice(1), `${m[1]} x ${m[2]} cm`]
}

// ---------- XML ----------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = (s) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, e) => (e[0] === '#'
  ? String.fromCodePoint(Number(e[1].toLowerCase() === 'x' ? `0${e.slice(1)}` : e.slice(1))) : ENTITIES[e] ?? all))

// lettore minimo: elementi, attributi, testo e CDATA; le dichiarazioni DOCTYPE non sono ammesse
function parseXml(source) {
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) fail('Il file XML contiene costrutti non ammessi')
  const root = { tag: '', kids: [], text: '', attrs: {} }
  const stack = [root]
  for (const [token, cdata, close, open, attrs, selfClosed, text] of source.matchAll(
    /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)|</g)) {
    const node = stack.at(-1)
    if (cdata !== undefined) node.text += cdata
    else if (text !== undefined) node.text += decode(text)
    else if (close) { if (stack.length < 2 || stack.pop().tag !== close) fail('Il file XML non è valido') }
    else if (open) {
      const child = { tag: open, kids: [], text: '', attrs: Object.fromEntries([...attrs.matchAll(/([\w:.-]+)\s*=\s*(["'])([\s\S]*?)\2/g)].map((m) => [m[1], decode(m[3])])) }
      node.kids.push(child)
      if (!selfClosed) stack.push(child)
    } else if (token === '<') fail('Il file XML non è valido')
  }
  if (stack.length !== 1) fail('Il file XML è incompleto')
  return root
}
const all = (el, tag) => el?.kids.filter((k) => k.tag === tag) ?? []
const one = (el, tag) => all(el, tag)[0]
const raw = (el, tag) => one(el, tag)?.text.trim() || null
const textOf = (el) => (el ? clean(one(el, 'displayname')?.text ?? el.text) : null)
const bySequence = (list) => [...list].sort((a, b) => (int(raw(a, 'sequence')) ?? 0) - (int(raw(b, 'sequence')) ?? 0))
const rating = (v) => { const n = int(v); return n && n <= 10 ? n : null }

const people = (el) => bySequence(all(one(el, 'credits'), 'credit')).map((c) => ({
  role: textOf(one(c, 'role')) ?? 'Creatore', name: clean(one(one(c, 'person'), 'displayname')?.text), sort_name: clean(raw(one(c, 'person'), 'sortname')),
})).filter((c) => c.name)
const cast = (el) => bySequence(all(one(el, 'characters'), 'character')).map((c) => ({
  name: clean(raw(c, 'n') ?? raw(c, 'name') ?? raw(c, 'displayname')), sort_name: clean(raw(c, 'sortname')), real_name: clean(raw(c, 'realname')),
})).filter((c) => c.name)

function dateParts(el) {
  const y = int(textOf(one(el, 'year')))
  if (y) return [y, int(textOf(one(el, 'month'))), int(textOf(one(el, 'day')))]
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(raw(el, 'date') ?? '')
  return m ? [Number(m[3]), Number(m[2]), Number(m[1])] : [null, null, null]
}
const fullDate = ([y, m, d]) => (y && m && d ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null)

function comicFromXml(c) {
  const main = one(c, 'mainsection') ?? c
  const first = (tag) => textOf(one(main, tag)) ?? textOf(one(c, tag))
  const [fmt, dimensions] = format(textOf(one(c, 'format')))
  const [coverPrice, coverCurrency] = price(textOf(one(c, 'coverprice')), textOf(one(c, 'coverpricefloat')))
  const [purchasePrice, purchaseCurrency] = price(textOf(one(c, 'purchaseprice')), textOf(one(c, 'purchasepricefloat')))
  const [y, m, d] = dateParts(one(c, 'releasedate') ?? one(c, 'publicationdate'))
  const flag = (tag) => one(c, tag)?.attrs.boolvalue === '1' || /^(s[iì]|yes|1)$/i.test(textOf(one(c, tag)) ?? '')
  return {
    series: first('series'), number: first('issuenr'), variant: first('issueext'), title: clean(raw(main, 'title')), subtitle: clean(raw(main, 'subtitle')), plot: raw(main, 'plot'),
    pages: int(raw(main, 'pagecount')), rating: rating(raw(main, 'myrating')), color: textOf(one(main, 'color')), creators: people(main), characters: cast(main),
    barcode: barcode(textOf(one(c, 'isbn')) ?? textOf(one(main, 'isbn'))), publisher: textOf(one(c, 'publisher')), language: textOf(one(c, 'language')), format: fmt, dimensions,
    storage_box: textOf(one(c, 'location')), owner: textOf(one(c, 'owner')), notes: raw(main, 'notes') ?? raw(c, 'notes'), status: status(textOf(one(c, 'collectionstatus'))),
    tpb: flag('tradepaperback'), quantity: int(raw(c, 'quantity')) ?? 1, is_read: flag('readit'), times_read: int(raw(c, 'readtimes')) ?? 0,
    genres: (one(c, 'genres')?.kids ?? []).map(textOf).filter(Boolean), pub_year: y, pub_month: m, pub_day: d,
    cover_price: coverPrice, cover_currency: coverCurrency, purchase_price: purchasePrice, purchase_currency: purchaseCurrency,
    purchase_date: fullDate(dateParts(one(c, 'purchasedate'))), read_date: fullDate(dateParts(one(c, 'readingdate'))), condition: textOf(one(c, 'condition')),
    estimated_value: num(raw(c, 'estimatedvalue')), estimated_currency: (raw(c, 'estimatedcurrency') ?? 'EUR').toUpperCase(),
    stories: all(one(c, 'sections'), 'section').map((s) => ({
      title: clean(raw(s, 'title')), plot: raw(s, 'plot'), notes: raw(s, 'notes'), rating: rating(raw(s, 'myrating')), start_page: int(raw(s, 'startpage')) ?? 0,
      pages: int(raw(s, 'pagecount')), color: textOf(one(s, 'color')), creators: people(s), characters: cast(s),
    })),
  }
}

function parseComicsXml(source) {
  const found = []
  const walk = (node) => (node.tag === 'comic' ? found.push(node) : node.kids.forEach(walk))
  const root = parseXml(source)
  walk(root)
  if (!found.length) fail('Nel file XML non ci sono fumetti riconoscibili')
  return { comics: found.map(comicFromXml), generator: root.kids[0]?.attrs.generator ?? null, warnings: [] }
}

// ---------- TXT ----------
const HEADERS = {
  serie: 'series', series: 'series', numero: 'number', n: 'number', 'n.': 'number', nr: 'number', uscita: 'number', 'uscita n.': 'number', issue: 'number', variant: 'variant',
  titolo: 'title', title: 'title', sottotitolo: 'subtitle', trama: 'plot', 'casa editrice': 'publisher', editore: 'publisher', anno: 'pub_year', 'codice a barre': 'barcode',
  barcode: 'barcode', isbn: 'barcode', ean: 'barcode', prezzo: 'cover_price', 'prezzo copertina': 'cover_price', "prezzo d'acquisto": 'purchase_price', 'prezzo acquisto': 'purchase_price',
  condizione: 'condition', 'valore stimato': 'estimated_value', note: 'notes', stato: 'status', 'quantità': 'quantity', quantita: 'quantity', formato: 'format', pagine: 'pages',
  'num. pagine': 'pages', proprietario: 'owner', 'storage box': 'storage_box', genere: 'genres', generi: 'genres', lingua: 'language', colore: 'color',
}
const blank = () => ({ series: null, number: null, variant: null, title: null, subtitle: null, status: 'owned', quantity: 1, genres: [], creators: [], characters: [], stories: [], cover_currency: 'EUR', purchase_currency: 'EUR', estimated_currency: 'EUR', tpb: false, is_read: false, times_read: 0 })

function apply(comic, key, value) {
  const v = clean(value)
  if (!v) return
  if (key === 'pub_year') { const y = int(v); if (y >= 1800 && y <= 2100) comic.pub_year = y }
  else if (key === 'barcode') comic.barcode = barcode(v)
  else if (['cover_price', 'purchase_price', 'estimated_value'].includes(key)) {
    const [amount, currency] = price(v)
    comic[key] = amount
    comic[{ cover_price: 'cover_currency', purchase_price: 'purchase_currency', estimated_value: 'estimated_currency' }[key]] = currency
  } else if (key === 'status') comic.status = status(v)
  else if (key === 'quantity') comic.quantity = int(v) ?? 1
  else if (key === 'format') [comic.format, comic.dimensions] = format(v)
  else if (key === 'pages') comic.pages = int(v)
  else if (key === 'genres') comic.genres = v.split(/[,/]/).map(clean).filter(Boolean)
  else comic[key] = v
}

function parseComicsTxt(source) {
  const generator = /^\s*#\s*Fumettario/m.test(source) ? 'Fumettario' : null
  // le tabulazioni in coda contano: indicano colonne vuote
  const lines = source.split(/\r\n|\r|\n/).filter((l) => l.trim() && !l.trim().startsWith('#'))
  if (!lines.length) fail('Il file di testo è vuoto')
  const comics = []
  const warnings = []
  const delimiter = ['\t', ';', '|'].find((d) => lines[0].includes(d))
  if (delimiter) {
    let columns = lines[0].split(delimiter).map((c) => HEADERS[c.trim().toLowerCase()])
    let body = lines.slice(1)
    if (columns.filter(Boolean).length < 2) [columns, body] = [['series', 'number', 'title'], lines]
    for (const line of body) {
      const comic = blank()
      line.split(delimiter).forEach((part, i) => columns[i] && apply(comic, columns[i], part))
      if (comic.series || comic.title) comics.push(comic)
      else warnings.push(`Riga ignorata (senza serie né titolo): ${line.slice(0, 60)}`)
    }
  } else {
    for (const line of lines) {
      const m = /^(.+?)\s+(?:#|n\.?\s*|nr\.?\s*)?(\d+[A-Za-z]?)(?:\s*[-–—:]\s*(.+))?$/.exec(line.trim())
      if (m) comics.push({ ...blank(), series: clean(m[1]), number: m[2], title: clean(m[3]) })
      else warnings.push(`Riga non riconosciuta (serve «Serie numero»): ${line.slice(0, 60)}`)
    }
  }
  if (!comics.length) fail('Nel file di testo non ci sono righe riconoscibili')
  return { comics, generator, warnings }
}

// ---------- Inserimento ----------
const ISSUE = ['title', 'subtitle', 'plot', 'pages', 'dimensions', 'variant', 'pub_day', 'pub_month', 'pub_year', 'cover_price', 'barcode']
const COPY = ['rating', 'notes', 'times_read', 'read_date', 'condition', 'estimated_value', 'purchase_price', 'purchase_date']

async function importComics(run, comics, options, dry) {
  const report = { found: 0, created_series: 0, created_issues: 0, created_copies: 0, added_to_existing: 0, skipped: 0, not_owned: 0, covers_imported: 0, covers_found: 0, covers_missing: 0, rows: [], warnings: [] }
  const insert = async (table, data) => {
    if (dry) return null
    const cols = Object.keys(data)
    await run(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((c) => data[c] ?? null))
    return (await run(`SELECT max(id) FROM ${table}`))[0][0]
  }
  const lists = new Map((await run('SELECT kind, name FROM list_values')).map(([k, n]) => [`${k}|${n.toLowerCase()}`, n]))
  const listValue = async (kind, value) => {
    let name = clean(String(value ?? '').replace(/,/g, ' '))?.slice(0, 80)
    if (!name) return null
    if (kind === 'color') name = { color: 'Colore', colour: 'Colore', bw: 'Bianco e nero', 'b&w': 'Bianco e nero' }[name.toLowerCase()] ?? name
    const key = `${kind}|${name.toLowerCase()}`
    if (!lists.has(key)) {
      lists.set(key, name)
      await insert('list_values', { kind, name })
    }
    return lists.get(key)
  }
  const series = new Map((await run('SELECT id, title FROM series')).map(([id, t]) => [t.toLowerCase(), { id }]))
  const known = new Map()
  const remember = (key, issue) => known.set(key, [...(known.get(key) ?? []), issue])
  for (const [id, t, number, variant, title, subtitle] of await run('SELECT i.id AS id, s.title AS s, i.number AS n, i.variant AS v, i.title AS t, i.subtitle AS u FROM issue i JOIN series s ON s.id = i.series_id')) {
    remember(t.toLowerCase(), { id, number, variant: variant || null, title: title || null, subtitle: subtitle || null })
  }
  const lire = (currency, year) => (currency === 'EUR' && options.lire && year && year < 2002 ? 'ITL' : ['EUR', 'ITL', 'USD'].includes(currency) ? currency : 'EUR')
  const addPeople = async (key, id, prefix, c) => {
    for (const p of c.creators) await insert(`${prefix}creators`, { [key]: id, role: p.role, name: p.name, sort_name: p.sort_name })
    for (const p of c.characters) await insert(`${prefix}characters`, { [key]: id, ...p })
  }
  const addCopies = async (issueId, c) => {
    const quantity = Math.max(1, Math.min(99, c.quantity))
    report.created_copies += quantity
    const storage = await listValue('storage_box', c.storage_box)
    const owner = await listValue('owner', c.owner)
    const year = c.purchase_date ? Number(c.purchase_date.slice(0, 4)) : c.pub_year
    for (let n = 0; n < quantity; n += 1) {
      await insert('copies', {
        ...Object.fromEntries(COPY.map((k) => [k, c[k]])), issue_id: issueId, status: c.status === 'missing' ? 'wishlist' : c.status, storage_box: storage, owner,
        is_read: c.is_read ? 1 : 0, times_read: c.times_read ?? 0, estimated_currency: lire(c.estimated_currency, year), purchase_currency: lire(c.purchase_currency, year),
      })
    }
  }

  for (const c of comics) {
    report.found += 1
    const derived = !c.series || !c.number
    const title = c.series || (options.shared ? 'Senza serie' : c.title || c.subtitle || 'Senza titolo')
    const key = title.toLowerCase()
    const same = (known.get(key) ?? []).find((i) => (derived ? i.title === c.title && i.subtitle === c.subtitle : i.number === c.number && i.variant === (c.variant || null)))
    const last = Math.max(0, ...(known.get(key) ?? []).map((i) => parseInt(i.number, 10) || 0))
    const number = same?.number ?? (derived ? String(last + 1) : c.number)
    let action
    if (c.status === 'missing' && options.skipMissing) {
      action = 'non presente nella collezione: saltato'
      report.not_owned += 1
    } else if (same?.fresh) {
      action = 'stesso albo del file: aggiunta una copia'
      await addCopies(same.id, c)
    } else if (same && options.skip) {
      action = 'già presente: saltato'
      report.skipped += 1
    } else if (same) {
      action = 'già presente: aggiunta una copia'
      report.added_to_existing += 1
      await addCopies(same.id, c)
    } else {
      action = 'nuovo'
      if (!series.has(key)) {
        report.created_series += 1
        series.set(key, { id: await insert('series', { title }) })
      }
      const genres = []
      for (const g of c.genres) genres.push(await listValue('genre', g))
      const data = {
        ...Object.fromEntries(ISSUE.map((k) => [k, c[k]])), series_id: series.get(key).id, number, genres: genres.filter(Boolean).join(', ') || null,
        language: await listValue('language', c.language), color: await listValue('color', c.color), format: await listValue('format', c.format),
        publisher: await listValue('publisher', c.publisher), tpb: c.tpb ? 1 : 0, cover_currency: lire(c.cover_currency, c.pub_year),
      }
      report.created_issues += 1
      const id = await insert('issue', data)
      if (!dry) {
        await addPeople('issue_id', id, '', c)
        for (const [position, s] of c.stories.entries()) {
          const { creators, characters, ...fields } = s
          const storyId = await insert('stories', { ...fields, issue_id: id, position })
          await addPeople('story_id', storyId, 'story_', { creators, characters })
        }
      }
      remember(key, { id, number, variant: c.variant || null, title: c.title || null, subtitle: c.subtitle || null, fresh: true })
      await addCopies(id, c)
    }
    if (report.rows.length < 500) report.rows.push({ series: title, number, title: c.title || c.subtitle || '', action })
  }
  return report
}

export function registerImportHandlers(router, { transaction }) {
  router.add('POST', '/api/import', async ({ run, query, body }) => {
    const kind = query.get('kind')
    if (!['xml', 'txt'].includes(kind)) fail('Tipo di file non supportato')
    const bytes = new Uint8Array(await body.arrayBuffer())
    if (!bytes.length) fail('Il file è vuoto')
    if (bytes.length > 20e6) fail('File troppo grande per il telefono (massimo 20 MB): importalo dal computer')
    let text
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      text = new TextDecoder('windows-1252').decode(bytes)
    }
    const parsed = kind === 'xml' ? parseComicsXml(text) : parseComicsTxt(text)
    const dry = query.get('dry') === 'true' || query.get('dry') === '1'
    const options = {
      skip: query.get('on_duplicate') !== 'copy', shared: query.get('no_series') === 'shared', skipMissing: query.get('not_owned') !== 'wishlist',
      lire: parsed.generator !== 'Fumettario' && !['false', '0'].includes(query.get('lire_before_2002')),
    }
    const report = dry ? await importComics(run, parsed.comics, options, true) : await transaction((tx) => importComics(tx, parsed.comics, options, false))
    return { ...report, generator: parsed.generator, unknown_tags: {}, warnings: [...parsed.warnings, ...report.warnings].slice(0, 50) }
  })
}
