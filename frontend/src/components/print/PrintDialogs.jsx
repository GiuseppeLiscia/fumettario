import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { COLUMN_BY_KEY, COLUMN_DEFS, DEFAULT_COLUMNS, DEFAULT_SETUP, PAPERS, SORT_LEVELS, defaultSort, normalizeSetup } from '../../lib/print/model'
import { mmToPx } from '../../lib/print/runtime'

// Finestra secondaria: chiude solo se stessa con Esc e non quella sotto
export function SubModal({ title, onClose, children, actions, wide = false }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  return createPortal(
    <div className="modal-backdrop pd-over" role="presentation">
      <div className={'modal pd-sub' + (wide ? ' wide' : '')} role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        <div className="pd-sub-body">{children}</div>
        <div className="pd-actions">{actions}</div>
      </div>
    </div>,
    document.body,
  )
}

export function MessageDialog({ title, children, onClose }) {
  return (
    <SubModal title={title} onClose={onClose} actions={<button type="button" onClick={onClose}>OK</button>}>
      {children}
    </SubModal>
  )
}

// ---------- Colonne ----------
export function ColumnsDialog({ columns, onOk, onClose }) {
  const [order, setOrder] = useState(() => [...columns, ...COLUMN_DEFS.map((c) => c.key).filter((k) => !columns.includes(k))])
  const [checked, setChecked] = useState(() => new Set(columns))
  const move = (i, d) =>
    setOrder((o) => {
      const j = i + d
      if (j < 0 || j >= o.length) return o
      const next = [...o]
      ;[next[i], next[j]] = [next[j], next[i]]
      return next
    })
  const toggle = (key) =>
    setChecked((c) => {
      const next = new Set(c)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const chosen = order.filter((k) => checked.has(k))
  const reset = () => {
    setChecked(new Set(DEFAULT_COLUMNS))
    setOrder([...DEFAULT_COLUMNS, ...COLUMN_DEFS.map((c) => c.key).filter((k) => !DEFAULT_COLUMNS.includes(k))])
  }
  return (
    <SubModal
      title="Colonne da stampare"
      onClose={onClose}
      actions={
        <>
          <button type="button" onClick={reset}>Ripristina predefinite</button>
          <span className="grow" />
          <button type="button" onClick={onClose}>Annulla</button>
          <button type="button" disabled={!chosen.length} onClick={() => onOk(chosen)}>OK</button>
        </>
      }
    >
      <p className="acc-hint">Spunta le colonne e usa le frecce per cambiarne l'ordine: nella stampa compaiono da sinistra a destra.</p>
      <ul className="pd-cols" aria-label="Colonne">
        {order.map((key, i) => (
          <li key={key}>
            <label className="pd-check">
              <input type="checkbox" checked={checked.has(key)} onChange={() => toggle(key)} />
              <span>{COLUMN_BY_KEY[key].label}</span>
            </label>
            <button type="button" className="pd-mini" aria-label="Sposta su" title="Sposta su" disabled={i === 0} onClick={() => move(i, -1)}>▲</button>
            <button type="button" className="pd-mini" aria-label="Sposta giù" title="Sposta giù" disabled={i === order.length - 1} onClick={() => move(i, 1)}>▼</button>
          </li>
        ))}
      </ul>
      {!chosen.length && <p className="error">Scegli almeno una colonna.</p>}
    </SubModal>
  )
}

// ---------- Ordina campi ----------
export function SortDialog({ sort, onOk, onClose }) {
  const [levels, setLevels] = useState(() => Array.from({ length: SORT_LEVELS }, (_, i) => sort[i] ?? null))
  const set = (i, patch) => setLevels((ls) => ls.map((l, j) => (j === i ? (patch === null ? null : { key: l?.key ?? patch.key, dir: l?.dir ?? 'asc', ...patch }) : l)))
  const used = (i) => new Set(levels.filter((l, j) => l && j !== i).map((l) => l.key))
  const chosen = levels.filter(Boolean)
  return (
    <SubModal
      title="Ordina campi"
      onClose={onClose}
      actions={
        <>
          <button type="button" onClick={() => setLevels(Array.from({ length: SORT_LEVELS }, (_, i) => defaultSort()[i] ?? null))}>Predefinito</button>
          <span className="grow" />
          <button type="button" onClick={onClose}>Annulla</button>
          <button type="button" disabled={!levels[0]} onClick={() => onOk(chosen)}>OK</button>
        </>
      }
    >
      {levels.map((level, i) => (
        <div className="pd-sortrow" key={i}>
          <label htmlFor={`pd-sort-${i}`}>{i === 0 ? 'Ordina per' : 'Poi per'}</label>
          <select id={`pd-sort-${i}`} value={level?.key ?? ''} onChange={(e) => set(i, e.target.value ? { key: e.target.value } : null)}>
            {i > 0 && <option value="">(nessuno)</option>}
            {i === 0 && !level && <option value="">Scegli un campo</option>}
            {COLUMN_DEFS.filter((c) => !used(i).has(c.key)).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
          <select aria-label="Direzione" value={level?.dir ?? 'asc'} disabled={!level} onChange={(e) => set(i, { dir: e.target.value })}>
            <option value="asc">Crescente</option>
            <option value="desc">Decrescente</option>
          </select>
        </div>
      ))}
    </SubModal>
  )
}

// ---------- Imposta pagina ----------
const PAPER_NAMES = { A4: 'A4 (210 × 297 mm)', A3: 'A3 (297 × 420 mm)', A5: 'A5 (148 × 210 mm)', Letter: 'Letter (216 × 279 mm)', Legal: 'Legal (216 × 356 mm)' }
export function PageSetupDialog({ setup, onOk, onClose }) {
  const [paper, setPaper] = useState(setup.paper)
  const [orientation, setOrientation] = useState(setup.orientation)
  const [margins, setMargins] = useState(() => Object.fromEntries(Object.entries(setup.margins).map(([k, v]) => [k, String(v)])))
  const setMargin = (k, v) => setMargins((m) => ({ ...m, [k]: v }))
  const bad = Object.values(margins).some((v) => v === '' || Number.isNaN(Number(v)) || Number(v) < 0 || Number(v) > 40)
  const ok = () => onOk(normalizeSetup({ paper, orientation, margins: Object.fromEntries(Object.entries(margins).map(([k, v]) => [k, Number(v)])) }))
  const side = (k, label) => (
    <div className="acc-row">
      <label htmlFor={`pd-m-${k}`}>{label}</label>
      <input id={`pd-m-${k}`} type="number" min="0" max="40" step="1" value={margins[k]} onChange={(e) => setMargin(k, e.target.value)} />
    </div>
  )
  return (
    <SubModal
      title="Imposta pagina"
      onClose={onClose}
      actions={
        <>
          <button type="button" onClick={() => onOk(normalizeSetup(DEFAULT_SETUP))}>Predefiniti</button>
          <span className="grow" />
          <button type="button" onClick={onClose}>Annulla</button>
          <button type="button" disabled={bad} onClick={ok}>OK</button>
        </>
      }
    >
      <div className="acc-row">
        <label htmlFor="pd-paper">Formato carta</label>
        <select id="pd-paper" value={paper} onChange={(e) => setPaper(e.target.value)}>
          {Object.keys(PAPERS).map((p) => <option key={p} value={p}>{PAPER_NAMES[p]}</option>)}
        </select>
      </div>
      <fieldset className="pd-group">
        <legend>Orientamento</legend>
        <label className="pd-check"><input type="radio" name="pd-orient" checked={orientation === 'portrait'} onChange={() => setOrientation('portrait')} /><span>Verticale</span></label>
        <label className="pd-check"><input type="radio" name="pd-orient" checked={orientation === 'landscape'} onChange={() => setOrientation('landscape')} /><span>Orizzontale</span></label>
      </fieldset>
      <fieldset className="pd-group">
        <legend>Margini (mm)</legend>
        <div className="pd-margins">{side('top', 'Superiore')}{side('bottom', 'Inferiore')}{side('left', 'Sinistro')}{side('right', 'Destro')}</div>
        {bad && <p className="error">I margini devono essere numeri da 0 a 40.</p>}
      </fieldset>
    </SubModal>
  )
}

// ---------- Nome del modello ----------
export function NameDialog({ initial, onOk, onClose, existing }) {
  const [name, setName] = useState(initial)
  const clean = name.trim().replace(/\s+/g, ' ')
  const submit = () => {
    if (existing.some((n) => n.toLowerCase() === clean.toLowerCase()) && !window.confirm('Esiste già un modello con questo nome: sostituirlo?')) return
    onOk(clean)
  }
  return (
    <SubModal title="Salva come modello" onClose={onClose} actions={<><button type="button" onClick={onClose}>Annulla</button><button type="button" disabled={!clean || clean.length > 60} onClick={submit}>Salva</button></>}>
      <div className="acc-row">
        <label htmlFor="pd-tpl-name">Nome del modello</label>
        <input id="pd-tpl-name" value={name} maxLength={60} autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && clean && submit()} />
      </div>
    </SubModal>
  )
}

// ---------- Anteprima ----------
export function PrintPreview({ doc, onPrint, onClose, busy }) {
  const wrap = useRef(null)
  const [avail, setAvail] = useState(820)
  useEffect(() => {
    const measure = () => wrap.current && setAvail(wrap.current.clientWidth)
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])
  const { box } = doc.layout
  const pageW = mmToPx(box.w)
  const pageH = mmToPx(box.h)
  const naturalH = doc.shown * (pageH + mmToPx(6)) + mmToPx(7)
  const scale = Math.min(1, (avail - 8) / pageW)
  return (
    <SubModal
      title="Anteprima di stampa"
      wide
      onClose={onClose}
      actions={
        <>
          <span className="acc-hint" id="pd-preview-note">
            {doc.pageCount === 1 ? 'Anteprima: 1 pagina.' : `Anteprima delle prime ${doc.shown} pagine su ${doc.pageCount}.`}
          </span>
          <span className="grow" />
          <button type="button" disabled={busy} onClick={onPrint}>Stampa</button>
          <button type="button" onClick={onClose}>Chiudi</button>
        </>
      }
    >
      <div className="pd-preview" ref={wrap}>
        <div style={{ width: pageW * scale, height: naturalH * scale, margin: '0 auto', overflow: 'hidden' }}>
          <iframe title="Anteprima di stampa" srcDoc={doc.html} style={{ width: pageW, height: naturalH, border: 0, transform: `scale(${scale})`, transformOrigin: '0 0' }} />
        </div>
      </div>
    </SubModal>
  )
}