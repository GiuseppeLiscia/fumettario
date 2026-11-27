import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { APP_NAME, APP_VERSION, copyrightLine } from '../lib/appInfo'

export function AboutDialog({ onClose }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return createPortal(
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        // un clic fuori dalla finestra non deve togliere il focus al pulsante
        if (e.target === e.currentTarget) e.preventDefault()
      }}
    >
      <div
        className="modal about"
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-title"
        aria-describedby="about-info"
      >
        <img
          className="about-logo"
          src={`${import.meta.env.BASE_URL}icon.svg`}
          alt=""
          width="128"
          height="128"
        />
        <h2 id="about-title" className="about-title">{APP_NAME}</h2>
        <div id="about-info" className="about-info">
          <p className="about-version">Versione {APP_VERSION}</p>
          <p className="about-copy">{copyrightLine()}</p>
        </div>
        <button type="button" autoFocus onClick={onClose}>Chiudi</button>
      </div>
    </div>,
    document.body,
  )
}