import { fmtDate } from './format'

// Aggiunge a ogni albo il prestito in corso (o null). `loans` arriva dal più recente al più vecchio.
export function attachLoans(rows, loans) {
  const byCopy = new Map()
  for (const loan of loans ?? []) {
    if (!byCopy.has(loan.copy_id)) byCopy.set(loan.copy_id, loan)
  }
  return rows.map((row) => ({ ...row, loan: byCopy.get(row.copy.id) ?? null }))
}

// «In prestito a Mario Rossi dal 03/09/2026»
export function loanLabel(loan) {
  const since = loan.loan_date ? fmtDate(loan.loan_date) : null
  return `In prestito a ${loan.borrower}` + (since ? ` dal ${since}` : '')
}

// Controllo della data di restituzione (stesse regole del server); stringa vuota = valida
export function returnDateProblem(returned, loanDate, today) {
  if (!returned) return 'Indica la data di restituzione'
  if (returned > today) return 'La data di restituzione non può essere nel futuro'
  if (loanDate && returned < loanDate) {
    return `La data di restituzione non può precedere il prestito (${fmtDate(loanDate)})`
  }
  return ''
}

// «Dylan Dog #12 (Variant) — Titolo» a partire da una riga della Gestione Prestiti
export function comicLabel({ series, number, variant, title }) {
  return `${series} #${number}` + (variant ? ` (${variant})` : '') + (title ? ` — ${title}` : '')
}