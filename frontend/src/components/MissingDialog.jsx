import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'
import { LIST_COLUMNS, sortRows } from '../lib/listColumns'
import {
  countLabel,
  downloadText,
  filterMissing,
  missingFileName,
  missingText,
} from '../lib/missing'
import { PrintDialog } from './print/PrintDialog'

// Stesse regole di ordinamento della tabella principale (il numero si ordina come numero)
const pick = (id, label) => ({ ...LIST_COLUMNS.find((c) => c.id === id), label })
const COLUMNS = [pick('series', 'Serie'), pick('number', 'Numero Albo'), pick('title', 'Titolo Albo')]
// Da dove parte la stampa di questa finestra (poi ricorda le impostazioni che scegli)
const PRINT_DEFAULTS = { list: { columns: ['series', 'number', 'title'], report: { title: 'Fumetti mancanti' } } }

export function MissingDialog({ onClose }) {
  const [rows, setRows] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState({ key: 'series', dir: 'asc' })
  const [printOpen, setPrintOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    api
      .copies('wishlist', '', null)
      .then((data) => {
        if (!cancelled) setRows(data)
      })
      .catch((e) => {
        if (!cancelled) setError(e.message)
      })
      .finally(() => {
        if (!cancelled) setLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const column = COLUMNS.find((c) => c.id === sort.key)
  
  const shown = sortRows(filterMissing(rows, query), column, sort.dir)
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault() // al posto della stampa del browser
        if (shown.length) setPrintOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [shown.length])

  const toggleSort = (id) =>
    setSort((s) =>
      s.key === id ? { key: id, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key: id, dir: 'asc' },
    )

  const exportText = () => downloadText(missingFileName(), missingText(shown, { query }))

  const emptyMessage = !loaded
    ? 'Caricamento…'
    : rows.length === 0
      ? 'La lista desideri è vuota.'
      : 'Nessun albo corrisponde alla ricerca.'

  return createPortal(
    <div className="modal-backdrop" role="presentation">
      <div className="modal missing" role="dialog" aria-modal="true" aria-label="Fumetti mancanti">
        <h2>Fumetti mancanti</h2>

        <input
          type="search"
          className="missing-search"
          placeholder="Cerca per serie, numero o titolo…"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />

        <div className="loans-grid">
          <table className="loans-table">
            <thead>
              <tr>
                {COLUMNS.map((col) => (
                  <th
                    key={col.id}
                    className={col.align === 'right' ? 'num' : ''}
                    aria-sort={
                      sort.key === col.id ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'
                    }
                  >
                    <button type="button" className="th-sort" onClick={() => toggleSort(col.id)}>
                      {col.label}
                      {sort.key === col.id && (sort.dir === 'asc' ? ' ▲' : ' ▼')}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 && (
                <tr>
                  <td colSpan={3} className="muted">{error || emptyMessage}</td>
                </tr>
              )}
              {shown.map((row) => (
                <tr key={row.copy.id}>
                  {COLUMNS.map((col) => (
                    <td key={col.id} className={col.align === 'right' ? 'num' : ''}>
                      {col.text(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="missing-foot">
          <span className="missing-count">{loaded && !error ? countLabel(rows.length, shown.length) : ''}</span>
          <div className="row">
            <button type="button" disabled={shown.length === 0} onClick={exportText}>
              Esporta in testo
            </button>
            <button type="button" disabled={shown.length === 0} onClick={() => setPrintOpen(true)}>
              Stampa
            </button>
            <button type="button" onClick={onClose}>Chiudi</button>
          </div>
        </div>
        {printOpen && (
          <PrintDialog
            rows={shown}
            selectedRows={[]}
            mainSort={column?.label ?? 'Serie'}
            prefKey="fumettario.print.missing"
            defaults={PRINT_DEFAULTS}
            onClose={() => setPrintOpen(false)}
          />
        )}
      </div>
    </div>,
    document.body,
  )
}