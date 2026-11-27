import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'
import { PASSWORD_MIN, humanSize, initials, isValidEmail, passwordProblem, squareAvatar } from '../lib/accountUtils'
import { UsersPanel } from './UsersPanel'

const TABS = [
  ['profilo', 'Profilo Utente'],
  ['sicurezza', 'Sicurezza & Accesso'],
  ['cloud', 'Sincronizzazione & Cloud'],
]
const ROLES = [
  ['owner', 'Proprietario'],
  ['collector', 'Collezionista'],
  ['readonly', 'Sola Lettura'],
]
const STORAGE_PARTS = [
  ['database', 'Database', '#4f46e5'],
  ['covers', 'Copertine', '#f59e0b'],
  ['story_images', 'Immagini delle storie', '#10b981'],
  ['backups', 'Backup', '#8b8b9a'],
]
const EMPTY_PW = { current: '', next: '', confirm: '' }

export function AccountDialog({ onClose, onLogout, onSaved }) {
  const [tab, setTab] = useState('profilo')
  const [loaded, setLoaded] = useState(null) // dati salvati sul server
  const [form, setForm] = useState(null)
  const [avatar, setAvatar] = useState({ blob: null, preview: null, remove: false })
  const [pw, setPw] = useState(EMPTY_PW)
  const [pwState, setPwState] = useState({ busy: false, message: '', error: '' })
  const [storage, setStorage] = useState({ data: null, error: '', asked: false })
  const [loadError, setLoadError] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const fileRef = useRef(null)

  useEffect(() => {
    let cancelled = false
    api
      .account()
      .then((data) => {
        if (cancelled) return
        setLoaded(data)
        setForm({
          username: data.username,
          email: data.email ?? '',
          display_name: data.display_name ?? '',
          require_password: data.require_password,
          stay_logged_in: data.stay_logged_in,
        })
      })
      .catch((e) => {
        if (!cancelled) setLoadError(e.message || 'Impossibile leggere il profilo.')
      })
    return () => {
      cancelled = true
    }
  }, [])

  // lo spazio occupato si calcola solo quando si apre la scheda
  useEffect(() => {
    if (tab !== 'cloud' || storage.asked) return undefined
    let cancelled = false
    api
      .accountStorage()
      .then((data) => {
        if (!cancelled) setStorage({ data, error: '', asked: true })
      })
      .catch((e) => {
        if (!cancelled) setStorage({ data: null, error: e.message || 'Spazio occupato non disponibile.', asked: true })
      })
    return () => {
      cancelled = true
    }
  }, [tab, storage.asked])

  useEffect(() => () => avatar.preview && URL.revokeObjectURL(avatar.preview), [avatar.preview])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }))

  const usernameOk = form ? form.username.trim() !== '' : false
  const emailOk = form ? isValidEmail(form.email) : true
  const dirty =
    Boolean(form && loaded) &&
    (form.username !== loaded.username ||
      form.email.trim() !== (loaded.email ?? '') ||
      form.display_name.trim() !== (loaded.display_name ?? '') ||
      form.require_password !== loaded.require_password ||
      form.stay_logged_in !== loaded.stay_logged_in ||
      avatar.blob !== null ||
      avatar.remove)
  const pwTouched = pw.next !== '' || pw.confirm !== ''
  const pwIssue = passwordProblem(pw)

  const chooseImage = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError('')
    try {
      const blob = await squareAvatar(file)
      setAvatar({ blob, preview: URL.createObjectURL(blob), remove: false })
    } catch {
      setError("Il file scelto non è un'immagine valida.")
    }
  }
  const removeImage = () => setAvatar({ blob: null, preview: null, remove: true })

  const updatePassword = async () => {
    setPwState({ busy: true, message: '', error: '' })
    try {
      await api.changePassword({ current_password: pw.current, new_password: pw.next })
      setPw(EMPTY_PW)
      setPwState({ busy: false, message: 'Password aggiornata. Gli altri dispositivi dovranno accedere di nuovo.', error: '' })
    } catch (e) {
      setPwState({ busy: false, message: '', error: e.message })
    }
  }

  const save = async () => {
    if (pw.current || pw.next || pw.confirm) {
      setTab('sicurezza')
      setError('Hai compilato i campi della password: premi «Aggiorna Password» oppure svuotali.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const saved = await api.saveAccount({
        username: form.username,
        email: form.email,
        display_name: form.display_name,
        require_password: form.require_password,
        stay_logged_in: form.stay_logged_in,
      })
      if (avatar.blob) await api.uploadAvatar(avatar.blob)
      else if (avatar.remove) await api.deleteAvatar()
      onSaved?.({ usernameChanged: saved.username !== loaded.username })
      onClose()
    } catch (e) {
      setError(e.message)
      setSaving(false)
    }
  }

  const logout = () => {
    if (dirty && !window.confirm('Ci sono modifiche non salvate. Disconnettere comunque?')) return
    onClose()
    onLogout?.()
  }
  // la scheda «Utenti» serve solo al Proprietario
  const tabs = loaded?.role === 'owner' ? [...TABS, ['utenti', 'Utenti']] : TABS
  const shownAvatar = avatar.remove ? null : (avatar.preview ?? loaded?.avatar_url ?? null)
  const sizes = storage.data?.sizes
  const total = storage.data?.total ?? 0

  return createPortal(
    <div className="modal-backdrop" role="presentation">
      <div className="modal account" role="dialog" aria-modal="true" aria-label="Gestione Account">
        <h2>Gestione Account</h2>

        <div className="acc-tabs" role="tablist">
          {tabs.map(([id, label]) => (
            <button
              type="button"
              role="tab"
              key={id}
              aria-selected={id === tab}
              className={'acc-tab' + (id === tab ? ' active' : '')}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="acc-body" role="tabpanel">
          {loadError && <p className="error">{loadError}</p>}
          {!form && !loadError && <p className="acc-hint">Caricamento…</p>}

          {form && tab === 'profilo' && (
            <>
              <div className="acc-avatar">
                {shownAvatar ? (
                  <img className="acc-photo" src={shownAvatar} alt="Immagine del profilo" />
                ) : (
                  <span className="acc-photo acc-initials" aria-hidden="true">
                    {initials(form.display_name.trim() || form.username)}
                  </span>
                )}
                <div className="acc-avatar-actions">
                  <button type="button" onClick={() => fileRef.current?.click()}>Cambia immagine</button>
                  {shownAvatar && <button type="button" onClick={removeImage}>Rimuovi immagine</button>}
                  <input ref={fileRef} type="file" accept="image/*" hidden onChange={chooseImage} />
                  <p className="acc-hint">JPEG, PNG, WebP o GIF. Viene ritagliata al centro in un quadrato.</p>
                </div>
              </div>

              <div className="acc-row">
                <label htmlFor="acc-username">Nome Utente</label>
                <input id="acc-username" value={form.username} maxLength={40} autoComplete="username"
                  onChange={(e) => set('username', e.target.value)} />
                {!usernameOk && <p className="error">Indica un nome utente.</p>}
              </div>
              <div className="acc-row">
                <label htmlFor="acc-email">Email</label>
                <input id="acc-email" type="text" inputMode="email" value={form.email} autoComplete="email"
                  onChange={(e) => set('email', e.target.value)} />
                {!emailOk && <p className="error">Indirizzo email non valido.</p>}
              </div>
              <div className="acc-row">
                <label htmlFor="acc-name">Nome Completo / Nickname</label>
                <input id="acc-name" value={form.display_name} maxLength={60} placeholder="Facoltativo"
                  onChange={(e) => set('display_name', e.target.value)} />
              </div>
              <div className="acc-row">
                <label htmlFor="acc-role">Ruolo / Livello Account</label>
                <select id="acc-role" value={loaded?.role ?? 'owner'} disabled>
                  {ROLES.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
                </select>
                <p className="acc-hint">
                  {loaded?.role === 'owner'
                    ? 'Il Proprietario crea e gestisce gli altri account dalla scheda «Utenti».'
                    : 'Questo account ha le proprie raccolte: non vede quelle degli altri.'}
                </p>
              </div>
            </>
          )}

          {form && tab === 'sicurezza' && (
            <>
              <section className="acc-section">
                <h3>Modifica Password</h3>
                <div className="acc-row">
                  <label htmlFor="acc-pw-current">Password Attuale</label>
                  <input id="acc-pw-current" type="password" autoComplete="current-password" value={pw.current}
                    onChange={(e) => setPw((p) => ({ ...p, current: e.target.value }))} />
                </div>
                <div className="acc-row">
                  <label htmlFor="acc-pw-new">Nuova Password</label>
                  <input id="acc-pw-new" type="password" autoComplete="new-password" value={pw.next}
                    onChange={(e) => setPw((p) => ({ ...p, next: e.target.value }))} />
                  <p className="acc-hint">Almeno {PASSWORD_MIN} caratteri.</p>
                </div>
                <div className="acc-row">
                  <label htmlFor="acc-pw-confirm">Conferma Nuova Password</label>
                  <input id="acc-pw-confirm" type="password" autoComplete="new-password" value={pw.confirm}
                    onChange={(e) => setPw((p) => ({ ...p, confirm: e.target.value }))} />
                </div>
                {pwTouched && pwIssue && <p className="error" id="pw-issue">{pwIssue}</p>}
                {pwState.error && <p className="error" id="pw-error">{pwState.error}</p>}
                {pwState.message && <p className="acc-ok" id="pw-ok">{pwState.message}</p>}
                <div>
                  <button type="button" disabled={Boolean(pwIssue) || pwState.busy} onClick={updatePassword}>
                    Aggiorna Password
                  </button>
                </div>
              </section>

              <section className="acc-section">
                <h3>Opzioni di Accesso</h3>
                <div>
                  <label className="acc-check" htmlFor="acc-require">
                    <input id="acc-require" type="checkbox" checked={form.require_password}
                      onChange={(e) => set('require_password', e.target.checked)} />
                    <span>Richiedi password all'avvio di Fumettario</span>
                  </label>
                  {!form.require_password && (
                    <p className="acc-warn" id="require-warning">
                      Fumettario si aprirà senza password solo da questo computer; da altri dispositivi (telefono,
                      collegamenti da internet) la password resta obbligatoria. Se lo pubblichi online, lascia la
                      casella attiva.
                    </p>
                  )}
                </div>
                <div>
                  <label className="acc-check" htmlFor="acc-stay">
                    <input id="acc-stay" type="checkbox" checked={form.stay_logged_in}
                      onChange={(e) => set('stay_logged_in', e.target.checked)} />
                    <span>Rimani collegato su questo dispositivo</span>
                  </label>
                  <p className="acc-hint">
                    Spenta, l'accesso scade alla chiusura del browser e comunque dopo 12 ore. Vale dal prossimo accesso.
                  </p>
                </div>
              </section>
            </>
          )}

          {form && tab === 'cloud' && (
            <>
              <section className="acc-section">
                <h3>Stato del collegamento</h3>
                <p>
                  <span className="acc-badge" id="link-state">Account Locale</span>
                </p>
                <p className="acc-hint">I tuoi dati e le copertine restano su questo computer: nessun servizio cloud è collegato.</p>
              </section>

              <section className="acc-section">
                <h3>Spazio utilizzato</h3>
                {!storage.asked && <p className="acc-hint">Calcolo in corso…</p>}
                {storage.error && <p className="error">{storage.error}</p>}
                {sizes && (
                  <>
                    <p className="acc-hint">Archivio «{storage.data.database}»</p>
                    <div className="acc-meter" role="img" aria-label={`Spazio utilizzato: ${humanSize(total)}`}>
                      {STORAGE_PARTS.map(([key, , color]) =>
                        sizes[key] > 0 ? (
                          <span key={key} style={{ width: `${(sizes[key] / total) * 100}%`, background: color }} />
                        ) : null,
                      )}
                    </div>
                    <div className="acc-legend">
                      {STORAGE_PARTS.map(([key, label, color]) => (
                        <div className="acc-legend-row" key={key} data-part={key}>
                          <span className="acc-dot" style={{ background: color }} />
                          <span>{label}</span>
                          <strong>{humanSize(sizes[key])}</strong>
                        </div>
                      ))}
                      <div className="acc-legend-row acc-total" data-part="total">
                        <span />
                        <span>Totale</span>
                        <strong>{humanSize(total)}</strong>
                      </div>
                    </div>
                    <p className="acc-hint">Tutti gli archivi insieme: {humanSize(storage.data.all_libraries)}</p>
                  </>
                )}
              </section>

              <section className="acc-section">
                <h3>Cloud</h3>
                <button type="button" disabled title="Non ancora disponibile">Collega Account Cloud / Backup remoto</button>
                <p className="acc-hint">Non ancora disponibile: in preparazione. Per ora puoi usare i backup locali (Strumenti → Impostazioni).</p>
              </section>
            </>
          )}
        {form && tab === 'utenti' && loaded?.role === 'owner' && <UsersPanel />}
        </div>

        <div className="acc-foot">
          <span className="error" role="status">{error}</span>
          <div className="row">
            <button type="button" onClick={logout}>Disconnetti / Logout</button>
            <button type="button" onClick={onClose}>Annulla</button>
            <button type="button" disabled={!form || saving || !usernameOk || !emailOk} onClick={save}>Salva Modifiche</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}