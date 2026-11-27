import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'

function useEscape(onClose) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = n / 1024
  let i = 0
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024
    i += 1
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[i]}`
}

export function NewDatabaseDialog({ onClose }) {
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEscape(onClose)

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api.createDatabase(name.trim())
      window.location.reload()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return createPortal(
    <div className="modal-backdrop" role="presentation">
      <form className="modal small" onSubmit={submit} role="dialog" aria-modal="true">
        <h2>Nuovo database</h2>
        <p className="hint">
          Il database attuale resta salvato: potrai riaprirlo da «Apri database».
        </p>
        <div className="stack">
          <span className="cf-label">Nome del nuovo database</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        {error && <p className="error">{error}</p>}
        <div className="modal-foot">
          <span />
          <div className="row">
            <button type="submit" disabled={busy || !name.trim()}>OK</button>
            <button type="button" onClick={onClose}>Annulla</button>
          </div>
        </div>
      </form>
    </div>,
    document.body,
  )
}

export function OpenDatabaseDialog({ onClose }) {
  const [info, setInfo] = useState(null)
  const [selected, setSelected] = useState(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const fileRef = useRef(null)
  useEscape(onClose)

  useEffect(() => {
    api
      .databases()
      .then(setInfo)
      .catch((e) => setMessage(e.message))
  }, [])

  const current = selected ?? info?.active ?? null

  const open = async (name) => {
    if (!name) return
    if (name === info?.active) {
      onClose()
      return
    }
    setBusy(true)
    setMessage('')
    try {
      await api.openDatabase(name)
      window.location.reload()
    } catch (err) {
      setMessage(err.message)
      setBusy(false)
    }
  }

  const importFile = async (file) => {
    if (!file) return
    const suggested = file.name.replace(/\.(fumettario|zip)$/i, '')
    const name = prompt('Nome con cui salvare il database importato', suggested)
    if (!name || !name.trim()) return
    setBusy(true)
    setMessage('Importazione in corso… può richiedere qualche minuto.')
    try {
      await api.importDatabase(file, name.trim())
      window.location.reload()
    } catch (err) {
      setMessage(err.message)
      setBusy(false)
    }
  }

  return createPortal(
    <div className="modal-backdrop" role="presentation">
      <div className="modal" role="dialog" aria-modal="true">
        <h2>Apri database</h2>

        <div className="story-scroll">
          <table className="story-table">
            <thead>
              <tr>
                <th>Nome</th>
                <th>Albi</th>
                <th>Dimensione</th>
                <th>Ultima modifica</th>
              </tr>
            </thead>
            <tbody>
              {(info?.databases ?? []).map((d) => (
                <tr
                  key={d.name}
                  className={d.name === current ? 'selected' : ''}
                  onClick={() => setSelected(d.name)}
                  onDoubleClick={() => open(d.name)}
                >
                  <td>
                    <strong>{d.name}</strong>
                    {d.name === info.active && <small> (aperto)</small>}
                  </td>
                  <td>{d.issues ?? '—'}</td>
                  <td>{formatBytes(d.size)}</td>
                  <td>{d.modified ? new Date(d.modified).toLocaleString('it-IT') : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!info && <p className="credits-empty">Caricamento…</p>}
        </div>

        {message && <p className="hint">{message}</p>}

        <input
          ref={fileRef}
          type="file"
          accept=".fumettario,.zip"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            importFile(file)
          }}
        />

        <div className="modal-foot">
          <button type="button" disabled={busy} onClick={() => fileRef.current?.click()}>
            Da file…
          </button>
          <div className="row">
            <button type="button" disabled={busy || !current} onClick={() => open(current)}>
              Apri
            </button>
            <button type="button" onClick={onClose}>Annulla</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}

export function DeleteDatabaseDialog({ onClose }) {
  const [info, setInfo] = useState(null)
  const [selected, setSelected] = useState(null)
  const [step, setStep] = useState('choose') // choose | confirm
  const [permanent, setPermanent] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEscape(onClose)

  useEffect(() => {
    api
      .databases()
      .then(setInfo)
      .catch((e) => setError(e.message))
  }, [])

  const target = info?.databases.find((d) => d.name === selected) ?? null
  const isActive = target && target.name === info.active
  const fallback = info?.databases.find((d) => d.name !== target?.name)?.name ?? null
  const canDelete = target && !busy && (!permanent || typed === target.name)

  const remove = async () => {
    setBusy(true)
    setError('')
    try {
      await api.deleteDatabase(target.name, permanent, typed)
      window.location.reload()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return createPortal(
    <div className="modal-backdrop" role="presentation">
      <div className="modal" role="dialog" aria-modal="true">
        <h2>Elimina database</h2>

        {step === 'choose' && (
          <>
            <div className="story-scroll">
              <table className="story-table">
                <thead>
                  <tr>
                    <th>Nome</th>
                    <th>Albi</th>
                    <th>Dimensione</th>
                    <th>Ultima modifica</th>
                  </tr>
                </thead>
                <tbody>
                  {(info?.databases ?? []).map((d) => (
                    <tr
                      key={d.name}
                      className={d.name === selected ? 'selected' : ''}
                      onClick={() => setSelected(d.name)}
                      onDoubleClick={() => {
                        setSelected(d.name)
                        setStep('confirm')
                      }}
                    >
                      <td>
                        <strong>{d.name}</strong>
                        {d.name === info.active && <small> (aperto)</small>}
                      </td>
                      <td>{d.issues ?? '—'}</td>
                      <td>{formatBytes(d.size)}</td>
                      <td>{d.modified ? new Date(d.modified).toLocaleString('it-IT') : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!info && <p className="credits-empty">Caricamento…</p>}
            </div>
            {error && <p className="error">{error}</p>}
            <div className="modal-foot">
              <span />
              <div className="row">
                <button type="button" disabled={!target} onClick={() => setStep('confirm')}>
                  Continua
                </button>
                <button type="button" onClick={onClose}>Annulla</button>
              </div>
            </div>
          </>
        )}

        {step === 'confirm' && target && (
          <>
            <p>
              Stai per eliminare <strong>«{target.name}»</strong> ({target.issues ?? '?'} albi,{' '}
              {formatBytes(target.size)}).
            </p>
            {isActive && (
              <p className="hint">
                È il database aperto:{' '}
                {fallback
                  ? `dopo l'eliminazione si aprirà «${fallback}».`
                  : 'dopo l\'eliminazione ne verrà creato uno nuovo e vuoto.'}
              </p>
            )}

            <fieldset className="import-opts" disabled={busy}>
              <legend>Come eliminarlo</legend>
              <label>
                <input
                  type="radio"
                  name="del"
                  checked={!permanent}
                  onChange={() => setPermanent(false)}
                />
                Sposta nella cartella «data\eliminati» (puoi ripristinarlo)
              </label>
              <label>
                <input
                  type="radio"
                  name="del"
                  checked={permanent}
                  onChange={() => setPermanent(true)}
                />
                <span className="danger">Elimina definitivamente (non recuperabile)</span>
              </label>
            </fieldset>

            {permanent && (
              <div className="stack">
                <span className="cf-label">
                  Per confermare scrivi il nome del database: <strong>{target.name}</strong>
                </span>
                <input
                  autoFocus
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  disabled={busy}
                />
              </div>
            )}

            {error && <p className="error">{error}</p>}
            <div className="modal-foot">
              <small>Per una copia di sicurezza usa File → Salva database.</small>
              <div className="row">
                <button type="button" disabled={busy} onClick={() => setStep('choose')}>
                  Indietro
                </button>
                <button type="button" disabled={!canDelete} onClick={remove}>
                  Elimina
                </button>
                <button type="button" disabled={busy} onClick={onClose}>Annulla</button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}