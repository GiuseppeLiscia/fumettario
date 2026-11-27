import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'

// Impostazioni del servizio di traduzione. Le chiavi si scrivono qui ma non tornano mai al browser:
// si vede solo se una chiave è già salvata.
export function TranslationSettingsDialog({ onClose, onSaved }) {
  const [info, setInfo] = useState(null)
  const [form, setForm] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [test, setTest] = useState({ ok: null, text: '' })

  useEffect(() => {
    let cancelled = false
    api
      .translateSettings()
      .then((data) => {
        if (cancelled) return
        setInfo(data)
        setForm({
          provider: data.provider,
          mymemory_email: data.mymemory_email,
          libretranslate_url: data.libretranslate_url,
          deepl_key: '',
          libretranslate_key: '',
          clear_deepl: false,
          clear_libre: false,
        })
      })
      .catch((e) => !cancelled && setLoadError(e.message || 'Impostazioni non disponibili.'))
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.stopPropagation() // chiude solo questa finestra, non quella sotto
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }))

  // solo i campi cambiati: una chiave non digitata resta quella salvata
  const payload = () => {
    const body = { provider: form.provider, mymemory_email: form.mymemory_email, libretranslate_url: form.libretranslate_url }
    if (form.clear_deepl) body.deepl_key = ''
    else if (form.deepl_key.trim()) body.deepl_key = form.deepl_key.trim()
    if (form.clear_libre) body.libretranslate_key = ''
    else if (form.libretranslate_key.trim()) body.libretranslate_key = form.libretranslate_key.trim()
    return body
  }

  const save = async () => {
    setBusy(true)
    setError('')
    try {
      const saved = await api.saveTranslateSettings(payload())
      setInfo(saved)
      setForm((f) => ({ ...f, deepl_key: '', libretranslate_key: '', clear_deepl: false, clear_libre: false }))
      return saved
    } catch (e) {
      setError(e.message)
      return null
    } finally {
      setBusy(false)
    }
  }

  const saveAndClose = async () => {
    const saved = await save()
    if (saved) {
      onSaved?.(saved)
      onClose()
    }
  }

  const runTest = async () => {
    setTest({ ok: null, text: '' })
    const saved = await save()
    if (!saved) return
    setBusy(true)
    try {
      const result = await api.translateTest()
      setTest({ ok: true, text: result.text })
    } catch (e) {
      setTest({ ok: false, text: e.message })
    } finally {
      setBusy(false)
    }
  }

  const keyField = (id, label, isSet, value, clearKey, clear) => (
    <div className="acc-row">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="password" autoComplete="off" value={value} disabled={clear}
        placeholder={isSet ? 'Chiave già salvata: lascia vuoto per mantenerla' : ''}
        onChange={(e) => set(id === 'tr-deepl-key' ? 'deepl_key' : 'libretranslate_key', e.target.value)} />
      {isSet && (
        <label className="acc-check" htmlFor={`${id}-clear`}>
          <input id={`${id}-clear`} type="checkbox" checked={clear} onChange={(e) => set(clearKey, e.target.checked)} />
          <span>Rimuovi la chiave salvata</span>
        </label>
      )}
    </div>
  )

  return createPortal(
    <div className="modal-backdrop tr-over" role="presentation">
      <div className="modal tr-settings" role="dialog" aria-modal="true" aria-label="Impostazioni traduzione">
        <h2>Impostazioni traduzione</h2>
        {loadError && <p className="error">{loadError}</p>}
        {!form && !loadError && <p className="acc-hint">Caricamento…</p>}
        {form && (
          <div className="tr-body">
            <div className="acc-row">
              <label htmlFor="tr-provider">Servizio di traduzione</label>
              <select id="tr-provider" value={form.provider} onChange={(e) => set('provider', e.target.value)}>
                {info.providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>

            {form.provider === 'mymemory' && (
              <div className="acc-row">
                <label htmlFor="tr-email">Email (facoltativa)</label>
                <input id="tr-email" type="text" inputMode="email" value={form.mymemory_email} autoComplete="email"
                  onChange={(e) => set('mymemory_email', e.target.value)} />
                <p className="acc-hint">Gratuito e senza chiave, con un limite giornaliero di traduzioni. Indicando la tua email il limite è più alto.</p>
              </div>
            )}

            {form.provider === 'deepl' && (
              <>
                {keyField('tr-deepl-key', 'Chiave API DeepL', info.deepl_key_set, form.deepl_key, 'clear_deepl', form.clear_deepl)}
                <p className="acc-hint">Si ottiene gratis dal sito di DeepL (le chiavi gratuite finiscono con «:fx»).</p>
              </>
            )}

            {form.provider === 'libretranslate' && (
              <>
                <div className="acc-row">
                  <label htmlFor="tr-libre-url">Indirizzo del server LibreTranslate</label>
                  <input id="tr-libre-url" type="text" value={form.libretranslate_url}
                    onChange={(e) => set('libretranslate_url', e.target.value)} placeholder="http://localhost:5000" />
                </div>
                {keyField('tr-libre-key', 'Chiave API (se richiesta)', info.libretranslate_key_set, form.libretranslate_key, 'clear_libre', form.clear_libre)}
              </>
            )}

            <p className="acc-hint">
              Le chiavi restano sul tuo computer (nel file data\translation.json) e non vengono mai inviate al browser.
              Il testo da tradurre viene inviato al servizio scelto, quindi serve una connessione a internet.
            </p>

            <div className="tr-test">
              <button type="button" disabled={busy} onClick={runTest}>Prova la connessione</button>
              {test.ok === true && <p className="acc-ok" id="tr-test-ok">Funziona: «{test.text}»</p>}
              {test.ok === false && <p className="error" id="tr-test-error">{test.text}</p>}
            </div>
          </div>
        )}
        <div className="acc-foot">
          <span className="error" role="status">{error}</span>
          <div className="row">
            <button type="button" onClick={onClose}>Annulla</button>
            <button type="button" disabled={!form || busy} onClick={saveAndClose}>Salva</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}