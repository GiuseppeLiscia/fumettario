import { useEffect, useState } from 'react'
import { api } from '../api'
import { PASSWORD_MIN } from '../lib/accountUtils'

const ROLE_LABELS = { owner: 'Proprietario', collector: 'Collezionista', readonly: 'Sola Lettura' }
const EMPTY = { username: '', password: '' }

// Scheda «Utenti» di Gestione Account: la vede solo il Proprietario
export function UsersPanel() {
  const [users, setUsers] = useState(null)
  const [form, setForm] = useState(EMPTY)
  const [resetting, setResetting] = useState(null) // { id, password }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    let cancelled = false
    api
      .users()
      .then((data) => {
        if (!cancelled) setUsers(data)
      })
      .catch((e) => {
        if (!cancelled) setError(e.message || 'Impossibile leggere gli account.')
      })
    return () => {
      cancelled = true
    }
  }, [])

  const run = async (action, done) => {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await action()
      setUsers(await api.users())
      if (done) setMessage(done)
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  const create = () =>
    run(async () => {
      await api.createUser({ username: form.username, password: form.password })
      setForm(EMPTY)
    }, 'Account creato.')

  const resetPassword = () =>
    run(async () => {
      await api.resetUserPassword(resetting.id, resetting.password)
      setResetting(null)
    }, 'Password cambiata: la persona dovrà accedere di nuovo.')

  const remove = (user) => {
    const ok = window.confirm(
      `Eliminare l'account «${user.username}»? I suoi fumetti non si cancellano: la sua cartella viene messa da parte e non è più visibile in Fumettario.`,
    )
    if (ok) run(() => api.deleteUser(user.id), 'Account eliminato.')
  }

  const newOk = form.username.trim() !== '' && form.password.length >= PASSWORD_MIN
  const resetOk = resetting !== null && resetting.password.length >= PASSWORD_MIN

  return (
    <>
      <section className="acc-section">
        <h3>Account di questo Fumettario</h3>
        <p className="acc-hint">
          Ogni account ha le proprie raccolte, i propri backup e le proprie impostazioni: gli altri non vedono i tuoi fumetti.
        </p>
        {!users && !error && <p className="acc-hint">Caricamento…</p>}
        <ul className="usr-list">
          {users?.map((u) => (
            <li key={u.id} className="usr-item">
              <div className="usr-name">
                <strong translate="no">{u.display_name || u.username}</strong>
                {u.display_name && <span className="acc-hint" translate="no">{u.username}</span>}
                <span className="acc-badge">{ROLE_LABELS[u.role] ?? u.role}</span>
                {u.is_me && <span className="acc-hint">(tu)</span>}
              </div>
              {!u.is_me && (
                <div className="usr-actions">
                  <button type="button" disabled={busy} onClick={() => setResetting({ id: u.id, password: '' })}>
                    Reimposta password
                  </button>
                  <button type="button" disabled={busy} onClick={() => remove(u)}>Elimina</button>
                </div>
              )}
              {resetting?.id === u.id && (
                <div className="usr-reset">
                  <div className="acc-row">
                    <label htmlFor={`usr-reset-${u.id}`}>Nuova Password</label>
                    <input id={`usr-reset-${u.id}`} type="password" autoComplete="new-password" value={resetting.password}
                      onChange={(e) => setResetting({ id: u.id, password: e.target.value })} />
                  </div>
                  <button type="button" disabled={!resetOk || busy} onClick={resetPassword}>Salva</button>
                  <button type="button" disabled={busy} onClick={() => setResetting(null)}>Annulla</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="acc-section">
        <h3>Nuovo account</h3>
        <div className="acc-row">
          <label htmlFor="usr-new-name">Nome Utente</label>
          <input id="usr-new-name" value={form.username} maxLength={40} autoComplete="off"
            onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))} />
        </div>
        <div className="acc-row">
          <label htmlFor="usr-new-pw">Password</label>
          <input id="usr-new-pw" type="password" autoComplete="new-password" value={form.password}
            onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} />
          <p className="acc-hint">Almeno {PASSWORD_MIN} caratteri.</p>
        </div>
        <div>
          <button type="button" disabled={!newOk || busy} onClick={create}>Crea account</button>
        </div>
        {error && <p className="error">{error}</p>}
        {message && <p className="acc-ok" role="status">{message}</p>}
      </section>
    </>
  )
}