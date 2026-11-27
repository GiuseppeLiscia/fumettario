import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { LIST_COLUMNS } from '../lib/listColumns'

export function ColumnPicker({ x, y, visible, onToggle, onReset, onClose }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const left = Math.max(4, Math.min(x, window.innerWidth - 240))
  const top = Math.max(4, Math.min(y, window.innerHeight - 440))

  return createPortal(
    <div
      className="colpick-backdrop"
      onClick={onClose}
      onContextMenu={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <div
        className="colpick"
        style={{ left, top }}
        role="dialog"
        aria-label="Colonne"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="colpick-head">Colonne visibili</div>
        <div className="colpick-list">
          {LIST_COLUMNS.map((c) => (
            <label key={c.id}>
              <input
                type="checkbox"
                checked={visible.includes(c.id)}
                disabled={visible.length === 1 && visible.includes(c.id)}
                onChange={() => onToggle(c.id)}
              />
              {c.label}
            </label>
          ))}
        </div>
        <button type="button" onClick={onReset}>Ripristina predefinite</button>
      </div>
    </div>,
    document.body,
  )
}