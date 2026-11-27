// Stampa: colonne, ordinamento, impostazioni e calcolo delle pagine.
// Nessuna dipendenza dal browser: si prova da solo. Le misure sono in millimetri.

export const PT = 25.4 / 72 // un punto tipografico in mm
export const PAPERS = { A4: [210, 297], A3: [297, 420], A5: [148, 210], Letter: [215.9, 279.4], Legal: [215.9, 355.6] }
export const FONTS = ['Arial', 'Calibri', 'Courier New', 'Georgia', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Verdana']
const SERIF = new Set(['Georgia', 'Times New Roman'])
export const fontStack = (name) => `"${name}", ${SERIF.has(name) ? 'serif' : name === 'Courier New' ? 'monospace' : 'sans-serif'}`
export const COVER_ROW_MM = 13 // altezza di una riga con la copertina
export const PAGE_TRIM = 0.5 // la pagina è un po' più bassa del foglio: evita una pagina vuota in fondo
const SAFETY = 1 // piccolo margine di sicurezza nel calcolo dello spazio per le righe
export const SORT_LEVELS = 3
export const MAX_PER_PAGE = 200

// ---------- Colonne ----------

const s = (v) => (v === null || v === undefined ? '' : String(v))
const numOrNull = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v))
export const IDENTITY_FMT = { date: (v) => s(v), pub: (issue) => [issue?.pub_day, issue?.pub_month, issue?.pub_year].filter(Boolean).join('/'), money: (v, cur) => (v === null || v === undefined ? '' : `${v} ${cur ?? ''}`.trim()) }
const oneLine = (v) => s(v).replace(/\s+/g, ' ').trim()

