import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'

const TITLES = { xml: 'Importa da file XML', txt: 'Importa da file di testo (TXT)' }

function Report({ report, done }) {
  const lines = [
    `${report.found} fumetti nel file`,
    `${report.created_issues} ${done ? 'albi creati' : 'albi nuovi'} (${report.created_series} ${done ? 'serie nuove' : 'serie nuove'})`,
    `${report.created_copies} copie ${done ? 'aggiunte' : 'da aggiungere'}`,
  ]
  if (report.skipped) lines.push(`${report.skipped} già presenti: saltati`)
  if (report.generator === 'Fumettario') {
    lines.push('File creato da Fumettario: le valute sono lette così come sono')
  }
  if (report.not_owned) {
    lines.push(`${report.not_owned} non presenti nella collezione: saltati`)
  }
  if (report.added_to_existing) {
    lines.push(`${report.added_to_existing} già presenti: ${done ? 'aggiunta una copia' : 'verrà aggiunta una copia'}`)
  }
  if (done && (report.covers_imported || report.covers_missing)) {
    lines.push(`Copertine importate: ${report.covers_imported} · non trovate: ${report.covers_missing}`)
  }
  if (!done && (report.covers_found || report.covers_missing)) {
    lines.push(`Copertine trovate su questo PC: ${report.covers_found} · non trovate: ${report.covers_missing}`)
  }
  const unknown = Object.entries(report.unknown_tags ?? {})

  return (
    <div className="import-report">
      <ul>
        {lines.map((l) => <li key={l}>{l}</li>)}
      </ul>

      <div className="story-scroll">
        <table className="story-table">
          <thead>
            <tr><th>Serie</th><th>N.</th><th>Titolo</th><th>Esito</th></tr>
          </thead>
          <tbody>
            {report.rows.map((r, i) => (
              <tr key={i}>
                <td>{r.series}</td>
                <td>{r.number}</td>
                <td>{r.title}</td>
                <td>{r.action}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {report.found > report.rows.length && (
        <small>Mostrati i primi {report.rows.length} fumetti.</small>
      )}

      {report.warnings.length > 0 && (
        <details open>
          <summary>{report.warnings.length} avvisi</summary>
          <ul>{report.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </details>
      )}
      {unknown.length > 0 && (
        <p className="hint">
          Campi del file non importati (nome del tag e quante volte):{' '}
          {unknown.map(([tag, n]) => `${tag} (${n})`).join(', ')}. Mandameli se ti servono.
        </p>
      )}
    </div>
  )
}

export function ImportDialog({ kind, onClose }) {
  const [file, setFile] = useState(null)
  const [options, setOptions] = useState({
    onDuplicate: 'skip',
    noSeries: 'title',
    notOwned: 'skip',
    lire: true,
    covers: true,
  })
  const [report, setReport] = useState(null)
  const [mode, setMode] = useState('setup') // setup | preview | done
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileRef = useRef(null)

  const close = () => {
    if (busy) return
    if (mode === 'done') window.location.reload()
    else onClose()
  }

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !busy) {
        if (mode === 'done') window.location.reload()
        else onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, mode, onClose])

  const change = (patch) => {
    setOptions((prev) => ({ ...prev, ...patch }))
    if (mode === 'preview') setMode('setup')
  }

  const run = async (dry) => {
    if (!file) return
    setBusy(true)
    setError('')
    try {
      const result = await api.importFile(file, kind, { ...options, dry })
      setReport(result)
      setMode(dry ? 'preview' : 'done')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const locked = busy || mode === 'done'

  return createPortal(
    <div className="modal-backdrop" role="presentation">
      <div className="modal" role="dialog" aria-modal="true">
        <h2>{TITLES[kind]}</h2>

        <div className="row">
          <input readOnly value={file?.name ?? ''} placeholder="Nessun file scelto" />
          <button type="button" disabled={locked} onClick={() => fileRef.current?.click()}>
            Scegli file…
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept={
                    kind === 'xml'
                    ? '.xml,text/xml,application/xml'
                    : '.txt,text/plain,application/octet-stream'
                  }
          hidden
          onChange={(e) => {
            const picked = e.target.files?.[0]
            e.target.value = ''
            if (picked) {
              setFile(picked)
              setReport(null)
              setMode('setup')
            }
          }}
        />

        <fieldset className="import-opts" disabled={locked}>
          <legend>Se l'albo è già presente</legend>
          <label>
            <input
              type="radio"
              name="dup"
              checked={options.onDuplicate === 'skip'}
              onChange={() => change({ onDuplicate: 'skip' })}
            />
            Salta (evita i doppioni se importi lo stesso file due volte)
          </label>
          <label>
            <input
              type="radio"
              name="dup"
              checked={options.onDuplicate === 'copy'}
              onChange={() => change({ onDuplicate: 'copy' })}
            />
            Aggiungi solo una copia all'albo esistente
          </label>
        </fieldset>

        <fieldset className="import-opts" disabled={locked}>
          <legend>Albi senza serie</legend>
          <label>
            <input
              type="radio"
              name="series"
              checked={options.noSeries === 'title'}
              onChange={() => change({ noSeries: 'title' })}
            />
            Usa il titolo come nome della serie (numero 1)
          </label>
          <label>
            <input
              type="radio"
              name="series"
              checked={options.noSeries === 'shared'}
              onChange={() => change({ noSeries: 'shared' })}
            />
            Mettili tutti nella serie «Senza serie» (numerazione progressiva)
          </label>
        </fieldset>
        <fieldset className="import-opts" disabled={locked}>
          <legend>Albi «non presenti nella collezione» (Comic Collector)</legend>
          <label>
            <input
              type="radio"
              name="notowned"
              checked={options.notOwned === 'skip'}
              onChange={() => change({ notOwned: 'skip' })}
            />
            Saltali
          </label>
          <label>
            <input
              type="radio"
              name="notowned"
              checked={options.notOwned === 'wishlist'}
              onChange={() => change({ notOwned: 'wishlist' })}
            />
            Importali come Lista desideri
          </label>
        </fieldset>
        <fieldset className="import-opts" disabled={locked}>
          <legend>Altre opzioni</legend>
          <label>
            <input
              type="checkbox"
              checked={options.lire}
              onChange={(e) => change({ lire: e.target.checked })}
            />
            Considera in Lire i prezzi in euro degli albi precedenti al 2002
          </label>
          {kind === 'xml' && (
            <label>
              <input
                type="checkbox"
                checked={options.covers}
                onChange={(e) => change({ covers: e.target.checked })}
              />
              Importa le copertine dai percorsi indicati nel file (se esistono su questo PC)
            </label>
          )}
        </fieldset>

        {error && <p className="error">{error}</p>}
        {busy && <p className="hint">Elaborazione in corso…</p>}
        {report && <Report report={report} done={mode === 'done'} />}

        <div className="modal-foot">
          <small>
            L'importazione aggiunge i fumetti al database aperto. Prima di importare tanti dati
            puoi fare un backup con File → Salva database.
          </small>
          <div className="row">
            {mode !== 'done' && (
              <>
                <button type="button" disabled={!file || busy} onClick={() => run(true)}>
                  Anteprima
                </button>
                <button type="button" disabled={!file || busy} onClick={() => run(false)}>
                  Importa
                </button>
              </>
            )}
            <button type="button" disabled={busy} onClick={close}>
              {mode === 'done' ? 'Chiudi' : 'Annulla'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}