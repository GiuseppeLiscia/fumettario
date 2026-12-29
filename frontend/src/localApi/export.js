// Esportazione XML (struttura di Comic Collector) e TXT sul telefono, come exporter.py. Le copertine non sono incluse.
import { HttpError } from './router.js'
import { selectObjects } from './serialize.js'

const COLUMNS = ['Serie', 'Numero', 'Variant', 'Titolo', 'Sottotitolo', 'Casa editrice', 'Anno', 'Codice a barre', 'Formato', 'Pagine', 'Genere', 'Lingua', 'Colore',
  'Prezzo copertina', "Prezzo d'acquisto", 'Condizione', 'Valore stimato', 'Stato', 'Quantità', 'Proprietario', 'Storage Box', 'Note', 'Trama']
const STATUS = { owned: 'Nella collezione', wishlist: 'Lista desideri' }
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f]/g

const number = (v, decimals) => {
  const [int, dec] = Number(v).toFixed(decimals).split('.')
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (dec ? `,${dec}` : '')
}
const money = (v, currency) => (v == null ? null : currency === 'ITL' ? `${number(v, 0)} L.` : `${number(v, 2)} ${currency === 'USD' ? '$' : '€'}`)
const decimal = (v) => (v == null ? null : Number(v).toFixed(2).replace('.', ','))
const slash = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : null)
const shape = (issue) => [issue.format, issue.dimensions].filter(Boolean).join(' ')