// w = peso della larghezza relativa; num = valore numerico per ordinare; sort = valore di ordinamento in testo
export const COLUMN_DEFS = [
  { key: 'series', label: 'Serie', w: 18, text: (r) => s(r.series?.title) },
  { key: 'number', label: 'Uscita n.', w: 6, align: 'right', text: (r) => s(r.issue?.number), num: (r) => numOrNull(parseFloat(r.issue?.number)) },
  { key: 'variant', label: 'Variant', w: 8, text: (r) => s(r.issue?.variant) },
  { key: 'title', label: 'Titolo', w: 22, text: (r) => s(r.issue?.title) },
  { key: 'subtitle', label: 'Sottotitolo', w: 16, text: (r) => s(r.issue?.subtitle) },
  { key: 'authors', label: 'Autori', w: 18, text: (r) => s(r.issue?.authors) },
  { key: 'date', label: 'Data di pubblicazione', head: 'Data', w: 10, text: (r, f) => s(f.pub(r.issue)), num: (r) => (r.issue?.pub_year ? r.issue.pub_year * 10000 + (r.issue.pub_month || 0) * 100 + (r.issue.pub_day || 0) : null) },
  { key: 'publisher', label: 'Casa editrice', w: 14, text: (r) => s(r.issue?.publisher) },
  { key: 'format', label: 'Formato', w: 10, text: (r) => s(r.issue?.format) },
  { key: 'dimensions', label: 'Misure', w: 9, text: (r) => s(r.issue?.dimensions) },
  { key: 'tpb', label: 'TPB', w: 4, text: (r) => (r.issue?.tpb ? 'Sì' : '') },
  { key: 'genres', label: 'Genere', w: 14, text: (r) => s(r.issue?.genres) },
  { key: 'pages', label: 'Pagine', w: 6, align: 'right', text: (r) => s(r.issue?.pages), num: (r) => numOrNull(r.issue?.pages) },
  { key: 'language', label: 'Linguaggio', w: 9, text: (r) => s(r.issue?.language) },
  { key: 'color', label: 'Colore', w: 8, text: (r) => s(r.issue?.color) },
  { key: 'cover_price', label: 'Prezzo copertina', w: 9, align: 'right', text: (r, f) => s(f.money(r.issue?.cover_price, r.issue?.cover_currency)), num: (r) => numOrNull(r.issue?.cover_price) },
  { key: 'barcode', label: 'Codice a barre', w: 14, text: (r) => s(r.issue?.barcode) },
  { key: 'status', label: 'Stato', w: 11, text: (r) => (r.copy?.status === 'owned' ? 'Posseduto' : r.copy?.status === 'wishlist' ? 'Lista desideri' : '') },
  { key: 'owner', label: 'Proprietario', w: 11, text: (r) => s(r.copy?.owner) },
  { key: 'is_read', label: 'Letto', w: 5, text: (r) => (r.copy?.is_read ? 'Sì' : '') },
  { key: 'times_read', label: 'Volte letto', w: 6, align: 'right', text: (r) => (r.copy?.times_read ? s(r.copy.times_read) : ''), num: (r) => numOrNull(r.copy?.times_read) },
  { key: 'read_date', label: 'Data lettura', w: 9, text: (r, f) => s(f.date(r.copy?.read_date)), sort: (r) => s(r.copy?.read_date) },
  { key: 'rating', label: 'Voto', w: 5, align: 'right', text: (r) => (r.copy?.rating ? `${r.copy.rating}/10` : ''), num: (r) => numOrNull(r.copy?.rating) },
  { key: 'storage_box', label: 'Storage Box', w: 9, text: (r) => s(r.copy?.storage_box) },
  { key: 'condition', label: 'Condizione', w: 9, text: (r) => s(r.copy?.condition) },
  { key: 'notes', label: 'Note', w: 20, text: (r) => oneLine(r.copy?.notes) },
  { key: 'purchase_price', label: "Prezzo d'acquisto", w: 9, align: 'right', text: (r, f) => s(f.money(r.copy?.purchase_price, r.copy?.purchase_currency)), num: (r) => numOrNull(r.copy?.purchase_price) },
  { key: 'estimated_value', label: 'Valore stimato', w: 9, align: 'right', text: (r, f) => s(f.money(r.copy?.estimated_value, r.copy?.estimated_currency)), num: (r) => numOrNull(r.copy?.estimated_value) },
  { key: 'purchase_date', label: "Data d'acquisto", w: 9, text: (r, f) => s(f.date(r.copy?.purchase_date)), sort: (r) => s(r.copy?.purchase_date) },
]
export const COLUMN_KEYS = COLUMN_DEFS.map((c) => c.key)
// intestazione stampata (più corta dell'etichetta, se serve) e larghezza relativa: mai più stretta del suo testo
export const headOf = (def) => def.head ?? def.label
export const weightOf = (def, translatedHead = headOf(def)) => Math.max(def.w, translatedHead.length * 1.05)
export const COLUMN_BY_KEY = Object.fromEntries(COLUMN_DEFS.map((c) => [c.key, c]))
export const DEFAULT_COLUMNS = ['series', 'number', 'title', 'date', 'publisher', 'format', 'status']

// ---------- Impostazioni ----------

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const pick = (v, allowed, def) => (allowed.includes(v) ? v : def)
const int = (v, min, max, def) => {
  const n = Math.round(Number(v))
  return Number.isFinite(n) && v !== '' && v !== null && v !== undefined ? Math.min(max, Math.max(min, n)) : def
}
const num = (v, min, max, def) => {
  const n = Number(v)
  return Number.isFinite(n) && v !== '' && v !== null && v !== undefined ? Math.min(max, Math.max(min, n)) : def
}
const bool = (v, def) => (typeof v === 'boolean' ? v : def)
const text = (v, max, def) => (typeof v === 'string' ? v.slice(0, max) : def)
const color = (v, def) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : def)

export const defaultSort = () => [{ key: 'series', dir: 'asc' }, { key: 'number', dir: 'asc' }]
const defaultReport = (title) => ({ title, date: true, font: 'Arial', size: 8, color: '#000000' })

