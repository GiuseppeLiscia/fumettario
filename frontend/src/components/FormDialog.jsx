import { useEffect } from 'react'
import { createPortal } from 'react-dom'

// Finestra per i moduli dei fumetti (aggiungi, modifica, duplica) e per la vista dei dettagli.
// Nei moduli Esc e clic fuori non la chiudono: Esc serve a chiudere i menu a tendina dei campi
// e non si devono perdere i dati inseriti. La vista dei dettagli invece si chiude anche con Esc.
export function FormDialog({
  title,
  subtitle,
  note,
  onClose,
  closeOnEscape = false,
  closeLabel = 'Chiudi senza salvare',
  children,
}) {
  useEffect(() => {
    if (!closeOnEscape) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [closeOnEscape, onClose])

  return createPortal(
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        // un clic fuori dalla finestra non deve togliere il focus dal contenuto
        if (e.target === e.currentTarget) e.preventDefault()
      }}
    >
      <div className="modal add" role="dialog" aria-modal="true" aria-labelledby="form-dialog-title">
        <div className="add-head">
          <h2 id="form-dialog-title">
            {title}
            {subtitle && <span className="add-sub"> — {subtitle}</span>}
          </h2>
          <button type="button" className="add-close" title={closeLabel} aria-label={closeLabel} onClick={onClose}>
            ✕
          </button>
        </div>
        {note && <p className="add-note">{note}</p>}
        <div className="add-body">{children}</div>
      </div>
    </div>,
    document.body,
  )
}