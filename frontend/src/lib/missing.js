// Fumetti mancanti (Strumenti): ricerca nella tabella, testo da esportare e download

const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')

// Albi che contengono tutte le parole cercate (senza accenti né maiuscole) in serie, numero, variant o titolo
export function filterMissing(rows, query) {
  const words = fold(query).split(/\s+/).filter(Boolean)
  if (!words.length) return rows
  return rows.filter((row) => {
    const hay = fold(
      `${row.series.title} ${row.issue.number} ${row.issue.variant ?? ''} ${row.issue.title ?? ''}`,
    )
    return words.every((w) => hay.includes(w))
  })
}

// «Dylan Dog #12 (Variant) - Titolo»
export function missingLine({ series, issue }) {
  return (
    `${series.title} #${issue.number}` +
    (issue.variant ? ` (${issue.variant})` : '') +
    (issue.title ? ` - ${issue.title}` : '')
  )
}

export const countLabel = (total, shown) =>
  shown === total
    ? `${total} ${total === 1 ? 'albo' : 'albi'} nella lista desideri`
    : `${shown} di ${total} albi`

const two = (n) => String(n).padStart(2, '0')

export function missingFileName(now = new Date()) {
  return `fumetti-mancanti-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}.txt`
}

// Testo del file: intestazione e un albo per riga, nell'ordine mostrato (a capo di Windows)
export function missingText(rows, { query = '', now = new Date() } = {}) {
  const date = `${two(now.getDate())}/${two(now.getMonth() + 1)}/${now.getFullYear()}`
  const lines = [
    'Fumetti mancanti (lista desideri)',
    `Esportato il ${date} - ${rows.length} ${rows.length === 1 ? 'albo' : 'albi'}`,
  ]
  if (query.trim()) lines.push(`Filtro: "${query.trim()}"`)
  lines.push('')
  for (const row of rows) lines.push(missingLine(row))
  return lines.join('\r\n') + '\r\n'
}

export function downloadText(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}