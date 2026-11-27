import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'
import { fmtDate } from '../lib/format'
import { todayIso } from '../lib/today'

export function LendDialog({ row, onClose, onLent }) {
  const { copy, issue, series } = row
  const today = todayIso()
  const [borrower, setBorrower] = useState('')
  const [loanDate, setLoanDate] = useState(today)
  const [notes, setNotes] = useState('')
  const [borrowers, setBorrowers] = useState([])
  const [openLoan, setOpenLoan] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const title =
    `${series.title} #${issue.number}` +
    (issue.variant ? ` (${issue.variant})` : '') +
    (issue.title ? ` — ${issue.title}` : '')

  useEffect(() => {
    let cancelled = false
    api
      .loanBorrowers()
      .then((names) => {
        if (!cancelled) setBorrowers(names)
      })
      .catch(() => {})
    api
      .loans(`?copy_id=${copy.id}&open_only=true`)
      .then((list) => {
        if (!cancelled) setOpenLoan(list[0] ?? null)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [copy.id])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const canSave =
    borrower.trim() !== '' && loanDate !== '' && loanDate <= today && !openLoan && !saving

  const submit = async (e) => {
    e.preventDefault()
    if (!canSave) return
    setSaving(true)
    setError('')
    try {
      const loan = await api.createLoan({
        copy_id: copy.id,
        borrower,
        loan_date: loanDate,
        notes,
      })
      onLent(loan)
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
        aria-label="Presta fumetto"
        onSubmit={submit}
      >
        <h2>Presta fumetto</h2>

        <div className="stack">
          <label className="cf-label" htmlFor="lend-comic">Fumetto</label>
          <input id="lend-comic" value={title} readOnly />
        </div>

        {openLoan && (
          <p className="warn">
            Questo fumetto è già in prestito a {openLoan.borrower} dal {fmtDate(openLoan.loan_date)}.
          </p>
        )}

        <div className="stack">
          <label className="cf-label" htmlFor="lend-borrower">Prestato a</label>
          <input
            id="lend-borrower"
            list="lend-borrowers"
            autoComplete="off"
            autoFocus
            placeholder="Scegli un nome o scrivine uno nuovo"
            value={borrower}
            onChange={(e) => setBorrower(e.target.value)}
          />
          <datalist id="lend-borrowers">
            {borrowers.map((name) => <option key={name} value={name} />)}
          </datalist>
        </div>

        <div className="stack">
          <label className="cf-label" htmlFor="lend-date">Data prestito</label>
          <input
            id="lend-date"
            type="date"
            required
            max={today}
            value={loanDate}
            onChange={(e) => setLoanDate(e.target.value)}
          />
        </div>

        <div className="stack">
          <label className="cf-label" htmlFor="lend-notes">Note prestito</label>
          <textarea
            id="lend-notes"
            rows={4}
            maxLength={2000}
            placeholder="Stato di conservazione, luogo di consegna…"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        {error && <p className="error">{error}</p>}

        <div className="modal-foot">
          <span />
          <div className="row">
            <button type="submit" disabled={!canSave}>Conferma</button>
            <button type="button" onClick={onClose}>Annulla</button>
          </div>
        </div>
      </form>
    </div>,
    document.body,
  )
}