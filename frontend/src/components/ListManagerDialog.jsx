import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'

const CATEGORIES = [
  ['publisher', 'Casa Editrice'],
  ['character', 'Personaggio'],
  ['creator', 'Riconoscimenti'],
  ['series', 'Serie'],
  ['color', 'Colore'],
  ['format', 'Formato'],
  ['genre', 'Genere'],
  ['language', 'Linguaggio'],
  ['owner', 'Proprietario'],
  ['storage_box', 'Storage Box'],
  ['borrower', 'Prestato a'],
]
const LABELS = Object.fromEntries(CATEGORIES)

function deleteWarning(kind, inUse) {
  const total = inUse.reduce((n, i) => n + i.used, 0)
  if (kind === 'series') {
    return `ATTENZIONE: ${inUse.length === 1 ? 'questa serie contiene' : 'queste serie contengono'} ${total} albi: verranno eliminati anche gli albi, le copie e le copertine.`
  }
  if (kind === 'borrower') {
    return `ATTENZIONE: ${inUse.length === 1 ? 'questa persona ha' : 'queste persone hanno'} ${total} prestiti registrati: verranno eliminati e i fumetti ancora in prestito risulteranno di nuovo disponibili.`
  }
  if (kind === 'character' || kind === 'creator') {
    return `Il nome verrà tolto da tutti gli albi e le storie in cui compare (${total} volte).`
  }
  return `${inUse.length === 1 ? 'Questo elemento è usato' : 'Alcuni elementi sono usati'} in ${total} casi: verrà tolto da tutti i fumetti che lo usano.`
}

function NamePopup({ title, initial, error, busy, onOk, onCancel }) {
  const [value, setValue] = useState(initial)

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
          onOk(value)
        }}
      >
        <h2>{title}</h2>
        <div className="stack">
          <span className="cf-label">Nome visualizzato</span>
          <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
        </div>
        {error && <p className="error">{error}</p>}
        <div className="modal-foot">
          <span />
          <div className="row">
            <button type="submit" disabled={busy || !value.trim()}>OK</button>
            <button type="button" onClick={onCancel}>Annulla</button>
          </div>
        </div>
      </form>
    </div>,
    document.body,
  )
}

