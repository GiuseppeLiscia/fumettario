import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

const KINDS = {
  xml: {
    title: 'Esporta in XML',
    ext: 'xml',
    mime: 'application/xml',
    label: 'File XML',
    info: 'Una scheda per ogni copia, con tutti i dati: creatori, personaggi, storie, prezzi con valuta, date e percorso della copertina. Si rilegge con File → Importa da.',
  },
  txt: {
    title: 'Esporta in testo (TXT)',
    ext: 'txt',
    mime: 'text/plain',
    label: 'File di testo',
    info: 'Una riga per ogni copia, con i dati principali in colonne separate da tabulazione (si apre anche con Excel). Non contiene creatori, personaggi, storie e copertine.',
  },
}

export function ExportDialog({ kind, name, onClose }) {
  const [scope, setScope] = useState('all')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const info = KINDS[kind]

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const run = async () => {
    const url = `/api/export?kind=${kind}&scope=${scope}`
    const suggested = `${name || 'Fumettario'}.${info.ext}`
    setBusy(true)
    setMessage('')
    try {
      if (window.fumettarioSaveFile) {
        // sul telefono: si crea il file e si sceglie dove salvarlo o a chi inviarlo
        const res = await fetch(url)
        const data = await res.json()
        if (!res.ok) throw new Error(data.detail)
        await window.fumettarioSaveFile(suggested, data.text)
        setMessage('File creato.')
      } else if ('showSaveFilePicker' in window) {
        let handle
        try {
          handle = await window.showSaveFilePicker({
            suggestedName: suggested,
            types: [{ description: info.label, accept: { [info.mime]: [`.${info.ext}`] } }],
          })
        } catch (err) {
          if (err.name === 'AbortError') return
          throw err
        }
        const res = await fetch(url)
        if (!res.ok || !res.body) throw new Error('il server non ha creato il file')
        const writable = await handle.createWritable()
        await res.body.pipeTo(writable)
        setMessage(`File salvato come «${handle.name}».`)
      } else {
        const link = document.createElement('a')
        link.href = url
        link.download = suggested
        document.body.appendChild(link)
        link.click()
        link.remove()
        setMessage('Download avviato: controlla la cartella dei download del browser.')
      }
    } catch (err) {
      setMessage(`Esportazione non riuscita: ${err.message}`)
    } finally {
      setBusy(false)
    }
  }

  return createPortal(
    <div className="modal-backdrop" role="presentation">
      <div className="modal small" role="dialog" aria-modal="true">
        <h2>{info.title}</h2>
        <p className="hint">{info.info}</p>

        <fieldset className="import-opts" disabled={busy}>
          <legend>Cosa esportare</legend>
          {[
            ['all', 'Tutta la collezione'],
            ['owned', 'Solo gli albi posseduti'],
            ['wishlist', 'Solo la lista desideri'],
          ].map(([value, label]) => (
            <label key={value}>
              <input
                type="radio"
                name="scope"
                checked={scope === value}
                onChange={() => setScope(value)}
              />
              {label}
            </label>
          ))}
        </fieldset>

        {message && <p className="hint">{message}</p>}

        <div className="modal-foot">
          <small>Per un backup completo con copertine usa File → Salva database.</small>
          <div className="row">
            <button type="button" disabled={busy} onClick={run}>Esporta…</button>
            <button type="button" disabled={busy} onClick={onClose}>Chiudi</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}