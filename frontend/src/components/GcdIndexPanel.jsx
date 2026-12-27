import { useEffect, useState } from 'react'
import { api } from '../api'
import { humanSize } from '../lib/accountUtils'

const WORKING = ['checking', 'downloading', 'verifying']

// Impostazioni → Scansione & Fonti Dati: indice dei codici a barre del Grand Comics Database
export function GcdIndexPanel() {
  const [info, setInfo] = useState(null)
  const [error, setError] = useState('')
  const working = info !== null && WORKING.includes(info.state)

  useEffect(() => {
    let cancelled = false
    api
      .gcdStatus()
      .then((data) => {
        if (!cancelled) setInfo(data)
      })
      .catch((e) => {
        if (!cancelled) setError(e.message)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // mentre il server controlla o scarica, lo stato si aggiorna ogni secondo
  useEffect(() => {
    if (!working) return
    const timer = setInterval(() => {
      api.gcdStatus().then(setInfo).catch(() => {})
    }, 1000)
    return () => clearInterval(timer)
  }, [working])

  const run = async (call) => {
    setError('')
    try {
      setInfo(await call())
    } catch (e) {
      setError(e.message)
    }
  }

  const canManage = Boolean(info?.can_manage)
  const configured = Boolean(info?.configured)
  const disabled = !canManage || !configured || working

  return (
    <div className="set-row gcd-panel">
      <span className="set-label">Indice dei codici del Grand Comics Database</span>
      <p className="set-hint">
        Serve a riconoscere i fumetti dal codice a barre con i dati del Grand Comics Database, memorizzati su questo computer.
      </p>

      {info && (
        <dl className="gcd-facts">
          <dt>Stato</dt>
          <dd>{info.installed ? 'Installato' : 'Non installato'}</dd>
          {info.full_size !== undefined && (
            <>
              <dt>Indice completo (trame e autori)</dt>
              <dd>{info.full_size ? `Installato, ${(info.full_size / 1e6).toFixed(1)} MB` : 'Non installato'}</dd>
            </>
          )}
          {info.installed && (
            <>
              <dt>Versione</dt>
              <dd>{info.version ?? 'Costruito sul tuo computer'}</dd>
              <dt>Dimensione</dt>
              <dd>{humanSize(info.size)}</dd>
            </>
          )}
          {info.available && (
            <>
              <dt>Disponibile</dt>
              <dd>{info.available}</dd>
            </>
          )}
        </dl>
      )}

      {info?.state === 'checking' && <p className="set-hint">Controllo degli aggiornamenti…</p>}
      {info?.state === 'downloading' && (
        <>
          <progress value={info.progress} max="1" />
          <p className="set-hint">Download in corso…</p>
        </>
      )}
      {info?.state === 'verifying' && <p className="set-hint">Controllo del file…</p>}
      {info?.state === 'done' && <p className="set-hint">Indice installato.</p>}
      {info?.update && info.state !== 'downloading' && info.state !== 'verifying' && (
        <p className="set-hint">È disponibile una versione più recente.</p>
      )}
      {(error || info?.state === 'error') && <p className="error">{error || info.error}</p>}

      <div className="gcd-actions">
        <button type="button" disabled={disabled} onClick={() => run(api.gcdDownload)}>
          {info?.installed ? "Aggiorna l'indice" : "Scarica l'indice dei codici"}
        </button>
        <button type="button" disabled={disabled} onClick={() => run(api.gcdCheck)}>
          Controlla aggiornamenti
        </button>
      </div>
      {info && !canManage && (
        <p className="set-hint">Solo il Proprietario può scaricare o aggiornare l'indice.</p>
      )}
      {info && canManage && !configured && (
        <p className="set-hint">Il download dell'indice non è ancora configurato in questa versione.</p>
      )}
      <p className="set-hint">
        I dati provengono dal Grand Comics Database™ (
        <a href="https://www.comics.org" target="_blank" rel="noreferrer">comics.org</a>
        ), con licenza CC BY-SA 4.0.
      </p>
    </div>
  )
}