export function defaultSettings() {
  return {
    kind: 'list',
    scope: 'all',
    sortMode: 'main',
    sort: defaultSort(),
    list: { columns: [...DEFAULT_COLUMNS], cover: false, mode: 'paged', perPage: 40, zebra: true, report: defaultReport('Elenco') },
    thumbs: { cols: 5, rows: 5, caption: true, bg: '#ffffff', report: defaultReport('Miniature') },
    hf: {
      header: { on: false, left: '', center: '', right: '' },
      footer: { on: true, left: '', center: 'Pagina {pagina} di {pagine}', right: '{data}' },
      size: 8,
      line: true,
    },
  }
}

function normReport(r, def) {
  const x = isObj(r) ? r : {}
  return { title: text(x.title, 80, def.title), date: bool(x.date, def.date), font: pick(x.font, FONTS, def.font), size: int(x.size, 5, 30, def.size), color: color(x.color, def.color) }
}
function normSort(v, def) {
  if (!Array.isArray(v)) return def
  const seen = new Set()
  const out = []
  for (const item of v) {
    if (!isObj(item) || !COLUMN_BY_KEY[item.key] || seen.has(item.key)) continue
    seen.add(item.key)
    out.push({ key: item.key, dir: item.dir === 'desc' ? 'desc' : 'asc' })
    if (out.length === SORT_LEVELS) break
  }
  return out.length ? out : def
}
function normColumns(v, def) {
  if (!Array.isArray(v)) return def
  const out = [...new Set(v.filter((k) => COLUMN_BY_KEY[k]))]
  return out.length ? out : def
}
function normHf(v, def) {
  const x = isObj(v) ? v : {}
  return { on: bool(x.on, def.on), left: text(x.left, 100, def.left), center: text(x.center, 100, def.center), right: text(x.right, 100, def.right) }
}

export function normalizeSettings(raw) {
  const r = isObj(raw) ? raw : {}
  const D = defaultSettings()
  const l = isObj(r.list) ? r.list : {}
  const t = isObj(r.thumbs) ? r.thumbs : {}
  const h = isObj(r.hf) ? r.hf : {}
  return {
    kind: pick(r.kind, ['list', 'thumbs'], D.kind),
    scope: pick(r.scope, ['all', 'selected'], D.scope),
    sortMode: pick(r.sortMode, ['main', 'custom'], D.sortMode),
    sort: normSort(r.sort, D.sort),
    list: {
      columns: normColumns(l.columns, D.list.columns),
      cover: bool(l.cover, D.list.cover),
      mode: pick(l.mode, ['single', 'paged'], D.list.mode),
      perPage: int(l.perPage, 1, MAX_PER_PAGE, D.list.perPage),
      zebra: bool(l.zebra, D.list.zebra),
      report: normReport(l.report, D.list.report),
    },
    thumbs: {
      cols: int(t.cols, 1, 12, D.thumbs.cols),
      rows: int(t.rows, 1, 12, D.thumbs.rows),
      caption: bool(t.caption, D.thumbs.caption),
      bg: color(t.bg, D.thumbs.bg),
      report: normReport(t.report, D.thumbs.report),
    },
    hf: { header: normHf(h.header, D.hf.header), footer: normHf(h.footer, D.hf.footer), size: int(h.size, 5, 16, D.hf.size), line: bool(h.line, D.hf.line) },
  }
}

// ---------- Pagina ----------

export const DEFAULT_SETUP = { paper: 'A4', orientation: 'portrait', margins: { top: 12, right: 12, bottom: 12, left: 12 } }
export function normalizeSetup(raw) {
  const r = isObj(raw) ? raw : {}
  const m = isObj(r.margins) ? r.margins : {}
  return {
    paper: pick(r.paper, Object.keys(PAPERS), DEFAULT_SETUP.paper),
    orientation: pick(r.orientation, ['portrait', 'landscape'], DEFAULT_SETUP.orientation),
    margins: { top: num(m.top, 0, 40, 12), right: num(m.right, 0, 40, 12), bottom: num(m.bottom, 0, 40, 12), left: num(m.left, 0, 40, 12) },
  }
}
export function pageBox(setup) {
  const p = normalizeSetup(setup)
  const [pw, ph] = PAPERS[p.paper]
  const [w, h] = p.orientation === 'landscape' ? [ph, pw] : [pw, ph]
  const { top, right, bottom, left } = p.margins
  return { w, h, mt: top, mr: right, mb: bottom, ml: left, cw: w - left - right, ch: h - top - bottom }
}

