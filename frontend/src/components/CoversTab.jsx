import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { shrinkImage } from '../lib/format'

const SIDES = {
  front: {
    label: 'Copertina anteriore',
    url: 'cover', file: 'coverFile', name: 'coverName', remove: 'coverRemove',
  },
  back: {
    label: 'Copertina posteriore',
    url: 'backCover', file: 'backFile', name: 'backName', remove: 'backRemove',
  },
}

function fileLabel(url) {
  if (!url) return ''
  if (url.startsWith('http')) return 'Immagine trovata online'
  try {
    return decodeURIComponent(url.split('?')[0].split('/').pop() || '')
  } catch {
    return ''
  }
}

export function CoversTab({ f, setF }) {
  const [side, setSide] = useState('front')
  const [message, setMessage] = useState('')
  const [over, setOver] = useState(false)
  const [previewState, setPreviewState] = useState({ file: null, src: '' })
  const inputRef = useRef(null)

  const k = SIDES[side]
  const file = f[k.file]
  const url = f[k.url]

  useEffect(() => {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => setPreviewState({ file, src: String(reader.result) })
    reader.readAsDataURL(file)
    return () => {
      reader.onload = null
    }
  }, [file])

  const shown = file ? (previewState.file === file ? previewState.src : '') : url

  const choose = async (picked) => {
    if (!picked) return
    if (!picked.type.startsWith('image/')) {
      setMessage('Il file scelto non è un\'immagine.')
      return
    }
    try {
      const blob = await shrinkImage(picked)
      setF((prev) => ({ ...prev, [k.file]: blob, [k.name]: picked.name, [k.remove]: false }))
      setMessage('')
    } catch {
      setMessage('Impossibile leggere questa immagine.')
    }
  }

  const reset = () => {
    setF((prev) => ({ ...prev, [k.file]: null, [k.name]: '', [k.url]: '', [k.remove]: true }))
    setMessage('')
  }

  const searchOnline = async () => {
    if (side === 'front' && f.barcode.trim()) {
      try {
        const res = await api.lookup(f.barcode.trim())
        const found = res?.found ? res.data?.cover_url : null
        if (found) {
          setF((prev) => ({
            ...prev,
            cover: found,
            coverFile: null,
            coverName: '',
            coverRemove: false,
          }))
          setMessage("Copertina trovata online: verrà salvata insieme all'albo.")
          return
        }
      } catch {
        // si passa alla ricerca sul web
      }
    }
    const query = [f.series, f.number, side === 'back' ? 'retro copertina' : 'copertina']
      .filter(Boolean)
      .join(' ')
    window.open(
      'https://www.google.com/search?tbm=isch&q=' + encodeURIComponent(query),
      '_blank',
      'noopener',
    )
    setMessage(
      'Nessuna copertina trovata in automatico: ho aperto la ricerca di immagini in una nuova scheda. Salva l\'immagine e trascinala qui.',
    )
  }

  return (
    <div className="covers">
      <div className="cf-subtabs">
        {Object.entries(SIDES).map(([id, s]) => (
          <button
            type="button"
            key={id}
            className={side === id ? 'active' : ''}
            onClick={() => {
              setSide(id)
              setMessage('')
            }}
          >
            {s.label}
          </button>
        ))}
      </div>

      <div className="stack">
        <span className="cf-label">File immagine</span>
        <div className="row">
          <input readOnly value={f[k.name] || fileLabel(url)} />
          <button type="button" onClick={reset} disabled={!file && !url}>Azzera</button>
        </div>
      </div>

      <div className="row">
        <button type="button" onClick={() => inputRef.current?.click()}>Esplora…</button>
        <button type="button" onClick={searchOnline}>Cerca online</button>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const picked = e.target.files?.[0]
          e.target.value = ''
          choose(picked)
        }}
      />

      {message && <p className="hint">{message}</p>}

      <div
        className={'dropzone' + (over ? ' over' : '')}
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          choose(e.dataTransfer.files?.[0])
        }}
      >
        {shown ? (
          <img src={shown} alt={k.label} />
        ) : (
          <p>
            Trascina qui l'immagine. In alternativa trascina le immagini sulla copertina nel
            riquadro dei Dettagli della schermata principale.
          </p>
        )}
      </div>
    </div>
  )
}
