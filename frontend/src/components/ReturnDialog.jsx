import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'
import { fmtDate } from '../lib/format'
import { returnDateProblem } from '../lib/loans'
import { todayIso } from '../lib/today'

export function ReturnDialog({ row, onClose, onReturned }) {
  const { issue, series, loan } = row
  const today = todayIso()
  const [returnedDate, setReturnedDate] = useState(today)
  const [notes, setNotes] = useState(loan.notes ?? '')
  const [returnNotes, setReturnNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const title =
    `${series.title} #${issue.number}` +
    (issue.variant ? ` (${issue.variant})` : '') +
    (issue.title ? ` — ${issue.title}` : '')

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const problem = returnDateProblem(returnedDate, loan.loan_date, today)
  const canSave = !problem && !saving

  const submit = async (e) => {
    e.preventDefault()
    if (!canSave) return
    setSaving(true)
    setError('')
    try {
      const closed = await api.returnLoan(loan.id, {
        returned_date: returnedDate,
        notes,
        return_notes: returnNotes,
      })
      onReturned(closed)
      onClose()
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  return createPortal(
    <div className="modal-backdrop" role="presentation">
      <form
        className="modal small lend"
        role="dialog"
        aria-modal="true"
        aria-label="Restituzione fumetto"
        onSubmit={submit}
      >
        <h2>Restituzione fumetto</h2>

        <div className="stack">
          <label className="cf-label" htmlFor="ret-comic">Fumetto</label>
          <input id="ret-comic" value={title} readOnly />
        </div>

        <div className="stack">
          <label className="cf-label" htmlFor="ret-borrower">Prestato a</label>
          <input id="ret-borrower" value={loan.borrower} readOnly />
          {loan.loan_date && <small className="hint">Prestato il {fmtDate(loan.loan_date)}</small>}
        </div>

        <div className="stack">
          <label className="cf-label" htmlFor="ret-date">Data restituzione</label>
          <input
            id="ret-date"
            type="date"
            required
            min={loan.loan_date || undefined}
            max={today}
            value={returnedDate}
            onChange={(e) => setReturnedDate(e.target.value)}
          />
          {problem && <small className="error">{problem}</small>}
        </div>

        <div className="stack">
          <label className="cf-label" htmlFor="ret-notes">Note prestito</label>
          <textarea
            id="ret-notes"
            rows={3}
            maxLength={2000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        <div className="stack">
          <label className="cf-label" htmlFor="ret-return-notes">Note restituzione</label>
          <textarea
            id="ret-return-notes"
            rows={3}
            maxLength={2000}
            placeholder="Stato del fumetto alla restituzione, osservazioni…"
            value={returnNotes}
            onChange={(e) => setReturnNotes(e.target.value)}
          />
        </div>

        {error && <p className="error">{error}</p>}

        <div className="modal-foot">
          <span />
          <div className="row">
            <button type="submit" disabled={!canSave}>Conferma Restituzione</button>
            <button type="button" onClick={onClose}>Annulla</button>
          </div>
        </div>
      </form>
    </div>,
    document.body,
  )
}