// XML come testo: tag() salta i valori vuoti, box() i contenitori vuoti
const esc = (v) => String(v).replace(CONTROL, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const tag = (name, v) => (v == null || v === '' ? '' : `<${name}>${esc(v)}</${name}>`)
const box = (name, inner) => (inner ? `<${name}>${inner}</${name}>` : '')
const named = (name, v) => box(name, tag('displayname', v))

const credits = (list) => box('credits', list.map((c, i) => box('credit', tag('sequence', i + 1) + tag('role', c.role) + box('person', tag('displayname', c.name) + tag('sortname', c.sort_name)))).join(''))
const characters = (list) => box('characters', list.map((c, i) => box('character', tag('sequence', i + 1) + tag('n', c.name) + tag('sortname', c.sort_name) + tag('realname', c.real_name))).join(''))

function comic({ issue, copy, series, creators, cast, stories }) {
  const day = issue.pub_day && issue.pub_month
    ? tag('day', issue.pub_day) + tag('date', `${String(issue.pub_day).padStart(2, '0')}/${String(issue.pub_month).padStart(2, '0')}/${issue.pub_year}`) : ''
  return box('comic', [
    box('mainsection', tag('title', issue.title) + tag('subtitle', issue.subtitle) + tag('plot', issue.plot) + tag('notes', copy.notes) + tag('myrating', copy.rating || null)
      + tag('pagecount', issue.pages) + named('series', series.title) + tag('issuenr', issue.number) + tag('issueext', issue.variant) + named('color', issue.color)
      + credits(creators) + characters(cast)),
    tag('collectionstatus', STATUS[copy.status] ?? STATUS.owned), tag('isbn', issue.barcode), named('location', copy.storage_box), named('owner', copy.owner),
    named('publisher', issue.publisher), named('language', issue.language), named('format', shape(issue)),
    issue.tpb ? '<tradepaperback boolvalue="1">Si</tradepaperback>' : '',
    issue.pub_year ? box('releasedate', box('year', tag('displayname', issue.pub_year)) + (issue.pub_month ? tag('month', issue.pub_month) + day : '')) : '',
    box('genres', String(issue.genres ?? '').split(',').map((g) => g.trim()).filter(Boolean).map((g) => box('genre', tag('displayname', g))).join('')),
    tag('quantity', 1), tag('readit', copy.is_read ? 'Si' : 'No'), tag('readtimes', copy.times_read || 0),
    copy.read_date ? box('readingdate', tag('date', slash(copy.read_date))) : '',
    copy.purchase_price != null ? tag('purchaseprice', money(copy.purchase_price, copy.purchase_currency)) + tag('purchasepricefloat', decimal(copy.purchase_price)) : '',
    issue.cover_price != null ? tag('coverprice', money(issue.cover_price, issue.cover_currency)) + tag('coverpricefloat', decimal(issue.cover_price)) : '',
    copy.purchase_date ? box('purchasedate', tag('date', slash(copy.purchase_date))) : '',
    tag('condition', copy.condition),
    copy.estimated_value != null ? tag('estimatedvalue', decimal(copy.estimated_value)) + tag('estimatedcurrency', copy.estimated_currency || 'EUR') : '',
    box('sections', stories.map(({ story, people, cast: c }) => box('section', tag('title', story.title) + tag('plot', story.plot) + tag('notes', story.notes)
      + tag('myrating', story.rating || null) + tag('startpage', story.start_page || 0) + tag('pagecount', story.pages) + named('color', story.color) + credits(people) + characters(c))).join('')),
  ].join(''))
}

const group = (rows, key) => rows.reduce((map, row) => map.set(row[key], [...(map.get(row[key]) ?? []), row]), new Map())
const cell = (v) => String(v ?? '').replace(CONTROL, '').replace(/\s+/g, ' ').trim()

export function registerExportHandlers(router) {
  router.add('GET', '/api/export', async ({ run, query }) => {
    const kind = query.get('kind')
    const scope = query.get('scope') ?? 'all'
    if (!['xml', 'txt'].includes(kind) || !['all', 'owned', 'wishlist'].includes(scope)) throw new HttpError(400, 'Richiesta non valida')
    const all = (table, order) => selectObjects(run, table, order)
    const issues = new Map((await all('issue')).map((i) => [i.id, i]))
    const series = new Map((await all('series')).map((s) => [s.id, s]))
    const creators = group(await all('creators', 'ORDER BY c.id'), 'issue_id')
    const cast = group(await all('characters', 'ORDER BY c.id'), 'issue_id')
    const stories = group(await all('stories', 'ORDER BY s.position, s.id'), 'issue_id')
    const storyPeople = group(await all('story_creators', 'ORDER BY s.id'), 'story_id')
    const storyCast = group(await all('story_characters', 'ORDER BY s.id'), 'story_id')
    const items = (await all('copies'))
      .filter((c) => scope === 'all' || c.status === scope)
      .map((copy) => {
        const issue = issues.get(copy.issue_id)
        return issue && series.has(issue.series_id) && {
          copy, issue, series: series.get(issue.series_id), creators: creators.get(issue.id) ?? [], cast: cast.get(issue.id) ?? [],
          stories: (stories.get(issue.id) ?? []).map((story) => ({ story, people: storyPeople.get(story.id) ?? [], cast: storyCast.get(story.id) ?? [] })),
        }
      })
      .filter(Boolean)
      .sort((a, b) => a.series.title.toLowerCase().localeCompare(b.series.title.toLowerCase(), 'it')
        || (parseInt(a.issue.number, 10) || 0) - (parseInt(b.issue.number, 10) || 0) || a.issue.id - b.issue.id || a.copy.id - b.copy.id)

    const now = new Date()
    const stamp = `${now.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric' })} ${now.toLocaleTimeString('it-IT')}`
    if (kind === 'xml') {
      return { text: `<?xml version="1.0" encoding="utf-8"?>\n<comicinfo creationdate="${stamp}" generator="Fumettario" database="Telefono">\n<comiclist>\n${items.map(comic).join('\n')}\n</comiclist>\n</comicinfo>\n` }
    }
    const rows = items.map(({ issue, copy, series: s }) => [s.title, issue.number, issue.variant, issue.title, issue.subtitle, issue.publisher, issue.pub_year, issue.barcode,
      shape(issue), issue.pages, issue.genres, issue.language, issue.color, money(issue.cover_price, issue.cover_currency), money(copy.purchase_price, copy.purchase_currency),
      copy.condition, money(copy.estimated_value, copy.estimated_currency), STATUS[copy.status] ?? STATUS.owned, 1, copy.owner, copy.storage_box, copy.notes, issue.plot].map(cell).join('\t'))
    return { text: `\ufeff${[`# Fumettario - database «Telefono» - esportato il ${stamp.slice(0, 16)}`, COLUMNS.join('\t'), ...rows].join('\n')}\n` }
  })
}
