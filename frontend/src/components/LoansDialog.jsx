import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'
import { sendCommand } from '../lib/commands'
import { fmtDate } from '../lib/format'
import { comicLabel } from '../lib/loans'
import { ReturnDialog } from './ReturnDialog'

// Una riga della gestione, nella forma che si aspetta la finestra di restituzione
const rowFor = (item) => ({
  series: { title: item.series },
  issue: { number: item.number, variant: item.variant, title: item.title },
  loan: {
    id: item.id,
    borrower: item.borrower,
    loan_date: item.loan_date,
    notes: item.notes,
  },
})

const day = (iso) => (iso ? fmtDate(iso) : '')

export function LoansDialog({ onClose }) {
  const [data, setData] = useState({ current: [], history: [] })
  const [loaded, setLoaded] = useState(false)
  const [selectedId, setSelectedId] = useState(null)
  const [returning, setReturning] = useState(null)
  const [error, setError] = useState('')

  const refresh = useCallback(
    () =>
      api
        .loansOverview()
        .then((d) => {
          setData(d)
          setError('')
        })
        .catch((e) => setError(e.message))
        .finally(() => setLoaded(true)),
    [],
  )

  useEffect(() => {
    refresh()
  }, [refresh])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !returning) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, returning])

  const selected = data.current.find((i) => i.id === selectedId) ?? null

  return createPortal(
    <div className="modal-backdrop" role="presentation">
      <div className="modal loans" role="dialog" aria-modal="true" aria-label="Gestione prestiti">
        <h2>Gestione Prestiti</h2>

        <section className="loans-section">
          <h3>Fumetti prestati ({data.current.length})</h3>
          <div className="loans-grid">
            <table className="loans-table pick">
              <thead>
                <tr>
                  <th>Fumetto</th>
                  <th>Prestato a</th>
                  <th>Data di prestito</th>
                  <th>Note prestito</th>
                </tr>
              </thead>
              <tbody>
                {loaded && data.current.length === 0 && (
                  <tr>
                    <td colSpan={4} className="muted">Nessun fumetto in prestito.</td>
                  </tr>
                )}
                {data.current.map((item) => (
                  <tr
                    key={item.id}
                    className={item.id === selectedId ? 'sel' : ''}
                    onClick={() => setSelectedId(item.id)}
                  >
                    <td>{comicLabel(item)}</td>
                    <td>{item.borrower}</td>
                    <td>{day(item.loan_date)}</td>
                    <td className="note" title={item.notes ?? ''}>{item.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="loans-section">
          <h3>Cronologia prestiti ({data.history.length})</h3>
          <div className="loans-grid">
            <table className="loans-table">
              <thead>
                <tr>
                  <th>Fumetto</th>
                  <th>Prestato a</th>
                  <th>Data di prestito</th>
                  <th>Data restituzione</th>
                  <th>Note prestito</th>
                  <th>Note restituzione</th>
                </tr>
              </thead>
              <tbody>
                {loaded && data.history.length === 0 && (
                  <tr>
                    <td colSpan={6} className="muted">Nessun prestito concluso.</td>
                  </tr>
                )}
                {data.history.map((item) => (
                  <tr key={item.id}>
                    <td>{comicLabel(item)}</td>
                    <td>{item.borrower}</td>
                    <td>{day(item.loan_date)}</td>
                    <td>{day(item.returned_date)}</td>
                    <td className="note" title={item.notes ?? ''}>{item.notes}</td>
                    <td className="note" title={item.return_notes ?? ''}>{item.return_notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <div className="modal-foot">
          {error ? <span className="error">{error}</span> : <span />}
          <div className="row">
            <button type="button" disabled={!selected} onClick={() => setReturning(selected)}>
              Restituito
            </button>
            <button type="button" onClick={onClose}>Chiudi</button>
          </div>
        </div>
      </div>

      {returning && (
        <ReturnDialog
          row={rowFor(returning)}
          onClose={() => setReturning(null)}
          onReturned={() => {
            refresh()
            sendCommand('refresh')
          }}
        />
      )}
    </div>,
    document.body,
  )
}