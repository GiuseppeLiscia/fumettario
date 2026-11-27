import { fmtDate, fmtPub, money } from './format'

// Modalità di visualizzazione dell'elenco (Visualizza → Vista lista)
export const LIST_MODES = [
  { id: 'list', label: 'Lista' },
  { id: 'cards', label: 'Schede' },
  { id: 'covers', label: 'Copertine' },
]

const leadInt = (text) => {
  const m = /^\s*(\d+)/.exec(String(text ?? ''))
  return m ? Number(m[1]) : null
}

const pubKey = ({ issue }) =>
  issue.pub_year ? issue.pub_year * 10000 + (issue.pub_month || 0) * 100 + (issue.pub_day || 0) : null

// Colonna di testo semplice: si ordina per il testo mostrato
const txt = (id, label, get) => ({
  id,
  label,
  text: (row) => get(row) ?? '',
  sort: (row) => get(row) ?? '',
})

const num = (id, label, text, sort) => ({ id, label, align: 'right', text, sort })

export const LIST_COLUMNS = [
  txt('series', 'Serie', ({ series }) => series.title),
  num(
    'number',
    'Numero',
    ({ issue }) => issue.number + (issue.variant ? ` (${issue.variant})` : ''),
    ({ issue }) => leadInt(issue.number) ?? issue.number,
  ),
  txt('variant', 'Variant', ({ issue }) => issue.variant),
  txt('title', 'Titolo', ({ issue }) => issue.title),
  txt('publisher', 'Casa Editrice', ({ issue }) => issue.publisher),
  { id: 'date', label: 'Data', text: ({ issue }) => fmtPub(issue) ?? '', sort: pubKey },
  num('pages', 'Pagine', ({ issue }) => issue.pages ?? '', ({ issue }) => issue.pages),
  txt('format', 'Formato', ({ issue }) => issue.format),
  txt('color', 'Colore', ({ issue }) => issue.color),
  txt('genres', 'Genere', ({ issue }) => issue.genres),
  txt('authors', 'Autori', ({ issue }) => issue.authors),
  num(
    'cover_price',
    'Prezzo copertina',
    ({ issue }) => money(issue.cover_price, issue.cover_currency) ?? '',
    ({ issue }) => issue.cover_price,
  ),
  num(
    'purchase_price',
    'Prezzo acquisto',
    ({ copy }) => money(copy.purchase_price, copy.purchase_currency) ?? '',
    ({ copy }) => copy.purchase_price,
  ),
  num(
    'estimated_value',
    'Valore',
    ({ copy }) => money(copy.estimated_value, copy.estimated_currency) ?? '',
    ({ copy }) => copy.estimated_value,
  ),
  {
    id: 'purchase_date',
    label: 'Data acquisto',
    text: ({ copy }) => fmtDate(copy.purchase_date) ?? '',
    sort: ({ copy }) => copy.purchase_date,
  },
  txt('status', 'Stato', ({ copy }) =>
    copy.status === 'owned' ? 'Nella collezione' : 'Lista desideri',
  ),
  txt('loan', 'Prestato a', ({ loan }) => loan?.borrower),
  txt('condition', 'Condizione', ({ copy }) => copy.condition),
  num(
    'rating',
    'Voto',
    ({ copy }) => (copy.rating ? `${copy.rating}/10` : ''),
    ({ copy }) => copy.rating || null,
  ),
  txt('owner', 'Proprietario', ({ copy }) => copy.owner),
  txt('storage_box', 'Storage Box', ({ copy }) => copy.storage_box),
  txt('is_read', 'Letto', ({ copy }) => (copy.is_read ? 'Sì' : '')),
  {
    id: 'read_date',
    label: 'Data lettura',
    text: ({ copy }) => fmtDate(copy.read_date) ?? '',
    sort: ({ copy }) => copy.read_date,
  },
]

export const DEFAULT_COLUMNS = ['series', 'number', 'title', 'date', 'estimated_value', 'status']

export const isColumnId = (id) => LIST_COLUMNS.some((c) => c.id === id)

const isEmpty = (v) => v === null || v === undefined || v === ''

// Ordina le righe per una colonna; i valori vuoti restano sempre in fondo
export function sortRows(rows, column, dir) {
  const sign = dir === 'desc' ? -1 : 1
  return [...rows].sort((x, y) => {
    const a = column.sort(x)
    const b = column.sort(y)
    const emptyA = isEmpty(a)
    const emptyB = isEmpty(b)
    if (emptyA || emptyB) return emptyA === emptyB ? 0 : emptyA ? 1 : -1
    const result =
      typeof a === 'number' && typeof b === 'number'
        ? a - b
        : String(a).localeCompare(String(b), 'it', { numeric: true, sensitivity: 'base' })
    return result * sign
  })
}