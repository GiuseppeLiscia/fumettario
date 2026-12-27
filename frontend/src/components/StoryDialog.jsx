import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useFilePreview } from '../hooks'
import { shrinkImage } from '../lib/format'
import { CreditsTab } from './CreditsTab'
import { StoryGallery } from './StoryGallery'
import { Field, ListSelect, StarRating } from './ui'
import { TranslateButton } from './TranslateButton'

const TABS = [
  ['principale', 'Principale'],
  ['creatori', 'Creatori & Personaggi'],
  ['immagini', 'Immagini'],
  ['trama', 'Trama & Note'],
]

const stamp = (iso) => (iso ? new Date(iso).toLocaleString('it-IT') : '—')

function StoryImageTab({ s, setS, searchContext }) {
  const [message, setMessage] = useState('')
  const [over, setOver] = useState(false)
  const inputRef = useRef(null)
  const preview = useFilePreview(s.imageFile)
  const shown = s.imageFile ? preview : s.image
  const label = s.imageName || (s.image ? decodeURIComponent(s.image.split('?')[0].split('/').pop() || '') : '')

  const choose = async (picked) => {
    if (!picked) return
    if (!picked.type.startsWith('image/')) {
      setMessage("Il file scelto non è un'immagine.")
      return
    }
    try {
      const blob = await shrinkImage(picked)
      setS((prev) => ({ ...prev, imageFile: blob, imageName: picked.name, imageRemove: false }))
      setMessage('')
    } catch {
      setMessage('Impossibile leggere questa immagine.')
    }
  }

  const reset = () => {
    setS((prev) => ({ ...prev, imageFile: null, imageName: '', image: '', imageRemove: true }))
    setMessage('')
  }

  const searchOnline = () => {
    const query = [searchContext, s.title, 'copertina'].filter(Boolean).join(' ')
    window.open(
      'https://www.google.com/search?tbm=isch&q=' + encodeURIComponent(query),
      '_blank',
      'noopener',
    )
    setMessage("Ho aperto la ricerca di immagini in una nuova scheda: salva l'immagine e trascinala qui.")
  }

  return (
    <div className="covers">
      <div className="stack">
        <span className="cf-label">File immagine</span>
        <div className="row">
          <input readOnly value={label} />
          <button type="button" onClick={reset} disabled={!s.imageFile && !s.image}>Azzera</button>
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
          <img src={shown} alt="Immagine della storia" />
        ) : (
          <p>Trascina qui l'immagine della storia.</p>
        )}
      </div>
    </div>
  )
}

export function StoryDialog({
  initial, isNew, isTpb, lists, onAddList, searchContext, onOk, onCancel,
}) {
  const [s, setS] = useState(initial)
  const [tab, setTab] = useState('principale')

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  const set = (k) => (e) => setS((prev) => ({ ...prev, [k]: e.target.value }))
  const setVal = (k) => (v) => setS((prev) => ({ ...prev, [k]: v }))

  return createPortal(
    <div className="modal-backdrop" role="presentation">
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={isNew ? 'Aggiungi storia' : 'Modifica storia'}
      >
        <h2>
          {isNew ? 'Aggiungi storia' : 'Modifica storia'}
          {s.title ? `: ${s.title}` : ''}
        </h2>

        <div className="cf-tabs" role="tablist">
          {TABS.map(([id, label]) => (
            <button
              type="button"
              key={id}
              role="tab"
              className={tab === id ? 'active' : ''}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="cf">
          {tab === 'principale' && (
            <div className="cf-grid">
              <Field label="Titolo" span={12}>
                <input value={s.title} onChange={set('title')} autoFocus />
              </Field>
              {isTpb && (
                <Field label="Uscita n." span={3}>
                  <input value={s.issueNumber} onChange={set('issueNumber')} />
                </Field>
              )}
              <Field label="Pagina iniziale" span={3}>
                <input type="number" min="0" value={s.startPage} onChange={set('startPage')} />
              </Field>
              <Field label="Num. pagine" span={3}>
                <input type="number" min="0" value={s.pages} onChange={set('pages')} />
              </Field>
              <Field label="Colore" span={isTpb ? 3 : 6} composite>
                <ListSelect
                  kind="color"
                  label="Colore"
                  value={s.color}
                  lists={lists}
                  onAdd={onAddList}
                  onChange={setVal('color')}
                />
              </Field>
              <Field label="Voto" span={12} composite>
                <StarRating value={Number(s.rating) || 0} onChange={setVal('rating')} />
              </Field>
            </div>
          )}

          {tab === 'creatori' && <CreditsTab f={s} setF={setS} />}

          {tab === 'immagini' && (
            <>
              <StoryImageTab s={s} setS={setS} searchContext={searchContext} />
              <StoryGallery storyId={s.id} />
            </>
          )}

          {tab === 'trama' && (
            <div className="cf-grid">
              <Field label="Trama" span={12}>
                <textarea value={s.plot} onChange={set('plot')} rows={7} />
                <TranslateButton text={s.plot} onApply={setVal('plot')} />
              </Field>
              <Field label="Note" span={12}>
                <textarea value={s.notes} onChange={set('notes')} rows={7} />
                <TranslateButton text={s.notes} onApply={setVal('notes')} />
              </Field>
            </div>
          )}
        </div>

        <div className="modal-foot">
          <small>Ultimo modificato: {stamp(s.updated)}</small>
          <div className="row">
            <button type="button" onClick={() => onOk(s)}>OK</button>
            <button type="button" onClick={onCancel}>Annulla</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}