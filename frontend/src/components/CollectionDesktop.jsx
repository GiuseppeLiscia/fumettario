import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api } from '../api'
import { useIssueResource } from '../hooks'
import { onCommand, setCommandState } from '../lib/commands'
import { setFilterState, useFilterState } from '../lib/filterStore'
import { folderLabel } from '../lib/folders'
import { fmtPub, shrinkImage } from '../lib/format'
import { DEFAULT_COLUMNS, LIST_COLUMNS, sortRows } from '../lib/listColumns'
import { setViewState, useViewState } from '../lib/viewStore'
import { ColumnPicker } from './ColumnPicker'
import { ContextMenu } from './ContextMenu'
import { Detail } from './Detail'
import { EditDialog } from './EditDialog'
import { LendDialog } from './LendDialog'
import { attachLoans, loanLabel } from '../lib/loans'
import { ReturnDialog } from './ReturnDialog'
import { doubleClickPlan } from '../lib/doubleClick'
import { getSettings } from '../lib/settings'
import { DetailsDialog } from './DetailsDialog'
import { Lightbox } from './Lightbox'
import { PrintDialog } from './print/PrintDialog'

export function CollectionDesktop() {
  const { folderBy, listMode, listColumns, layout, showFolders, showDetails } = useViewState()
  const [folders, setFolders] = useState({ by: null, items: [], total: 0 })
  const [folderFilterState, setFolderFilterState] = useState({ by: 'series', text: '' })
  const [folderSel, setFolderSel] = useState({ by: 'series', key: null })
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const [rows, setRows] = useState([])
  const [rowsVersion, setRowsVersion] = useState(0)
  const [selectedIds, setSelectedIds] = useState([])
  const [activeId, setActiveId] = useState(null)
  const [editingId, setEditingId] = useState(null)
  const [duplicatedId, setDuplicatedId] = useState(null)
  const [detailsId, setDetailsId] = useState(null)
  const [viewer, setViewer] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [menu, setMenu] = useState(null)
  const [sort, setSort] = useState({ key: null, dir: 'asc' })
  const [colMenu, setColMenu] = useState(null)
  const [lending, setLending] = useState(null)
  const [returning, setReturning] = useState(null)
  const fileRef = useRef(null)
  const uploadTarget = useRef(null)

  const filterState = useFilterState()
  const filterJson =
    filterState.enabled && filterState.filter ? JSON.stringify(filterState.filter) : ''

  // ---------- Colonna di sinistra: cartelle ----------
  const selectedFolder = showFolders && folderSel.by === folderBy ? folderSel.key : null
  const folderFilter = folderFilterState.by === folderBy ? folderFilterState.text : ''
  const folderItems = folders.by === folderBy ? folders.items : []
  const folderTotal = folders.by === folderBy ? folders.total : 0
  const visibleFolders = folderItems.filter((f) =>
    f.name.toLowerCase().includes(folderFilter.trim().toLowerCase()),
  )

  const loadFolders = useCallback(() => {
    const request =
      folderBy === 'series'
        ? api.seriesOverview().then((list) => ({
            items: list.map((r) => ({ key: r.series.id, name: r.series.title, count: r.copies })),
            total: list.reduce((n, r) => n + r.copies, 0),
          }))
        : api.folders(folderBy).then((d) => ({ items: d.folders, total: d.total }))
    return request
      .then((result) => setFolders({ by: folderBy, ...result }))
      .catch((e) => setError(e.message))
  }, [folderBy])

  const loadRows = useCallback(() => {
    const base = { status: status || null, q: search || null }
    const filter = filterJson ? JSON.parse(filterJson) : null
    let request
    if (folderBy === 'series') {
      request = filter
        ? api.copiesQuery({ ...base, series_id: selectedFolder, filter })
        : api.copies(status, search, selectedFolder)
    } else {
      request = api.copiesQuery({
        ...base,
        folder_by: folderBy,
        folder_value: selectedFolder,
        filter,
      })
    }
    const openLoans = api.loans('?open_only=true').catch(() => [])
    return Promise.all([request, openLoans])
      .then(([copies, loans]) => {
        const data = attachLoans(copies, loans)
        setRows(data)
        setRowsVersion((v) => v + 1)
        setSelectedIds((prev) => {
          const present = prev.filter((id) => data.some((r) => r.copy.id === id))
          if (present.length) return present
          return data[0] ? [data[0].copy.id] : []
        })
        setError('')
      })
      .catch((e) => setError(e.message))
  }, [status, search, folderBy, selectedFolder, filterJson])

  const reload = () => {
    if (showFolders) loadFolders()
    loadRows()
  }

  useEffect(() => {
    if (showFolders) loadFolders()
  }, [loadFolders, showFolders])
  useEffect(() => {
    const t = setTimeout(loadRows, 250)
    return () => clearTimeout(t)
  }, [loadRows])

  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(''), 6000)
    return () => clearTimeout(t)
  }, [notice])

  // Chiude il menu con un clic altrove, Esc, scorrimento o ridimensionamento
  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    const onKey = (e) => { if (e.key === 'Escape') close() }
    window.addEventListener('click', close)
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [menu])

  // ---------- Selezione ----------
  const selectedSet = new Set(selectedIds)
  const count = selectedIds.length
  const selectedRows = rows.filter((r) => selectedSet.has(r.copy.id))
  const current = count === 1 ? selectedRows[0] : undefined // modifica e duplica solo con un albo
    // cambiando albo, il pannello Dettagli torna all'inizio (prima che la pagina venga ridisegnata)
  const detailRef = useRef(null)
  const currentCopyId = current?.copy.id
  useLayoutEffect(() => {
    if (detailRef.current) detailRef.current.scrollTop = 0
  }, [currentCopyId])
  const editingRow = editingId !== null ? rows.find((r) => r.copy.id === editingId) : undefined
  const editing = Boolean(editingRow)
  const detailsRow = detailsId !== null ? rows.find((r) => r.copy.id === detailsId) : undefined
  const canLend = Boolean(current) && current.copy.status === 'owned' && !current.loan
  const canReturn = Boolean(current?.loan)
  const menuRow = menu ? rows.find((r) => r.copy.id === menu.copyId) : null
  
  // ---------- Vista lista ----------
  const columns = LIST_COLUMNS.filter((c) => listColumns.includes(c.id))
  const sortCol = listMode === 'list' ? columns.find((c) => c.id === sort.key) : undefined
  const displayRows = sortCol ? sortRows(rows, sortCol, sort.dir) : rows

  const toggleSort = (id) =>
    setSort((s) => {
      if (s.key !== id) return { key: id, dir: 'asc' }
      return s.dir === 'asc' ? { key: id, dir: 'desc' } : { key: null, dir: 'asc' }
    })

  const toggleColumn = (id) => {
    const next = listColumns.includes(id)
      ? listColumns.filter((c) => c !== id)
      : [...listColumns, id]
    if (next.length) {
      setViewState({ listColumns: LIST_COLUMNS.filter((c) => next.includes(c.id)).map((c) => c.id) })
    }
  }
  const currentIssueId = showDetails ? current?.issue.id : undefined
  const credits = useIssueResource(currentIssueId, 'credits', rowsVersion)
  const stories = useIssueResource(currentIssueId, 'stories', rowsVersion)

  const selectAll = () => {
    setSelectedIds(rows.map((r) => r.copy.id))
    setActiveId(rows[0]?.copy.id ?? null)
    setEditingId(null)
  }

  const onCardClick = (e, row, index) => {
    const id = row.copy.id
    setEditingId(null)
    if (e.shiftKey && activeId !== null) {
      const from = displayRows.findIndex((r) => r.copy.id === activeId)
      if (from >= 0) {
        const [a, b] = [from, index].sort((x, y) => x - y)
        setSelectedIds(displayRows.slice(a, b + 1).map((r) => r.copy.id))
        return
      }
    }
    if (e.ctrlKey || e.metaKey) {
      setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
      setActiveId(id)
      return
    }
    setSelectedIds([id])
    setActiveId(id)
  }

  // ---------- Operazioni ----------
  const run = async (fn) => {
    try {
      await fn()
      reload()
    } catch (e) {
      setError(e.message)
    }
  }

  // Il modulo di modifica sta nel pannello Dettagli: se è nascosto lo mostra
  const startEdit = (id) => setEditingId(id)
  const closeEdit = () => {
    setEditingId(null)
    setDuplicatedId(null)
  }

  // Doppio clic: l'azione si sceglie in Impostazioni → Generale
  const onCardDoubleClick = (e, row) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return
    const plan = doubleClickPlan(getSettings().doubleClick, row)
    if (plan.type === 'edit') startEdit(row.copy.id)
    else if (plan.type === 'details') setDetailsId(row.copy.id)
    else if (plan.type === 'cover') setViewer(plan.images)
    else setNotice(plan.message)
  }

  const removeRows = (list) => {
    if (!list.length) return
    const label = list.length === 1 ? 'questa copia' : `${list.length} copie selezionate`
    const lent = list.filter((r) => r.loan).length
    const warning = lent
      ? `\n\n${lent === 1 ? 'Questo albo è in prestito' : `${lent} albi sono in prestito`}: verrà eliminato anche il prestito.`
      : ''
    if (!confirm(`Eliminare ${label}?${warning}`)) return
    run(async () => {
      for (const row of list) await api.deleteCopy(row.copy.id)
    })
  }

  const duplicateRow = (row) =>
    run(async () => {
      const created = await api.duplicateCopy(row.copy.id)
      setSelectedIds([created.copy.id])
      setActiveId(created.copy.id)
      startEdit(created.copy.id)
      setDuplicatedId(created.copy.id)
    })

  const openMenu = (e, row) => {
    e.preventDefault()
    e.stopPropagation()
    const id = row.copy.id
    if (!selectedSet.has(id)) {
      setSelectedIds([id])
      setActiveId(id)
      setEditingId(null)
    }
    setMenu({ x: e.clientX, y: e.clientY, copyId: id })
  }

  const onFilePicked = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    const issueId = uploadTarget.current
    if (!file || !issueId) return
    try {
      await api.uploadCover(issueId, await shrinkImage(file), 'front')
      reload()
    } catch (err) {
      setError(err.message || 'Impossibile caricare questa immagine.')
    }
  }

  // Comunica al menu in alto quanti albi sono selezionati e quali comandi sono disponibili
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

  // Comandi del menu
  useEffect(() => {
    return onCommand((name) => {
      if (name === 'refresh') reload()
      else if (name === 'selectAll') selectAll()
      else if (name === 'remove') removeRows(selectedRows)
      else if (name === 'edit' && current) startEdit(current.copy.id)
      else if (name === 'duplicate' && current) duplicateRow(current)
      else if (name === 'lend' && canLend) setLending(current)
      else if (name === 'return' && canReturn) setReturning(current)
    })
  })

  // Scorciatoie: Ctrl+Invio modifica (un solo albo), Ctrl+A seleziona tutti
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
              if (e.key === 'Enter' && current && !editing && !document.querySelector('.modal-backdrop')) {
        e.preventDefault()
        startEdit(current.copy.id)
        return
      }
      if (e.key.toLowerCase() === 'a' && !e.shiftKey) {
        const el = document.activeElement
        const typing =
          el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable)
        if (typing || editing || document.querySelector('.modal-backdrop')) return
        e.preventDefault()
        selectAll()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const actions = menuRow && {
    edit: () => {
      setSelectedIds([menuRow.copy.id])
      startEdit(menuRow.copy.id)
    },
    duplicate: () => duplicateRow(menuRow),
    refresh: () =>
      run(async () => {
        const before = menuRow.issue
        const after = await api.refreshIssue(before.id)
        const filled = []
        if (!before.title && after.title) filled.push('titolo')
        if (!before.authors && after.authors) filled.push('autori')
        if (!before.cover_url && after.cover_url) filled.push('copertina')
        setNotice(
          filled.length
            ? `Completati: ${filled.join(', ')}.`
            : 'Nessun campo vuoto da completare.',
        )
      }),
    remove: () =>
      removeRows(count > 1 && selectedSet.has(menuRow.copy.id) ? selectedRows : [menuRow]),
    searchCover: () => {
      const q = `${menuRow.series.title} ${menuRow.issue.number} copertina`
      window.open(
        'https://www.google.com/search?tbm=isch&q=' + encodeURIComponent(q),
        '_blank',
        'noopener',
      )
    },
    uploadCover: () => {
      uploadTarget.current = menuRow.issue.id
      fileRef.current?.click()
    },
    setStatus: (s) => run(() => api.updateCopy(menuRow.copy.id, { status: s })),
  }

  const [printOpen, setPrintOpen] = useState(false)
  useEffect(() => {
    const open = () => setPrintOpen(true)
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault() // al posto della stampa del browser
        if (!document.querySelector('.modal-backdrop')) setPrintOpen(true)
      }
    }
    window.addEventListener('fumettario:print', open)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('fumettario:print', open)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  return (
    <div
      className="desktop"
      data-layout={layout}
      data-folders={showFolders ? 'show' : 'hide'}
      data-details={showDetails ? 'show' : 'hide'}
      onContextMenu={() => menu && setMenu(null)}
    >
      {showFolders && (
        <aside className="series-pane">
          <div className="folder-title">{folderLabel(folderBy)}</div>
          <input
            type="search"
            placeholder={`Cerca ${folderLabel(folderBy).toLowerCase()}…`}
            value={folderFilter}
            onChange={(e) => setFolderFilterState({ by: folderBy, text: e.target.value })}
          />
          <ul>
            <li
              className={selectedFolder === null ? 'selected' : ''}
              onClick={() => setFolderSel({ by: folderBy, key: null })}
            >
              <span>{folderBy === 'series' ? 'Tutte le serie' : 'Tutti gli albi'}</span>
              <span>{folderTotal}</span>
            </li>
            {visibleFolders.map((item) => (
              <li
                key={String(item.key)}
                className={selectedFolder === item.key ? 'selected' : ''}
                onClick={() => setFolderSel({ by: folderBy, key: item.key })}
              >
                <span>{item.name}</span>
                <span>{item.count}</span>
              </li>
            ))}
          </ul>
        </aside>
      )}

      <section className="issues-pane">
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
          {count > 1 && <span className="sel-count">{count} selezionati</span>}
          {listMode === 'list' && (
            <button
              type="button"
              onClick={(e) => {
                const box = e.currentTarget.getBoundingClientRect()
                setColMenu({ x: box.left, y: box.bottom + 4 })
              }}
            >
              Colonne…
            </button>
          )}
          {filterJson && (
            <button
              type="button"
              className="filter-badge"
              title="Disattiva il filtro"
              onClick={() => setFilterState({ enabled: false })}
            >
              🔎 Filtro attivo ✕
            </button>
          )}
        </div>
        {error && <p className="error">{error}</p>}
        {notice && <p className="hint">{notice}</p>}
        {rows.length === 0 && <p className="empty">Nessun albo.</p>}

        {listMode === 'cards' && (
          <div className="issues-grid">
            {displayRows.map((row, index) => {
              const { copy, issue, series, loan } = row
              return (
                <button
                  type="button"
                  key={copy.id}
                  className={
                    'issue-card' +
                    (selectedSet.has(copy.id) ? ' selected' : '') +
                    (loan ? ' lent' : '')
                  }
                  title={loan ? loanLabel(loan) : undefined}
                  onClick={(e) => onCardClick(e, row, index)}
                  onDoubleClick={(e) => onCardDoubleClick(e, row)}
                  onContextMenu={(e) => openMenu(e, row)}
                >
                  {issue.cover_url ? (
                    <img src={issue.cover_url} alt="" loading="lazy" />
                  ) : (
                    <div className="nocover" />
                  )}
                  <span className="meta">
                    <small>{series.title}</small>
                    <strong>#{issue.number}</strong>
                    <small>{fmtPub(issue)}</small>
                    {loan && <span className="loan-badge">📤 In prestito</span>}
                  </span>
                  <span
                    className={'flag ' + (copy.status === 'owned' ? 'ok' : 'wish')}
                    title={copy.status === 'owned' ? 'Posseduto' : 'Lista desideri'}
                  >
                    {copy.status === 'owned' ? '✓' : '☆'}
                  </span>
                </button>
              )
            })}
          </div>
        )}

        {listMode === 'covers' && (
          <div className="covers-grid">
            {displayRows.map((row, index) => {
              const { copy, issue, series } = row
              const label = `${series.title} #${issue.number}`
              return (
                <button
                  type="button"
                  key={copy.id}
                  className={'cover-tile' + (selectedSet.has(copy.id) ? ' selected' : '')}
                  title={issue.title ? `${label} — ${issue.title}` : label}
                  onClick={(e) => onCardClick(e, row, index)}
                  onDoubleClick={(e) => onCardDoubleClick(e, row)}
                  onContextMenu={(e) => openMenu(e, row)}
                >
                  {issue.cover_url ? (
                    <img src={issue.cover_url} alt={label} loading="lazy" />
                  ) : (
                    <span className="nocover-text">
                      {series.title}
                      <br />#{issue.number}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        )}

        {listMode === 'list' && (
          <div className="issues-table-wrap">
            <table className="issues-table">
              <thead>
                <tr
                  onContextMenu={(e) => {
                    e.preventDefault()
                    setColMenu({ x: e.clientX, y: e.clientY })
                  }}
                >
                  {columns.map((col) => (
                    <th
                      key={col.id}
                      className={col.align === 'right' ? 'num' : ''}
                      title="Clic per ordinare · tasto destro per scegliere le colonne"
                      onClick={() => toggleSort(col.id)}
                    >
                      {col.label}
                      {sort.key === col.id && (
                        <span className="sort-mark">{sort.dir === 'asc' ? ' ▲' : ' ▼'}</span>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {displayRows.map((row, index) => (
                  <tr
                    key={row.copy.id}
                    className={selectedSet.has(row.copy.id) ? 'selected' : ''}
                    onClick={(e) => onCardClick(e, row, index)}
                    onDoubleClick={(e) => onCardDoubleClick(e, row)}
                    onContextMenu={(e) => openMenu(e, row)}
                  >
                    {columns.map((col) => (
                      <td key={col.id} className={col.align === 'right' ? 'num' : ''}>
                        {col.text(row)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {showDetails && ( 
        <section className="detail-pane" ref={detailRef}>
          {count === 0 && <p>Seleziona un albo.</p>}

          {count > 1 && (
            <div className="multi-summary">
              <h2>{count} albi selezionati</h2>
              <ul>
                {selectedRows.slice(0, 12).map(({ copy, issue, series }) => (
                  <li key={copy.id}>
                    {series.title} #{issue.number}
                    {issue.title ? ` — ${issue.title}` : ''}
                  </li>
                ))}
              </ul>
              {count > 12 && <p>… e altri {count - 12}</p>}
              <p className="hint">
                Con più albi selezionati sono disponibili solo l'eliminazione e la deselezione.
                Per modificare o duplicare un albo, selezionane uno solo.
              </p>
              <div className="row">
                <button type="button" onClick={() => removeRows(selectedRows)}>
                  Elimina selezionati
                </button>
                <button type="button" onClick={() => setSelectedIds([])}>Deseleziona</button>
              </div>
            </div>
          )}

        {current && (
          <>
            {current.loan && (
              <div className="loan-banner">
                <strong>📤 {loanLabel(current.loan)}</strong>
                {current.loan.notes && <div className="loan-notes">{current.loan.notes}</div>}
              </div>
            )}
            <Detail
              row={current}
              credits={credits}
              stories={stories}
              onEdit={() => setEditingId(current.copy.id)}
              onMarkOwned={() => run(() => api.updateCopy(current.copy.id, { status: 'owned' }))}
              onDelete={() => removeRows([current])}
              onCoverFile={(file) =>
                run(async () =>
                  api.uploadCover(current.issue.id, await shrinkImage(file), 'front'),
                )
              }
            />
          </>
        )}
        </section>
      )}
      {colMenu && (
        <ColumnPicker
          x={colMenu.x}
          y={colMenu.y}
          visible={listColumns}
          onToggle={toggleColumn}
          onReset={() => setViewState({ listColumns: DEFAULT_COLUMNS })}
          onClose={() => setColMenu(null)}
        />
      )}
      {lending && (
        <LendDialog
          row={lending}
          onClose={() => setLending(null)}
          onLent={(loan) => {
            setNotice(`Prestato a ${loan.borrower}: ${lending.series.title} #${lending.issue.number}.`)
            reload()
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
            reload()
          }}
        />
      )}
      {editingRow && (
        <EditDialog
          row={editingRow}
          duplicated={editingRow.copy.id === duplicatedId}
          onClose={closeEdit}
          onSaved={() => {
            closeEdit()
            reload()
          }}
        />
      )}
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={onFilePicked} />
      {menu && menuRow && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          row={menuRow}
          actions={actions}
          count={selectedSet.has(menuRow.copy.id) ? count : 1}
        />
      )}
            {detailsRow && (
        <DetailsDialog
          row={detailsRow}
          version={rowsVersion}
          onClose={() => setDetailsId(null)}
          onEdit={() => startEdit(detailsRow.copy.id)}
          onMarkOwned={() => run(() => api.updateCopy(detailsRow.copy.id, { status: 'owned' }))}
          onDelete={() => removeRows([detailsRow])}
          onCoverFile={(file) =>
            run(async () => api.uploadCover(detailsRow.issue.id, await shrinkImage(file), 'front'))
          }
        />
      )}
      {viewer && <Lightbox images={viewer} onClose={() => setViewer(null)} />}
      {printOpen && (
        <PrintDialog
          rows={displayRows}
          selectedRows={displayRows.filter((r) => selectedSet.has(r.copy.id))}
          mainSort={sortCol ? sortCol.label : 'Serie; Uscita n.'}
          onClose={() => setPrintOpen(false)}
        />
      )}
    </div>
  )
}