// ---------- Ordinamento e scelta dei fumetti ----------

const collator = new Intl.Collator('it', { numeric: true, sensitivity: 'base' })
export function sortRows(rows, keys, fmt = IDENTITY_FMT) {
  const cols = keys.map((k) => ({ ...k, def: COLUMN_BY_KEY[k.key] })).filter((k) => k.def)
  const cache = new Map()
  const val = (row, def) => {
    let m = cache.get(row)
    if (!m) cache.set(row, (m = {}))
    if (!(def.key in m)) m[def.key] = def.num ? def.num(row) : def.sort ? def.sort(row) : def.text(row, fmt)
    return m[def.key]
  }
  const indexed = rows.map((row, i) => ({ row, i }))
  indexed.sort((a, b) => {
    for (const { def, dir } of cols) {
      const x = val(a.row, def)
      const y = val(b.row, def)
      const xe = x === null || x === undefined || x === ''
      const ye = y === null || y === undefined || y === ''
      if (xe || ye) {
        if (xe && ye) continue
        return xe ? 1 : -1 // i vuoti vanno sempre in fondo
      }
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y))
      if (c !== 0) return dir === 'desc' ? -c : c
    }
    return a.i - b.i // a parità, l'ordine di partenza
  })
  return indexed.map((x) => x.row)
}
export const describeSort = (keys) => keys.map((k) => COLUMN_BY_KEY[k.key]?.label ?? k.key).join('; ')

// ---------- Segnaposto di intestazione e piè di pagina ----------

export function expandTokens(textValue, ctx) {
  return String(textValue ?? '').replace(/\{(titolo|data|ora|pagina|pagine|totale)\}/gi, (_, name) => String(ctx[name.toLowerCase()] ?? ''))
}

// ---------- Impaginazione ----------

const chunk = (items, size) => {
  const pages = []
  for (let i = 0; i < items.length; i += size) pages.push(items.slice(i, i + size))
  return pages.length ? pages : [[]]
}

export function layoutReport(items, settings, setup) {
  const st = normalizeSettings(settings)
  const box = pageBox(setup)
  const sec = st[st.kind]
  const size = sec.report.size
  const titleH = (size + 4) * 1.25 * PT + 3
  const headerH = st.hf.header.on ? st.hf.size * 1.4 * PT + 2 : 0
  const footerH = st.hf.footer.on ? st.hf.size * 1.4 * PT + 2 : 0
  const bodyH = Math.max(10, box.ch - PAGE_TRIM - SAFETY - titleH - headerH - footerH)
  const base = { kind: st.kind, box, titleH, headerH, footerH, bodyH, total: items.length }
  if (st.kind === 'list') {
    const lineH = size * 1.25 * PT
    const rowH = Math.max(lineH + 1.8, sec.cover ? COVER_ROW_H(size) : 0)
    const headH = lineH + 2.4
    const fit = Math.max(1, Math.floor((bodyH - headH) / rowH))
    const perPage = sec.mode === 'single' ? fit : Math.min(sec.perPage, fit)
    const pages = chunk(items, perPage)
    return { ...base, rowH, headH, fit, perPage, pages, pageCount: pages.length, clamped: sec.mode === 'paged' && sec.perPage > fit }
  }
  const perPage = sec.cols * sec.rows
  const pages = chunk(items, perPage)
  const capH = sec.caption ? 2 * size * 1.2 * PT + 1 : 0
  return { ...base, cols: sec.cols, rows: sec.rows, cellW: box.cw / sec.cols, cellH: bodyH / sec.rows, capH, perPage, fit: perPage, pages, pageCount: pages.length, clamped: false }
}
function COVER_ROW_H() {
  return COVER_ROW_MM
}