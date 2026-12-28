import { useEffect, useState } from 'react'

async function call(options) {
  const res = await fetch('/api/lock', options)
  const data = await res.json()
  if (!res.ok) throw new Error(data.detail)
  return data
}

// Blocco dell'app: esiste solo sul telefono (sul computer la chiamata non c'è e non si mostra nulla)
export function LockSetting() {
  const [lock, setLock] = useState(null)
  const [message, setMessage] = useState('')

  useEffect(() => {
    call().then((data) => setLock(typeof data.enabled === 'boolean' ? data : null), () => {})
  }, [])

  if (!lock) return null

  const change = (e) => {
    setMessage('')
    call({ method: 'PUT', body: JSON.stringify({ enabled: e.target.checked }) }).then(setLock, (error) => setMessage(error.message))
  }

  return (
    <section className="acc-section">
      <h3>Blocco dell’app</h3>
      <label>
        <input type="checkbox" checked={lock.enabled} disabled={!lock.available} onChange={change} /> Chiedi impronta o codice del telefono
      </label>
      {!lock.available && <p className="acc-hint">Imposta prima un blocco schermo nelle impostazioni del telefono.</p>}
      {message && <p className="error">{message}</p>}
    </section>
  )
}
