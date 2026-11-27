import { useEffect, useState } from 'react'
import { api, setUnauthorizedHandler } from './api'
import { AddForm } from './components/AddForm'
import { Collection } from './components/Collection'
import { CollectionDesktop } from './components/CollectionDesktop'
import { useIsWide } from './hooks'
import { MenuBar } from './components/MenuBar'
import { MobileMenu } from './components/MobileMenu'
import { AddDialog } from './components/AddDialog'
import { sendCommand } from './lib/commands'
import { getSettings, useSettings } from './lib/settings'
import { syncLanguageFromServer } from './lib/i18n'

export default function App() {
  const [auth, setAuth] = useState(null) // null = sto caricando

  const refresh = () => api.authStatus().then(setAuth)

  useEffect(() => {
    setUnauthorizedHandler(() => setAuth((a) => ({ ...a, username: null })))
    refresh()
  }, [])

  const logout = async () => {
    await api.logout()
    refresh()
  }

  if (!auth) return <p className="app">Caricamento…</p>
  if (!auth.username) return <AuthForm setup={auth.setup_needed} onDone={refresh} />
  return <Main username={auth.username} onLogout={logout} />
}

function AuthForm({ setup, onDone }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')

  const submit = async (e) => {
    e.preventDefault()
    try {
      await (setup ? api.setup : api.login)({ username, password })
      onDone()
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <div className="app">
      <h1>Fumettario</h1>
      <form onSubmit={submit}>
        <h2>{setup ? 'Crea il tuo account' : 'Accedi'}</h2>
        <label>Nome utente
          <input
            required
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label>Password
          <input
            required
            type="password"
            minLength={setup ? 8 : undefined}
            autoComplete={setup ? 'new-password' : 'current-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button type="submit">{setup ? 'Crea account' : 'Entra'}</button>
      </form>
    </div>
    
  )
}

function Main({ username, onLogout }) {

  const [tab, setTab] = useState('collezione')
  const wide = useIsWide()
  const [adding, setAdding] = useState(false)
    useSettings() // l'interfaccia si aggiorna quando cambiano le impostazioni
    useEffect(() => {
      syncLanguageFromServer()
    }, [])
  // all'avvio: controllo aggiornamenti dell'applicazione
  useEffect(() => {
    if (getSettings().checkUpdates) {
      navigator.serviceWorker?.getRegistration().then((r) => r?.update()).catch(() => {})
    }
  }, [])

  // alla chiusura della pagina: backup automatico (il server decide se serve)
  useEffect(() => {
    const onHide = () => navigator.sendBeacon?.('/api/backups/auto')
    window.addEventListener('pagehide', onHide)
    return () => window.removeEventListener('pagehide', onHide)
  }, [])
  return (
    <>
      {wide && <MenuBar onLogout={onLogout} onAddComic={() => setAdding(true)} />}
      <div
        className={
          'app' +
          (wide && tab === 'collezione' ? ' wide' : '') +
          (wide && tab === 'aggiungi' ? ' form-wide' : '')
        }
      >
        <header>
          <h1>Fumettario</h1>
          {wide ? (
            <span>
              {username} <button onClick={onLogout}>Esci</button>
            </span>
          ) : (
            <MobileMenu username={username} onLogout={onLogout} onAddComic={() => setTab('aggiungi')} />
          )}
        </header>
        {tab === 'collezione' && (wide ? <CollectionDesktop /> : <Collection />)}
        {tab === 'aggiungi' && <AddForm onDone={() => setTab('collezione')} />}
        <footer className="site-credits">
          Alcuni dati provengono dal Grand Comics Database™ (
          <a href="https://www.comics.org" target="_blank" rel="noreferrer">comics.org</a>
          ), licenza CC BY-SA 4.0.
        </footer>
      </div>
      {adding && (
        <AddDialog
          onDone={() => {
            setAdding(false)
            sendCommand('refresh')
          }}
        />
      )}
    </>
  )
}
