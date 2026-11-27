import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

export function Lightbox({ images, start = 0, onClose }) {
  const [index, setIndex] = useState(start)
  const count = images.length

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowRight') setIndex((i) => (i + 1) % count)
      if (e.key === 'ArrowLeft') setIndex((i) => (i - 1 + count) % count)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [count, onClose])

  const current = images[index] ?? images[0]
  const step = (delta) => (e) => {
    e.stopPropagation()
    setIndex((i) => (i + delta + count) % count)
  }

  return createPortal(
    <div className="lightbox" role="dialog" aria-modal="true" onClick={onClose}>
      <img src={current.src} alt={current.label} />
      <span className="lb-label">{current.label}</span>
      <button type="button" className="lb-close" title="Chiudi (Esc)" onClick={onClose}>✕</button>
      {count > 1 && (
        <>
          <button type="button" className="lb-prev" title="Precedente" onClick={step(-1)}>‹</button>
          <button type="button" className="lb-next" title="Successiva" onClick={step(1)}>›</button>
        </>
      )}
    </div>,
    document.body,
  )
}