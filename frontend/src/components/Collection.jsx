import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { useIssueResource } from '../hooks'
import { onCommand, setCommandState } from '../lib/commands'
import { setFilterState, useFilterState } from '../lib/filterStore'
import { fmtPub, shrinkImage } from '../lib/format'
import { attachLoans, loanLabel } from '../lib/loans'
import { useViewState } from '../lib/viewStore'
import { Detail } from './Detail'
import { EditForm } from './EditForm'
import { LendDialog } from './LendDialog'
import { ReturnDialog } from './ReturnDialog'
import { PrintDialog } from './print/PrintDialog'

const LONG_PRESS_MS = 500 // durata del tocco prolungato
const MOVE_TOLERANCE = 10 // oltre questi pixel il tocco è uno scorrimento, non una selezione

export function Collection() {
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const [rows, setRows] = useState([])
  const [rowsVersion, setRowsVersion] = useState(0)
  const [seriesList, setSeriesList] = useState([])
  const [seriesId, setSeriesId] = useState(null)
  const [selectedIds, setSelectedIds] = useState([])
  const [detailId, setDetailId] = useState(null)
  const [editing, setEditing] = useState(null)
  const [lending, setLending] = useState(null)
  const [returning, setReturning] = useState(null)
  const [printOpen, setPrintOpen] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const press = useRef({ timer: null, x: 0, y: 0, fired: false })
  const scrollBack = useRef(0) // posizione della lista prima di aprire il dettaglio
  const filterState = useFilterState() // filtro impostato da ☰ → Cerca
  const filterJson = filterState.enabled && filterState.filter ? JSON.stringify(filterState.filter) : ''
  const { listMode } = useViewState() // ☰ → Visualizza → Vista lista: schede oppure solo copertine

  const load = useCallback(
    () =>
      Promise.all([
        filterJson
          ? api.copiesQuery({
              status: status || null,
              q: search || null,
              series_id: seriesId,
              filter: JSON.parse(filterJson),
            })
          : api.copies(status, search, seriesId),
        api.loans('?open_only=true').catch(() => []),
      ])
        .then(([copies, loans]) => {
          const data = attachLoans(copies, loans) // aggiunge a ogni albo l'eventuale prestito aperto
          setRows(data)
          setRowsVersion((v) => v + 1)
          // dopo un aggiornamento restano solo gli albi ancora presenti
          setSelectedIds((prev) => prev.filter((id) => data.some((r) => r.copy.id === id)))
          setDetailId((prev) => (prev !== null && !data.some((r) => r.copy.id === prev) ? null : prev))
          // elenco delle serie per il menu a tendina (con il numero di copie)
          api
            .seriesOverview()
            .then((list) => {
              setSeriesList(list.map((r) => ({ key: r.series.id, name: r.series.title, count: r.copies })))
              // se la serie scelta non esiste più (es. ultimo albo eliminato) si torna a «Tutte»
              setSeriesId((prev) => (prev !== null && !list.some((r) => r.series.id === prev) ? null : prev))
            })
            .catch(() => {})
        })
        .catch((e) => setError(e.message)),
    [status, search, seriesId, filterJson],
  )

  useEffect(() => {
    const t = setTimeout(load, 250)
    return () => clearTimeout(t)
  }, [load])

  // ---------- Selezione ----------
  const selectedSet = new Set(selectedIds)
  const count = selectedIds.length
  const selectedRows = rows.filter((r) => selectedSet.has(r.copy.id))
  const current = count === 1 ? selectedRows[0] : undefined // modifica e duplica solo con un albo
  const canLend = Boolean(current) && current.copy.status === 'owned' && !current.loan
  const canReturn = Boolean(current?.loan)

  const toggleSelected = (id) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))

  const selectAll = () => {
    setSelectedIds(rows.map((r) => r.copy.id))
    setEditing(null)
    setDetailId(null)
  }

  // ---------- Dettaglio dell'albo ----------
  const detailRow = detailId !== null ? rows.find((r) => r.copy.id === detailId) : undefined
  const editingRow = editing !== null ? rows.find((r) => r.copy.id === editing) : undefined
  const credits = useIssueResource(detailRow?.issue.id, 'credits', rowsVersion)
  const stories = useIssueResource(detailRow?.issue.id, 'stories', rowsVersion)

  const openDetail = (id) => {
    scrollBack.current = window.scrollY
    setSelectedIds([id]) // così ☰ → Modifica / Duplica / Rimuovi agiscono su questo albo
    setDetailId(id)
  }
  const closeDetail = () => {
    setDetailId(null)
    setSelectedIds([])
  }

  // Aprendo il dettaglio si parte dall'alto; chiudendolo si torna dov'era la lista
  useEffect(() => {
    window.scrollTo(0, detailId !== null ? 0 : scrollBack.current)
  }, [detailId])

  // Tocco prolungato su un albo = seleziona / deseleziona
  const cancelPress = () => {
    clearTimeout(press.current.timer)
    press.current.timer = null
  }
  const startPress = (e, id) => {
    press.current.fired = false
    if (e.pointerType === 'mouse' && e.button !== 0) return
    press.current.x = e.clientX
    press.current.y = e.clientY
    press.current.timer = setTimeout(() => {
      press.current.timer = null
      press.current.fired = true
      toggleSelected(id)
      navigator.vibrate?.(30) // piccola vibrazione, dove il telefono la supporta
    }, LONG_PRESS_MS)
  }
  const movePress = (e) => {
    const p = press.current
    if (p.timer && Math.hypot(e.clientX - p.x, e.clientY - p.y) > MOVE_TOLERANCE) cancelPress()
  }
  // Tocco breve: apre il dettaglio; se c'è già una selezione aggiunge o toglie l'albo
  const onRowClick = (id) => {
    if (press.current.fired) {
      press.current.fired = false // il tocco prolungato ha già agito
      return
    }
    if (count > 0) toggleSelected(id)
    else openDetail(id)
  }

  // ---------- Operazioni ----------
  const run = async (fn) => {
    try {
      await fn()
      await load()
    } catch (e) {
      setError(e.message)
    }
  }

  const removeRows = (list) => {
    if (!list.length) return
    const label = list.length === 1 ? 'questa copia' : `${list.length} copie selezionate`
    if (!confirm(`Eliminare ${label}?`)) return
    run(async () => {
      for (const row of list) await api.deleteCopy(row.copy.id)
    })
  }

  const duplicateRow = (row) =>
    run(async () => {
      const created = await api.duplicateCopy(row.copy.id)
      setSelectedIds([created.copy.id])
      setDetailId(null)
      setEditing(created.copy.id)
    })

  // Il modulo di modifica si apre dentro la lista: lo porta in vista
  useEffect(() => {
    if (editing !== null) {
      document.getElementById(`copy-${editing}`)?.scrollIntoView({ block: 'nearest' })
    }
  }, [editing, rows])

  // ☰ → File → Stampa…: apre la finestra Stampa (la stessa del PC)
  useEffect(() => {
    const open = () => setPrintOpen(true)
    window.addEventListener('fumettario:print', open)
    return () => window.removeEventListener('fumettario:print', open)
  }, [])

  // Il messaggio sui prestiti sparisce da solo
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(''), 6000)
    return () => clearTimeout(t)
  }, [notice])

  // Comunica al menu (cassetto) quanti albi sono selezionati e se si può prestare o restituire
  const rowCount = rows.length
  useEffect(() => {
    setCommandState({ selectedCount: count, rowCount, collectionActive: true, canLend, canReturn })
    return () =>
      setCommandState({
        selectedCount: 0,
        rowCount: 0,
        collectionActive: false,
        canLend: false,
        canReturn: false,
      })
  }, [count, rowCount, canLend, canReturn])

  // Comandi del menu: Modifica, Duplica, Rimuovi, Seleziona Tutti, Presta, Restituisci
  useEffect(() => {
    return onCommand((name) => {
      if (name === 'refresh') load()
      else if (name === 'selectAll') selectAll()
      else if (name === 'remove') removeRows(selectedRows)
      else if (name === 'edit' && current) {
        setDetailId(null)
        setEditing(current.copy.id)
      } else if (name === 'duplicate' && current) duplicateRow(current)
      else if (name === 'lend' && canLend) setLending(current)
      else if (name === 'return' && canReturn) setReturning(current)
    })
  })

  return (
    <>
      {error && <p className="error">{error}</p>}
      {notice && <p className="hint">{notice}</p>}

      <div hidden={Boolean(detailRow)}>
        <div className="row">
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Tutti</option>
            <option value="owned">Posseduti</option>
            <option value="wishlist">Lista desideri</option>
          </select>
          <input
            type="search"
            placeholder="Cerca serie o titolo"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          className="series-select"
          value={seriesId === null ? '' : String(seriesId)}
          onChange={(e) => {
            const item = seriesList.find((x) => String(x.key) === e.target.value)
            setSeriesId(item ? item.key : null)
          }}
        >
          <option value="">Tutte le serie</option>
          {seriesList.map((x) => (
            <option key={x.key} value={String(x.key)} translate="no">
              {`${x.name} (${x.count})`}
            </option>
          ))}
        </select>
        {filterJson && (
          <button
            type="button"
            className="filter-badge m-filter-badge"
            title="Disattiva il filtro"
            onClick={() => setFilterState({ enabled: false })}
          >
            🔎 Filtro attivo ✕
          </button>
        )}
        {count > 0 && (
          <div className="sel-bar">
            <span className="sel-count">{count} selezionati</span>
            <button type="button" onClick={() => setSelectedIds([])}>Deseleziona</button>
          </div>
        )}
        {rows.length === 0 && <p>Nessun albo.</p>}
        {listMode === 'covers' ? (
          editingRow ? (
            <div id={`copy-${editingRow.copy.id}`} className="editing m-editing">
              <EditForm
                row={editingRow}
                onCancel={() => setEditing(null)}
                onSaved={() => { setEditing(null); load() }}
              />
            </div>
          ) : (
            <div className="m-covers">
              {rows.map((row) => {
                const { copy, issue, series, loan } = row
                const label = `${series.title} #${issue.number}`
                return (
                  <button
                    type="button"
                    key={copy.id}
                    className={'cover-tile' + (selectedSet.has(copy.id) ? ' selected' : '')}
                    title={issue.title ? `${label} — ${issue.title}` : label}
                    onPointerDown={(e) => startPress(e, copy.id)}
                    onPointerMove={movePress}
                    onPointerUp={cancelPress}
                    onPointerLeave={cancelPress}
                    onPointerCancel={cancelPress}
                    onClick={() => onRowClick(copy.id)}
                    onContextMenu={(e) => e.preventDefault()}
                  >
                    {issue.cover_url ? (
                      <img src={issue.cover_url} alt={label} loading="lazy" />
                    ) : (
                      <span className="nocover-text">
                        {series.title}
                        <br />#{issue.number}
                      </span>
                    )}
                    {loan && <span className="tile-loan" aria-hidden="true">📤</span>}
                  </button>
                )
              })}
            </div>
          )
        ) : (
          <ul>
            {rows.map((row) => {
              const { copy, issue, series, loan } = row
              if (editing === copy.id) {
                return (
                  <li key={copy.id} id={`copy-${copy.id}`} className="editing">
                    <EditForm
                      row={row}
                      onCancel={() => setEditing(null)}
                      onSaved={() => { setEditing(null); load() }}
                    />
                  </li>
                )
              }
              const pub = fmtPub(issue)
              return (
                <li
                  key={copy.id}
                  className={'issue-row' + (selectedSet.has(copy.id) ? ' sel' : '')}
                  onPointerDown={(e) => startPress(e, copy.id)}
                  onPointerMove={movePress}
                  onPointerUp={cancelPress}
                  onPointerLeave={cancelPress}
                  onPointerCancel={cancelPress}
                  onClick={() => onRowClick(copy.id)}
                  onContextMenu={(e) => e.preventDefault()}
                >
                  {issue.cover_url && (
                    <img className="thumb" src={issue.cover_url} alt="" loading="lazy" />
                  )}
                  <div className="grow">
                    <strong>{series.title} #{issue.number}</strong>
                    {issue.title && <div>{issue.title}</div>}
                    {pub && <small>{pub}</small>}
                    {loan && (
                      <div>
                        <span className="loan-badge">📤 In prestito</span>
                      </div>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {detailRow && (
        <div className="m-detail">
          {detailRow.loan && (
            <div className="loan-banner">
              <strong>📤 {loanLabel(detailRow.loan)}</strong>
              {detailRow.loan.notes && <div className="loan-notes">{detailRow.loan.notes}</div>}
            </div>
          )}
          <Detail
            row={detailRow}
            credits={credits}
            stories={stories}
            onEdit={() => {
              setDetailId(null)
              setEditing(detailRow.copy.id)
            }}
            onMarkOwned={() => run(() => api.updateCopy(detailRow.copy.id, { status: 'owned' }))}
            onDelete={() => removeRows([detailRow])}
            onCoverFile={(file) =>
              run(async () =>
                api.uploadCover(detailRow.issue.id, await shrinkImage(file), 'front'),
              )
            }
          />
          <button type="button" className="m-detail-close" onClick={closeDetail}>
            Chiudi
          </button>
        </div>
      )}

      {printOpen && (
        <PrintDialog
          rows={rows}
          selectedRows={selectedRows}
          mainSort="Serie; Uscita n."
          onClose={() => setPrintOpen(false)}
        />
      )}

      {lending && (
        <LendDialog
          row={lending}
          onClose={() => setLending(null)}
          onLent={(loan) => {
            setNotice(`Prestato a ${loan.borrower}: ${lending.series.title} #${lending.issue.number}.`)
            load()
          }}
        />
      )}
      {returning && (
        <ReturnDialog
          row={returning}
          onClose={() => setReturning(null)}
          onReturned={(closed) => {
            setNotice(
              `Restituito da ${closed.borrower}: ${returning.series.title} #${returning.issue.number}.`,
            )
            load()
          }}
        />
      )}
    </>
  )
}