import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'
import { useLists } from '../hooks'
import { getFilterState, setFilterState } from '../lib/filterStore'
import {
  LIST_FIELDS,
  NO_VALUE_OPS,
  OPERATOR_LABELS,
  OPERATORS_BY_TYPE,
  appendTo,
  buildFields,
  defaultOp,
  describeFilter,
  fieldType,
  findNode,
  flattenRows,
  hasActive,
  insertAfter,
  newCondition,
  newGroup,
  normalizeFilter,
  removeNode,
  updateNode,
} from '../lib/filters'

function SavedNamePopup({ title, initial, canUpdate, onOk, onCancel }) {
  const [name, setName] = useState(initial)
  const [update, setUpdate] = useState(false)

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  return createPortal(
    <div className="modal-backdrop top" role="presentation">
      <form
        className="modal small"
        role="dialog"
        aria-modal="true"
        onSubmit={(e) => {
          e.preventDefault()
          onOk(name, update)
        }}
      >
        <h2>{title}</h2>
        <div className="stack">
          <span className="cf-label">Nome del filtro</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        {canUpdate && (
          <label className="flt-check">
            <input type="checkbox" checked={update} onChange={(e) => setUpdate(e.target.checked)} />
            Aggiorna anche le condizioni con quelle attuali
          </label>
        )}
        <div className="modal-foot">
          <span />
          <div className="row">
            <button type="submit" disabled={!name.trim()}>OK</button>
            <button type="button" onClick={onCancel}>Annulla</button>
          </div>
        </div>
      </form>
    </div>,
    document.body,
  )
}

