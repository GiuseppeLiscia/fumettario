import { formatDateParts, formatIsoDate } from './dateFormat'
import { getSettings } from './settings'

export async function shrinkImage(file, maxSide = 1400) {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('conversione'))), 'image/jpeg', 0.88),
  )
}

export const euro = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' })

export const fmtDate = (d) =>
  d ? formatIsoDate(d, getSettings().dateFormat) || new Date(d).toLocaleDateString('it-IT') : ''

export const MONTHS = [
  'Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno',
  'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre',
]

export const numOrNull = (v) => (v === '' || v === null || v === undefined ? null : Number(v))

export function fmtPub(issue) {
  if (issue.pub_year) {
    return formatDateParts(issue.pub_year, issue.pub_month, issue.pub_day, getSettings().dateFormat)
  }
  return fmtDate(issue.release_date)
}

export function toIsoDate(d, m, y) {
  if (!d || !m || !y) return null
  const day = Number(d)
  const month = Number(m)
  const year = Number(y)
  if (year < 1800 || year > 2100) return null
  const date = new Date(year, month - 1, day)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function dateState(d, m, y) {
  const filled = [d, m, y].filter(Boolean).length
  if (filled === 0) return 'empty'
  return toIsoDate(d, m, y) ? 'ok' : 'bad'
}

export function dateParts(iso) {
  if (!iso) return ['', '', '']
  const [y, m, d] = iso.split('-')
  return [String(Number(d)), String(Number(m)), y]
}
export const CURRENCIES = [
  ['EUR', '€ Euro'],
  ['ITL', 'Lire'],
  ['USD', '$ Dollari'],
  ['GBP', '£ Sterlina'],
]

export function money(value, currency = 'EUR') {
  if (value === null || value === undefined || value === '') return null
  if (currency === 'ITL') {
    return `${new Intl.NumberFormat('it-IT', { maximumFractionDigits: 0 }).format(value)} Lire`
  }
  return new Intl.NumberFormat('it-IT', {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
  }).format(value)
}