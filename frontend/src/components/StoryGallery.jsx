import { useEffect, useState } from 'react'
import { shrinkImage } from '../lib/format'

async function call(url, options) {
  const res = await fetch(url, options)
  const data = await res.json()
  if (!res.ok) throw new Error(data.detail)
  return data
}

// Immagini aggiuntive di una storia già salvata: si aggiungono e si tolgono subito
export function StoryGallery({ storyId }) {
  const [images, setImages] = useState(null) // null: non disponibile
  const [message, setMessage] = useState('')
  const base = `/api/stories/${storyId}/images`
  const [full, setFull] = useState({}) // sul telefono: originale scaricato toccando la miniatura

  useEffect(() => {
    if (storyId) call(base).then(setImages, () => {})
  }, [storyId, base])

  if (!storyId) return <p className="hint">Per aggiungere altre immagini, salva prima l'albo e riapri la storia.</p>
  if (!images) return null

  const add = async (e) => {
    const files = [...e.target.files]
    e.target.value = ''
    setMessage('Caricamento…')
    try {
      for (const file of files) {
        const blob = await shrinkImage(file)
        const added = await call(base, { method: 'POST', headers: { 'Content-Type': blob.type || 'image/jpeg' }, body: blob })
        setImages((prev) => [...prev, added])
      }
      setMessage('')
    } catch (error) {
      setMessage(error.message)
    }
  }

  const remove = (id) => {
    call(`${base}/${id}`, { method: 'DELETE' }).then(
      () => setImages((prev) => prev.filter((i) => i.id !== id)),
      (error) => setMessage(error.message),
    )
  }

  const open = (e, src) => {
    if (!src?.includes('/thumbs/')) return
    e.preventDefault()
    call('/api/sync/original', { method: 'POST', body: JSON.stringify({ src, download: true }) }).then(
      (data) => setFull((prev) => ({ ...prev, [src]: data.url })),
      (error) => setMessage(error.message),
    )
  }

  return (
    <div>
      <h3>Altre immagini</h3>
      <input type="file" accept="image/*" multiple onChange={add} />
      {message && <p className="hint">{message}</p>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', marginTop: '0.75rem' }}>
        {images.map((i) => (
          <div key={i.id} style={{ display: 'grid', gap: '0.25rem', justifyItems: 'center' }}>
            <a href={i.image_url} target="_blank" rel="noreferrer" onClick={(e) => open(e, i.image_url)}>
              <img src={full[i.image_url] ?? i.image_url} alt="" style={full[i.image_url] ? { maxWidth: '80vw' } : { height: 120, maxWidth: 160, objectFit: 'contain' }} />
            </a>
            <button type="button" onClick={() => remove(i.id)} aria-label="Rimuovi immagine">✕</button>
          </div>
        ))}
      </div>
    </div>
  )
}