export function FilterDialog({ onClose }) {
  const [filter, setFilter] = useState(() => normalizeFilter(getFilterState().filter))
  const [selectedId, setSelectedId] = useState(null)
  const [saved, setSaved] = useState([])
  const [loadedId, setLoadedId] = useState(null)
  const [roles, setRoles] = useState([])
  const [popup, setPopup] = useState(null) // 'new' | 'edit'
  const [error, setError] = useState('')
  const { lists } = useLists()

  useEffect(() => {
    let cancelled = false
    api
      .filters()
      .then((d) => {
        if (!cancelled) setSaved(d)
      })
      .catch((e) => {
        if (!cancelled) setError(e.message)
      })
    api
      .filterFields()
      .then((d) => {
        if (!cancelled) setRoles(d.roles)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !popup) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [popup, onClose])

  const fields = buildFields(roles)
  const rows = flattenRows(filter.root)
  const selectedNode = selectedId ? findNode(filter.root, selectedId) : null
  const loaded = saved.find((s) => s.id === loadedId) ?? null

  // ---------- Costruzione della query ----------
  const edit = (fn) => setFilter((f) => ({ ...f, root: fn(f.root) }))
  const update = (id, patch) => edit((root) => updateNode(root, id, patch))

  const addNode = (node) => {
    edit((root) => {
      if (!selectedNode || selectedNode.id === root.id) return appendTo(root, root.id, node)
      if (selectedNode.type === 'group') return appendTo(root, selectedNode.id, node)
      return insertAfter(root, selectedNode.id, node)
    })
    setSelectedId(node.id)
  }

  const removeSelected = () => {
    if (!selectedNode) return
    edit((root) => removeNode(root, selectedNode.id))
    setSelectedId(null)
  }

  const toggleNot = () => {
    if (selectedNode) update(selectedNode.id, { not: !selectedNode.not })
  }

  const changeField = (node, field) => {
    const type = fieldType(field)
    const patch = { field }
    if (!OPERATORS_BY_TYPE[type].includes(node.op)) patch.op = defaultOp(type)
    if (type === 'bool' && !['Sì', 'No'].includes(node.value)) patch.value = 'Sì'
    update(node.id, patch)
  }

  const valueCell = (node) => {
    const type = fieldType(node.field)
    if (NO_VALUE_OPS.includes(node.op)) return <span className="muted">—</span>
    if (type === 'bool') {
      return (
        <select value={node.value || 'Sì'} onChange={(e) => update(node.id, { value: e.target.value })}>
          <option value="Sì">Sì</option>
          <option value="No">No</option>
        </select>
      )
    }
    const kind = LIST_FIELDS[node.field]
    const suggestions =
      node.field === 'status' ? ['Posseduto', 'Lista desideri'] : kind ? (lists[kind] ?? []) : []
    const listId = suggestions.length ? `flt-${node.id}` : undefined
    return (
      <>
        <input
          list={listId}
          value={node.value}
          placeholder={type === 'date' ? 'gg/mm/aaaa' : ''}
          onChange={(e) => update(node.id, { value: e.target.value })}
        />
        {listId && (
          <datalist id={listId}>
            {suggestions.map((s) => <option key={s} value={s} />)}
          </datalist>
        )}
      </>
    )
  }

  // ---------- Filtri salvati ----------
  const refreshSaved = () => api.filters().then(setSaved)
  const guard = async (fn) => {
    setError('')
    try {
      await fn()
    } catch (err) {
      setError(err.message)
    }
  }

  const loadSaved = (item) => {
    setLoadedId(item.id)
    setFilter(normalizeFilter(item.definition))
    setSelectedId(null)
  }

  const createSaved = (name) =>
    guard(async () => {
      const row = await api.createFilter(name, filter)
      await refreshSaved()
      setLoadedId(row.id)
      setPopup(null)
    })

  const duplicateSaved = () =>
    guard(async () => {
      const row = await api.createFilter(`${loaded.name} (copia)`, loaded.definition)
      await refreshSaved()
      setLoadedId(row.id)
    })

  const editSaved = (name, withConditions) =>
    guard(async () => {
      await api.updateFilter(loaded.id, withConditions ? { name, definition: filter } : { name })
      await refreshSaved()
      setPopup(null)
    })

  const deleteSaved = () =>
    guard(async () => {
      if (!confirm(`Eliminare il filtro «${loaded.name}»?`)) return
      await api.deleteFilter(loaded.id)
      await refreshSaved()
      setLoadedId(null)
    })

  const apply = () => {
    if (hasActive(filter.root)) setFilterState({ filter, enabled: true })
    else setFilterState({ filter: null, enabled: false })
    onClose()
  }

  return createPortal(
    <div className="modal-backdrop" role="presentation">
      <div className="modal flt" role="dialog" aria-modal="true" aria-label="Filtro">
        <div className="flt-head">
          <h2>Filtro</h2>
          <button type="button" title="Chiudi" onClick={onClose}>✕</button>
        </div>

        <div className="flt-body">
          <div className="flt-left">
            <div className="flt-toolbar">
              <button type="button" title="Aggiungi condizione" onClick={() => addNode(newCondition())}>
                A= ＋
              </button>
              <button
                type="button"
                title="Rimuovi la condizione selezionata"
                disabled={!selectedNode}
                onClick={removeSelected}
              >
                A= ✕
              </button>
              <button
                type="button"
                title="Inverti (NOT) la condizione selezionata"
                disabled={!selectedNode}
                className={selectedNode?.not ? 'on' : ''}
                onClick={toggleNot}
              >
                A= NOT
              </button>
              <button
                type="button"
                title="Aggiungi un gruppo di condizioni (annidato)"
                onClick={() => addNode(newGroup('AND', [newCondition()]))}
              >
                ( ) ＋
              </button>
              <label className="flt-check">
                <input
                  type="checkbox"
                  checked={filter.case_sensitive}
                  onChange={(e) => setFilter((f) => ({ ...f, case_sensitive: e.target.checked }))}
                />
                Maiuscole/minuscole
              </label>
            </div>

            <div className="flt-grid">
              <table className="flt-table">
                <thead>
                  <tr>
                    <th style={{ width: '38%' }}>Campo</th>
                    <th style={{ width: '24%' }}>Confronto</th>
                    <th>Valore</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={3} className="muted">
                        Nessuna condizione: usa «A= ＋» per aggiungerne una.
                      </td>
                    </tr>
                  )}
                  {rows.map((row) => {
                    const { node, depth } = row
                    const indent = { paddingLeft: `${0.5 + depth * 1.3}rem` }

                    if (row.kind === 'op') {
                      return (
                        <tr key={row.key}>
                          <td
                            colSpan={3}
                            className="op-row"
                            style={indent}
                            title="Clic per passare da AND a OR"
                            onClick={() => update(node.id, { op: node.op === 'AND' ? 'OR' : 'AND' })}
                          >
                            {node.op}
                          </td>
                        </tr>
                      )
                    }

                    if (row.kind === 'group') {
                      return (
                        <tr
                          key={row.key}
                          className={'group-row' + (selectedId === node.id ? ' sel' : '')}
                          onClick={() => setSelectedId(node.id)}
                        >
                          <td colSpan={3} style={indent}>
                            {node.not && <span className="not-badge">NOT</span>}
                            Gruppo (
                            <select
                              className="inline"
                              value={node.op}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => update(node.id, { op: e.target.value })}
                            >
                              <option value="AND">AND</option>
                              <option value="OR">OR</option>
                            </select>
                            )
                          </td>
                        </tr>
                      )
                    }

                    const type = fieldType(node.field)
                    return (
                      <tr
                        key={row.key}
                        className={selectedId === node.id ? 'sel' : ''}
                        onClick={() => setSelectedId(node.id)}
                      >
                        <td style={indent}>
                          {node.not && <span className="not-badge">NOT</span>}
                          <select
                            className={node.not ? 'with-badge' : ''}
                            value={node.field}
                            onChange={(e) => changeField(node, e.target.value)}
                          >
                            {fields.map((f) => (
                              <option key={f.id} value={f.id}>{f.label}</option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <select value={node.op} onChange={(e) => update(node.id, { op: e.target.value })}>
                            {OPERATORS_BY_TYPE[type].map((op) => (
                              <option key={op} value={op}>{OPERATOR_LABELS[op]}</option>
                            ))}
                          </select>
                        </td>
                        <td>{valueCell(node)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            <pre className="flt-preview">{describeFilter(filter, fields)}</pre>
          </div>

          <aside className="flt-side">
            <div className="buttons">
              <button type="button" onClick={apply}>OK</button>
              <button type="button" onClick={onClose}>Annulla</button>
            </div>

            <h3>Filtri salvati:</h3>
            <div className="flt-saved-tools">
              <button type="button" title="Crea un nuovo filtro salvato" onClick={() => setPopup('new')}>＋</button>
              <button type="button" title="Duplica il filtro selezionato" disabled={!loaded} onClick={duplicateSaved}>⧉</button>
              <button type="button" title="Modifica il filtro selezionato" disabled={!loaded} onClick={() => setPopup('edit')}>✎</button>
              <button type="button" title="Elimina il filtro selezionato" disabled={!loaded} onClick={deleteSaved}>🗑</button>
            </div>
            <ul className="flt-saved">
              {saved.length === 0 && <li className="muted">Nessun filtro salvato</li>}
              {saved.map((item) => (
                <li
                  key={item.id}
                  className={item.id === loadedId ? 'active' : ''}
                  onClick={() => loadSaved(item)}
                >
                  {item.name}
                </li>
              ))}
            </ul>
            {error && <p className="error">{error}</p>}
          </aside>
        </div>
      </div>

      {popup === 'new' && (
        <SavedNamePopup
          title="Nuovo filtro salvato"
          initial=""
          canUpdate={false}
          onOk={(name) => createSaved(name)}
          onCancel={() => setPopup(null)}
        />
      )}
      {popup === 'edit' && loaded && (
        <SavedNamePopup
          title="Modifica filtro salvato"
          initial={loaded.name}
          canUpdate
          onOk={(name, withConditions) => editSaved(name, withConditions)}
          onCancel={() => setPopup(null)}
        />
      )}
    </div>,
    document.body,
  )
}