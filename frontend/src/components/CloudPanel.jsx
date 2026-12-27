import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { sendCommand } from '../lib/commands'

const PROVIDERS = [
  ['', 'Nessuno (solo su questo computer)'],
  ['google', 'Google Drive'],
  ['folder', 'Cartella sincronizzata'],
]
const PROVIDER_NAMES = { '': 'Account Locale', google: 'Google Drive', folder: 'Cartella sincronizzata' }
const FIELD_LABELS = { cover: 'Copertina', back: 'Retro', story: 'Immagine della storia' }
const SUMMARY = [
  ['applied', 'Modifiche ricevute'],
  ['pushed', 'Modifiche inviate'],
  ['images_down', 'Immagini scaricate'],
  ['images_up', 'Immagini caricate'],
  ['conflicts', 'Conflitti risolti'],
]

// Gestione Account → Sincronizzazione & Cloud: collegamento al servizio e sincronizzazione dell'archivio aperto
export function CloudPanel() {
  const [status, setStatus] = useState(null) // stato inviato dal server
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState(null) // servizio scelto ma non ancora salvato
  const [folder, setFolder] = useState('')
  const [client, setClient] = useState({ id: '', secret: '' })
  const [loginUrl, setLoginUrl] = useState('')
  const [cloudLibs, setCloudLibs] = useState(null) // { provider, list }
  const [choice, setChoice] = useState('') // '' = nuova libreria nel cloud
  const [missing, setMissing] = useState(null) // elenco delle immagini senza file
  const [confirmClear, setConfirmClear] = useState(false)
  const [cleared, setCleared] = useState(null) // quanti riferimenti sono stati tolti
  const wasRunning = useRef(false)

  // nuovo stato dal server; a lavoro finito la collezione si aggiorna con i dati ricevuti
  const apply = useCallback((data) => {
    setStatus(data)
    if (wasRunning.current && data.job.state !== 'running') {
      wasRunning.current = false
      if (data.job.state === 'done') sendCommand('refresh')
    }
  }, [])

  const provider = status?.provider
  const running = status?.job.state === 'running'
  const loginWaiting = status?.google.login === 'waiting'
  const ready = Boolean(status) && ((provider === 'google' && status.google.connected) || (provider === 'folder' && Boolean(status.folder)))
  const needsChoice = ready && !status.library.synced_before
  const shown = pending ?? provider
  const libsLoaded = cloudLibs !== null && cloudLibs.provider === provider
  const libs = libsLoaded ? cloudLibs.list : []
  const job = status?.job
  const lastRun = job && job.state === 'done' && job.library === status.library.name ? job : null

  useEffect(() => {
    let cancelled = false
    api
      .syncStatus()
      .then((data) => {
        if (cancelled) return
        setStatus(data)
        setFolder(data.folder)
      })
      .catch((e) => {
        if (!cancelled) setError(e.message)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // mentre il server lavora o aspetta l'accesso a Google, lo stato si aggiorna ogni secondo
  const working = running || loginWaiting
  useEffect(() => {
    if (!working) return undefined
    const timer = setInterval(() => {
      api
        .syncStatus()
        .then(apply)
        .catch(() => {})
    }, 1000)
    return () => clearInterval(timer)
  }, [working, apply])

  // archivio mai sincronizzato con questo cloud: si leggono le librerie già presenti
  useEffect(() => {
    if (!needsChoice) return undefined
    let cancelled = false
    api
      .syncLibraries()
      .then((list) => {
        if (!cancelled) setCloudLibs({ provider, list })
      })
      .catch((e) => {
        if (cancelled) return
        setError(e.message)
        setCloudLibs({ provider, list: [] })
      })
    return () => {
      cancelled = true
    }
  }, [needsChoice, provider])

  const act = async (call) => {
    setError('')
    setBusy(true)
    try {
      const data = await call()
      if (data) apply(data)
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  const choose = (value) => {
    if (value === 'folder') {
      setPending('folder')
      return
    }
    act(async () => {
      const data = await api.syncSetProvider({ provider: value })
      setPending(null)
      return data
    })
  }

  const saveFolder = () =>
    act(async () => {
      const data = await api.syncSetProvider({ provider: 'folder', folder })
      setPending(null)
      setFolder(data.folder)
      return data
    })

  const connectGoogle = async () => {
    setError('')
    setBusy(true)
    try {
      const { url } = await api.syncGoogleConnect()
      setLoginUrl(url)
      if (url) window.open(url, '_blank', 'noopener,noreferrer') // sul telefono l'accesso è già avvenuto
      apply(await api.syncStatus())
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  const showMissing = () =>
    act(async () => {
      setMissing(await api.syncMissing())
    })

  const clearMissing = () =>
    act(async () => {
      const result = await api.syncClearMissing()
      setCleared(result.cleared)
      setMissing(null)
      setConfirmClear(false)
      sendCommand('refresh')
    })

  const run = () =>
    act(async () => {
      setMissing(null)
      setConfirmClear(false)
      setCleared(null)
      let body = { mode: 'auto' }
      if (needsChoice && libs.length > 0) body = choice ? { mode: 'adopt', library_id: choice } : { mode: 'new' }
      wasRunning.current = true
      return api.syncRun(body)
    })

  return (
    <>
      <section className="acc-section">
        <h3>Stato del collegamento</h3>
        {!status && !error && <p className="acc-hint">Caricamento…</p>}
        {status && (
          <>
            <p>
              <span className="acc-badge" id="link-state">{PROVIDER_NAMES[provider]}</span>
            </p>
            {provider === '' && (
              <p className="acc-hint">I tuoi dati e le copertine restano su questo computer: nessun servizio cloud è collegato.</p>
            )}
            {status.library.last_sync && (
              <p className="acc-hint">
                Ultima sincronizzazione di questo archivio: <strong>{new Date(status.library.last_sync).toLocaleString()}</strong>
              </p>
            )}
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </section>

      {status && (
        <section className="acc-section">
          <h3>Servizio cloud</h3>
          <div className="acc-stack" role="radiogroup" aria-label="Servizio cloud">
            {PROVIDERS.filter(([value]) => !(status.phone && value === 'folder')).map(([value, label]) => (
              <label className="acc-check" key={value}>
                <input
                  type="radio"
                  name="cloud-provider"
                  checked={shown === value}
                  disabled={busy || running}
                  onChange={() => choose(value)}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>

          {shown === 'google' && (
            <>
              {status.google.connected ? (
                <div className="acc-line">
                  <span className="acc-ok">Google Drive è collegato.</span>
                  <button type="button" disabled={busy || running} onClick={() => act(() => api.syncGoogleDisconnect())}>
                    Scollega
                  </button>
                </div>
              ) : (
                <>
                  {!status.google.configured && (
                    <p className="acc-warn">Manca l'ID client di Google: inseriscilo qui sotto, in «Avanzate».</p>
                  )}
                  <div className="acc-line">
                    <button
                      type="button"
                      disabled={busy || loginWaiting || !status.google.configured}
                      onClick={connectGoogle}
                    >
                      Collega Google Drive
                    </button>
                  </div>
                  {loginWaiting && (
                    <p className="acc-hint">
                      In attesa dell'accesso nel browser…{' '}
                      {loginUrl && (
                        <a href={loginUrl} target="_blank" rel="noreferrer">
                          Apri la pagina di accesso di Google
                        </a>
                      )}
                    </p>
                  )}
                  {status.google.login === 'error' && <p className="error">{status.google.login_error}</p>}
                  {!status.phone && (
                    <p className="acc-hint">
                      L'accesso si completa su questo computer: usa Fumettario dal computer su cui è installato.
                    </p>
                  )}
                </>
              )}

              <details className="acc-details" hidden={status.phone}>
                <summary>Avanzate</summary>
                <div className="acc-stack">
                  {status.google.builtin && !status.google.custom && (
                    <p className="acc-hint">Stai usando l'ID client incorporato in Fumettario.</p>
                  )}
                  <p className="acc-hint">
                    Serve solo per usare un tuo progetto Google Cloud (gratuito, senza carta di credito).
                  </p>
                  <div className="acc-row">
                    <label htmlFor="cloud-client-id">ID client di Google</label>
                    <input
                      id="cloud-client-id"
                      className="acc-wide"
                      value={client.id}
                      placeholder={status.google.custom ? status.google.client_id : 'xxxx.apps.googleusercontent.com'}
                      onChange={(e) => setClient({ ...client, id: e.target.value })}
                    />
                  </div>
                  <div className="acc-row">
                    <label htmlFor="cloud-client-secret">Segreto del client (se richiesto)</label>
                    <input
                      id="cloud-client-secret"
                      className="acc-wide"
                      type="password"
                      autoComplete="off"
                      value={client.secret}
                      onChange={(e) => setClient({ ...client, secret: e.target.value })}
                    />
                  </div>
                  <div className="acc-line">
                    <button
                      type="button"
                      disabled={busy || running || !client.id.trim()}
                      onClick={() =>
                        act(async () => {
                          const data = await api.syncSetGoogleClient({ client_id: client.id, client_secret: client.secret })
                          setClient({ id: '', secret: '' })
                          return data
                        })
                      }
                    >
                      Salva l'ID client
                    </button>
                    {status.google.custom && (
                      <button type="button" disabled={busy || running} onClick={() => act(() => api.syncClearGoogleClient())}>
                        Rimuovi il mio ID client
                      </button>
                    )}
                  </div>
                </div>
              </details>
            </>
          )}

          {shown === 'folder' && (
            <>
              <div className="acc-row">
                <label htmlFor="cloud-folder">Cartella sincronizzata</label>
                <input
                  id="cloud-folder"
                  className="acc-wide"
                  value={folder}
                  placeholder="C:\Users\nome\OneDrive\Fumettario"
                  onChange={(e) => setFolder(e.target.value)}
                />
              </div>
              <div className="acc-line">
                <button type="button" disabled={busy || running || !folder.trim()} onClick={saveFolder}>
                  Usa questa cartella
                </button>
              </div>
              <p className="acc-hint">
                Indica una cartella che Dropbox, OneDrive, Google Drive o Syncthing tengono già allineata sui tuoi computer. Funziona
                solo fra computer.
              </p>
            </>
          )}
        </section>
      )}

      {status && ready && pending === null && (
        <section className="acc-section">
          <h3>Sincronizzazione</h3>
          <p className="acc-hint">
            Archivio: <strong>{status.library.name}</strong>
          </p>
          {needsChoice && libs.length > 0 && (
            <div className="acc-row">
              <label htmlFor="cloud-target">Questo archivio nel cloud</label>
              <select id="cloud-target" className="acc-wide" value={choice} onChange={(e) => setChoice(e.target.value)}>
                <option value="">Invia come nuova libreria</option>
                {libs.map((item) => (
                  <option key={item.library_id} value={item.library_id}>
                    {item.name || item.library_id.slice(0, 8)}
                  </option>
                ))}
              </select>
              <p className="acc-hint">Se scegli una libreria esistente, i dati dei due archivi vengono uniti.</p>
            </div>
          )}
          <div className="acc-line">
            <button type="button" disabled={busy || running || (needsChoice && !libsLoaded)} onClick={run}>
              Sincronizza ora
            </button>
            {running && !status.phone && (
              <button type="button" disabled={busy} onClick={() => act(() => api.syncCancel())}>
                Annulla
              </button>
            )}
          </div>
          {running && (
            <>
              <progress aria-label="Sincronizzazione in corso" />
              <p className="acc-hint" role="status">{job.message}</p>
            </>
          )}
          {job.state === 'error' && <p className="error">{job.error}</p>}
          {job.state === 'cancelled' && <p className="acc-hint">Sincronizzazione annullata.</p>}
          {lastRun && (
            <>
              <p className="acc-ok">Sincronizzazione completata.</p>
              <div className="acc-legend">
                {SUMMARY.map(([key, label]) => (
                  <div className="acc-legend-row" key={key}>
                    <span />
                    <span>{label}</span>
                    <strong>{lastRun.stats[key]}</strong>
                  </div>
                ))}
              </div>
              {lastRun.stats.full_resync && (
                <p className="acc-hint">Primo collegamento a questo cloud: sono stati scambiati tutti i dati.</p>
              )}
              {lastRun.stats.conflicts > 0 && (
                <p className="acc-hint">In caso di modifiche contemporanee è stata tenuta la più recente.</p>
              )}
              {lastRun.stats.missing_files > 0 && cleared === null && (
                <div className="acc-stack">
                  <p className="acc-warn">
                    <strong>{lastRun.stats.missing_files}</strong>
                    <span> immagini indicate nell'archivio non hanno più il file su questo computer.</span>
                  </p>
                  {missing === null ? (
                    <div className="acc-line">
                      <button type="button" disabled={busy || running} onClick={showMissing}>
                        Mostra quali
                      </button>
                    </div>
                  ) : (
                    <>
                      <ul className="acc-list">
                        {missing.map((item) => (
                          <li key={`${item.table}-${item.id}-${item.field}`}>
                            <strong>{item.series || item.title}</strong> {item.number} — {FIELD_LABELS[item.field]}
                          </li>
                        ))}
                      </ul>
                      {confirmClear ? (
                        <>
                          <p className="acc-hint">
                            Questo toglie soltanto l'indicazione dell'immagine mancante, anche sugli altri dispositivi: nessun file viene
                            cancellato.
                          </p>
                          <div className="acc-line">
                            <button type="button" disabled={busy || running} onClick={clearMissing}>
                              Sì, togli
                            </button>
                            <button type="button" onClick={() => setConfirmClear(false)}>
                              No
                            </button>
                          </div>
                        </>
                      ) : (
                        <div className="acc-line">
                          <button type="button" disabled={busy || running} onClick={() => setConfirmClear(true)}>
                            Togli i riferimenti
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
              {cleared !== null && (
                <p className="acc-hint">
                  <strong>{cleared}</strong>
                  <span> riferimenti tolti. Sincronizza per aggiornare anche gli altri dispositivi.</span>
                </p>
              )}
            </>
          )}
        </section>
      )}
    </>
  )
}
