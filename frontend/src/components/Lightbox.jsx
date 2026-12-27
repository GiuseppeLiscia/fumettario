import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

// indirizzo dell'originale sul telefono; con download lo prende dal cloud se manca
async function askOriginal(src, download) {
  const res = await fetch('/api/sync/original', { method: 'POST', body: JSON.stringify({ src, download }) })
  const data = await res.json()
  if (!res.ok) throw new Error(data.detail)
  return data.url
}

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
  // sul telefono si vede la miniatura: l'originale si scarica su richiesta
  const thumb = current.src.includes('/thumbs/')
  const [full, setFull] = useState({})
  const [state, setState] = useState({ src: '', text: '' })

  const keep = useCallback((src, url) => {
    if (url) setFull((prev) => ({ ...prev, [src]: url }))
  }, [])

  useEffect(() => {
    const { src } = current
    if (thumb) askOriginal(src, false).then((url) => keep(src, url), () => {})
  }, [thumb, current, keep])

  const download = (e) => {
    e.stopPropagation()
    const { src } = current
    setState({ src, text: 'Scaricamento…' })
    askOriginal(src, true).then(
      (url) => {
        keep(src, url)
        setState({ src: '', text: '' })
      },
      (error) => setState({ src, text: error.message }),
    )
  }
  const step = (delta) => (e) => {
    e.stopPropagation()
    setIndex((i) => (i + delta + count) % count)
  }

  return createPortal(
    <div className="lightbox" role="dialog" aria-modal="true" onClick={onClose}>
      <img src={full[current.src] ?? current.src} alt={current.label} />
      {thumb && !full[current.src] && (
        <button type="button" className="lb-full" disabled={state.text === 'Scaricamento…'} onClick={download}>
          {state.src === current.src ? state.text : 'Scarica originale'}
        </button>
      )}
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