function MergePopup({ items, error, busy, onOk, onCancel }) {
  const [target, setTarget] = useState(items[0].name)

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  return createPortal(
    <div className="modal-backdrop top" role="presentation">
      <div className="modal small" role="dialog" aria-modal="true">
        <h2>Unisci elementi</h2>
        <p className="hint">
          Gli elementi scelti diventeranno uno solo, e i fumetti che li usano passeranno al nome
          che mantieni.
        </p>
        <fieldset className="import-opts">
          <legend>Nome da mantenere</legend>
          {items.map((i) => (
            <label key={i.name}>
              <input
                type="radio"
                name="keep"
                checked={target === i.name}
                onChange={() => setTarget(i.name)}
              />
              {i.name} <small>(usato {i.used})</small>
            </label>
          ))}
        </fieldset>
        {error && <p className="error">{error}</p>}
        <div className="modal-foot">
          <span />
          <div className="row">
            <button type="button" disabled={busy} onClick={() => onOk(target)}>Unisci</button>
            <button type="button" onClick={onCancel}>Annulla</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}

export function ListManagerDialog({ onClose }) {
  const [kind, setKind] = useState('publisher')
  const [data, setData] = useState(null)
  const [version, setVersion] = useState(0)
  const [selection, setSelection] = useState({ kind: 'publisher', names: [] })
  const [search, setSearch] = useState('')
  const [editGrid, setEditGrid] = useState(false)
  const [sort, setSort] = useState({ key: 'name', dir: 'asc' })
  const [popup, setPopup] = useState(null) // { mode: 'add' | 'edit', name }
  const [merging, setMerging] = useState(false)
  const [error, setError] = useState('')
  const [popupError, setPopupError] = useState('')
  const [busy, setBusy] = useState(false)
  const changed = useRef(false)
  const anchor = useRef(null)

  useEffect(() => {
    let cancelled = false
    api
      .manageList(kind)
      .then((d) => {
        if (!cancelled) {
          setData(d)
          setError('')
        }
      })
      .catch((e) => {
        if (!cancelled) setError(e.message)
      })
    return () => {
      cancelled = true
    }
  }, [kind])

  const close = () => {
    if (changed.current) window.location.reload()
    else onClose()
  }

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !popup && !merging) {
        if (changed.current) window.location.reload()
        else onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [popup, merging, onClose])

  const ready = data?.kind === kind
  const items = ready ? data.items : []
  const selected = selection.kind === kind ? selection.names : []
  const selectedSet = new Set(selected)
  const query = search.trim().toLowerCase()

  const visible = items
    .filter((i) => !query || i.name.toLowerCase().includes(query))
    .sort((a, b) => {
      const order =
        sort.key === 'used'
          ? a.used - b.used || a.name.localeCompare(b.name, 'it')
          : a.name.localeCompare(b.name, 'it', { sensitivity: 'base' })
      return sort.dir === 'asc' ? order : -order
    })

  const select = (names) => setSelection({ kind, names })

  const reload = () =>
    api.manageList(kind).then((d) => {
      setData(d)
      setVersion((v) => v + 1)
    })

  const mutate = async (fn, onError) => {
    setBusy(true)
    try {
      await fn()
      changed.current = true
      await reload()
      return true
    } catch (err) {
      onError(err.message)
      return false
    } finally {
      setBusy(false)
    }
  }

  const onRowClick = (e, name, index) => {
    if (e.shiftKey && anchor.current !== null) {
      const [from, to] = [anchor.current, index].sort((a, b) => a - b)
      select(visible.slice(from, to + 1).map((i) => i.name))
    } else if (e.ctrlKey || e.metaKey || window.matchMedia('(pointer: coarse)').matches) { // sul tocco non c'è Ctrl
      select(selectedSet.has(name) ? selected.filter((n) => n !== name) : [...selected, name])
      anchor.current = index
    } else {
      select([name])
      anchor.current = index
    }
  }

  const toggleSort = (key) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }))

  const arrow = (key) => (sort.key === key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : '')

  const openAdd = () => {
    setPopupError('')
    setPopup({ mode: 'add', name: '' })
  }

  const openEdit = (name) => {
    setPopupError('')
    setPopup({ mode: 'edit', name })
  }

  const submitPopup = async (value) => {
    const ok = await mutate(
      () =>
        popup.mode === 'add'
          ? api.manageAdd(kind, value)
          : api.manageRename(kind, popup.name, value),
      setPopupError,
    )
    if (ok) {
      setPopup(null)
      select([])
    }
  }

  const submitMerge = async (target) => {
    const ok = await mutate(() => api.manageMerge(kind, selected, target), setPopupError)
    if (ok) {
      setMerging(false)
      select([target])
    }
  }

  const remove = async () => {
    const chosen = items.filter((i) => selectedSet.has(i.name))
    if (!chosen.length) return
    const inUse = chosen.filter((i) => i.used > 0)
    let message = `Eliminare ${chosen.length === 1 ? `«${chosen[0].name}»` : `${chosen.length} elementi`}?`
    if (inUse.length) message += `\n\n${deleteWarning(kind, inUse)}`
    if (!confirm(message)) return
    setError('')
    const ok = await mutate(
      () => api.manageDelete(kind, chosen.map((i) => i.name), inUse.length > 0),
      setError,
    )
    if (ok) select([])
  }

  const selectUnused = () => {
    const unused = items.filter((i) => i.used === 0).map((i) => i.name)
    if (!unused.length) setError('Non ci sono elementi inutilizzati.')
    else setError('')
    select(unused)
  }

  const commitInline = async (item, value) => {
    const next = value.trim()
    if (!next || next === item.name) {
      await reload()
      return
    }
    setError('')
    const ok = await mutate(() => api.manageRename(kind, item.name, next), setError)
    if (!ok) await reload() // ripristina il valore nella cella
  }

  const chosenItems = items.filter((i) => selectedSet.has(i.name))

  return createPortal(
    <div className="modal-backdrop" role="presentation">
      <div className="modal lm" role="dialog" aria-modal="true" aria-label="Gestisci Liste">
        <div className="lm-head">
          <h2>Gestisci Liste</h2>
          <button type="button" title="Chiudi" onClick={close}>✕</button>
        </div>

        <div className="lm-body">
          <ul className="lm-cats">
            {CATEGORIES.map(([id, label]) => (
              <li
                key={id}
                className={id === kind ? 'active' : ''}
                onClick={() => {
                  setKind(id)
                  setSearch('')
                  setError('')
                }}
              >
                {label}
              </li>
            ))}
          </ul>

          <div className="lm-main">
            <div className="lm-toolbar">
              <button
                type="button"
                title={
                  ready && !data.can_add
                    ? 'I nomi si aggiungono dalla scheda dei fumetti'
                    : 'Aggiungi'
                }
                disabled={!ready || !data.can_add || busy}
                onClick={openAdd}
              >
                ＋
              </button>
              <button
                type="button"
                title="Modifica"
                disabled={selected.length !== 1 || busy}
                onClick={() => openEdit(selected[0])}
              >
                ✎
              </button>
              <button
                type="button"
                title="Elimina"
                disabled={selected.length < 1 || busy}
                onClick={remove}
              >
                🗑
              </button>
              <button
                type="button"
                title="Unisci gli elementi selezionati"
                disabled={selected.length < 2 || busy}
                onClick={() => {
                  setPopupError('')
                  setMerging(true)
                }}
              >
                🔀
              </button>
              <button
                type="button"
                title="Seleziona gli elementi inutilizzati"
                disabled={!ready || !data.can_unused}
                onClick={selectUnused}
              >
                ☑
              </button>
              <button type="button" title="Aggiorna la lista" disabled={busy} onClick={reload}>
                🔄
              </button>
              <button
                type="button"
                className={'spacer' + (editGrid ? ' on' : '')}
                onClick={() => setEditGrid((v) => !v)}
              >
                ✎ Edita in lista
              </button>
            </div>

            <div className="lm-search">
              <input
                type="search"
                placeholder="🔍 Cerca"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <div className="lm-grid">
              <h3>Elenco: {LABELS[kind]}</h3>
              {error && <p className="error">{error}</p>}
              {!ready && !error && <p className="credits-empty">Caricamento…</p>}
              {ready && (
                <table className="lm-table">
                  <thead>
                    <tr>
                      <th onClick={() => toggleSort('name')}>Nome visualizzato{arrow('name')}</th>
                      <th onClick={() => toggleSort('used')}>Usato{arrow('used')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((item, index) => (
                      <tr
                        key={item.name}
                        className={selectedSet.has(item.name) ? 'selected' : ''}
                        onClick={(e) => onRowClick(e, item.name, index)}
                        onDoubleClick={() => !editGrid && openEdit(item.name)}
                      >
                        <td>
                          {editGrid ? (
                            <input
                              key={`${item.name}-${version}`}
                              defaultValue={item.name}
                              onClick={(e) => e.stopPropagation()}
                              onBlur={(e) => commitInline(item, e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') e.currentTarget.blur()
                                if (e.key === 'Escape') {
                                  e.currentTarget.value = item.name
                                  e.currentTarget.blur()
                                }
                              }}
                            />
                          ) : (
                            item.name
                          )}
                        </td>
                        <td className="num">{item.used}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>

        <div className="lm-foot">
          {ready &&
            `${visible.length} oggetti${items.length !== visible.length ? ` (su ${items.length})` : ''}`}
          {selected.length > 0 && ` · ${selected.length} selezionati`}
        </div>
      </div>

      {popup && (
        <NamePopup
          key={`${popup.mode}-${popup.name}`}
          title={popup.mode === 'add' ? `Aggiungi: ${LABELS[kind]}` : `Modifica: ${LABELS[kind]}`}
          initial={popup.name}
          error={popupError}
          busy={busy}
          onOk={submitPopup}
          onCancel={() => setPopup(null)}
        />
      )}
      {merging && (
        <MergePopup
          items={chosenItems}
          error={popupError}
          busy={busy}
          onOk={submitMerge}
          onCancel={() => setMerging(false)}
        />
      )}
    </div>,
    document.body,
  )
}