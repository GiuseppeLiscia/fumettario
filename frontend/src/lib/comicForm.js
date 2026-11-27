import { dateParts, dateState, numOrNull, toIsoDate } from './format'

export const EMPTY = {
  series: '', tpb: false, pubDay: '', pubMonth: '', pubYear: '',
  number: '', variant: '', barcode: '', format: '', dimensions: '',
  title: '', publisher: '', subtitle: '', plot: '', genres: [],
  pages: '', language: '', color: '', coverPrice: '', coverCurrency: 'EUR',
  status: 'owned', rating: 0, storageBox: '', quantity: 1,
  owner: '', isRead: false, timesRead: 0,
  readDay: '', readMonth: '', readYear: '',
  buyDay: '', buyMonth: '', buyYear: '',
  condition: '', price: '', priceCurrency: 'EUR',
  value: '', valueCurrency: 'EUR', notes: '',
  cover: '', authors: '',
  creators: [], characters: [],
  backCover: '', coverFile: null, backFile: null,
  coverName: '', backName: '', coverRemove: false, backRemove: false,
  stories: [],
}

export function formProblem(f, isEdit) {
  if (!isEdit && !f.series.trim()) {
    return { tab: 'principale', message: 'La serie è obbligatoria.' }
  }
  if (!f.number.trim()) {
    return { tab: 'principale', message: 'Il numero (Uscita n.) è obbligatorio.' }
  }

  if (f.pubDay || f.pubMonth || f.pubYear) {
    const year = Number(f.pubYear)
    if (!f.pubYear) {
      return { tab: 'principale', message: "Nella data di pubblicazione l'anno è obbligatorio." }
    }
    if (year < 1800 || year > 2100) {
      return { tab: 'principale', message: 'Anno di pubblicazione non valido.' }
    }
    if (f.pubDay && !f.pubMonth) {
      return {
        tab: 'principale',
        message: 'Nella data di pubblicazione, se indichi il giorno devi indicare anche il mese.',
      }
    }
    if (f.pubDay && !toIsoDate(f.pubDay, f.pubMonth, f.pubYear)) {
      return { tab: 'principale', message: 'La data di pubblicazione non esiste.' }
    }
  }

  if (dateState(f.readDay, f.readMonth, f.readYear) === 'bad') {
    return {
      tab: 'personale',
      message:
        'Data lettura non valida: indica giorno, mese e anno (l\'anno è obbligatorio), oppure lascia tutto vuoto.',
    }
  }
  if (dateState(f.buyDay, f.buyMonth, f.buyYear) === 'bad') {
    return {
      tab: 'personale',
      message:
        "Data d'acquisto non valida: indica giorno, mese e anno (l'anno è obbligatorio), oppure lascia tutto vuoto.",
    }
  }
  return null
}

export const issuePayload = (f) => ({
  title: f.title || null,
  subtitle: f.subtitle || null,
  plot: f.plot || null,
  genres: f.genres.length ? f.genres.join(', ') : null,
  pages: numOrNull(f.pages),
  language: f.language || null,
  color: f.color || null,
  format: f.format || null,
  dimensions: f.dimensions.trim() || null,
  publisher: f.publisher || null,
  tpb: f.tpb,
  variant: f.variant.trim() || null,
  pub_day: numOrNull(f.pubDay),
  pub_month: numOrNull(f.pubMonth),
  pub_year: numOrNull(f.pubYear),
  cover_price: numOrNull(f.coverPrice),
  cover_currency: f.coverCurrency,
  authors: f.authors || null,
  barcode: f.barcode.trim() || null,
})

export const copyPayload = (f) => ({
  status: f.status,
  condition: f.condition || null,
  purchase_price: numOrNull(f.price),
  purchase_currency: f.priceCurrency,
  purchase_date: toIsoDate(f.buyDay, f.buyMonth, f.buyYear),
  estimated_value: numOrNull(f.value),
  estimated_currency: f.valueCurrency,
  notes: f.notes || null,
  rating: f.rating ? Number(f.rating) : null,
  storage_box: f.storageBox || null,
  owner: f.owner || null,
  is_read: f.isRead,
  times_read: Number(f.timesRead) || 0,
  read_date: toIsoDate(f.readDay, f.readMonth, f.readYear),
})

export const listPairs = (f) => [
  ['format', f.format],
  ['language', f.language],
  ['color', f.color],
  ['publisher', f.publisher],
  ['storage_box', f.storageBox],
  ['owner', f.owner],
  ...f.genres.map((g) => ['genre', g]),
]

export function issueToForm(issue, seriesTitle) {
  return {
    series: seriesTitle,
    tpb: !!issue.tpb,
    pubDay: issue.pub_day ?? '',
    pubMonth: issue.pub_month ?? '',
    pubYear: issue.pub_year ?? '',
    number: issue.number,
    variant: issue.variant ?? '',
    barcode: issue.barcode ?? '',
    format: issue.format ?? '',
    dimensions: issue.dimensions ?? '',
    title: issue.title ?? '',
    publisher: issue.publisher ?? '',
    subtitle: issue.subtitle ?? '',
    plot: issue.plot ?? '',
    genres: (issue.genres ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    pages: issue.pages ?? '',
    language: issue.language ?? '',
    color: issue.color ?? '',
    coverPrice: issue.cover_price ?? '',
    coverCurrency: issue.cover_currency ?? 'EUR',
    cover: issue.cover_url ?? '',
    backCover: issue.back_cover_url ?? '',
    authors: issue.authors ?? '',
  }
}

export function copyToForm(copy) {
  const [readDay, readMonth, readYear] = dateParts(copy.read_date)
  const [buyDay, buyMonth, buyYear] = dateParts(copy.purchase_date)
  return {
    status: copy.status,
    rating: copy.rating ?? 0,
    storageBox: copy.storage_box ?? '',
    owner: copy.owner ?? '',
    isRead: !!copy.is_read,
    timesRead: copy.times_read ?? 0,
    readDay, readMonth, readYear,
    buyDay, buyMonth, buyYear,
    condition: copy.condition ?? '',
    price: copy.purchase_price ?? '',
    priceCurrency: copy.purchase_currency ?? 'EUR',
    value: copy.estimated_value ?? '',
    valueCurrency: copy.estimated_currency ?? 'EUR',
    notes: copy.notes ?? '',
  }
}

export const rowToForm = ({ copy, issue, series }) => ({
  ...EMPTY,
  ...issueToForm(issue, series.title),
  ...copyToForm(copy),
})