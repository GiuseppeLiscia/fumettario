// Formati di data scelti nelle Impostazioni (Visualizzazione → Formato data)

export const DATE_FORMATS = [
  { id: 'DD/MM/YYYY', label: 'GG/MM/AAAA (31/12/2026)' },
  { id: 'MM/DD/YYYY', label: 'MM/GG/AAAA (12/31/2026)' },
  { id: 'YYYY-MM-DD', label: 'AAAA-MM-GG (2026-12-31)' },
]

const two = (n) => String(n).padStart(2, '0')

// Data anche parziale: giorno, mese e anno; solo mese e anno; solo anno
export function formatDateParts(year, month, day, format = 'DD/MM/YYYY') {
  if (!year) return ''
  const y = String(year)
  if (month && day) {
    if (format === 'MM/DD/YYYY') return `${two(month)}/${two(day)}/${y}`
    if (format === 'YYYY-MM-DD') return `${y}-${two(month)}-${two(day)}`
    return `${two(day)}/${two(month)}/${y}`
  }
  if (month) return format === 'YYYY-MM-DD' ? `${y}-${two(month)}` : `${two(month)}/${y}`
  return y
}

// Data nel formato aaaa-mm-gg (anche con l'ora dopo); testo vuoto se non è una data di questo tipo
export function formatIsoDate(iso, format = 'DD/MM/YYYY') {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''))
  return m ? formatDateParts(Number(m[1]), Number(m[2]), Number(m[3]), format) : ''
}