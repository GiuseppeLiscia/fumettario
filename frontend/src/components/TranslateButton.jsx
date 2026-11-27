import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'
import { useLanguage } from '../lib/i18n'
import { TranslationSettingsDialog } from './TranslationSettingsDialog'

const PREF_KEY = 'fumettario.translate'
const readPrefs = () => {
  try {
    return JSON.parse(localStorage.getItem(PREF_KEY) || '{}') || {}
  } catch {
    return {}
  }
}
const writePrefs = (prefs) => {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(prefs))
  } catch {
    // preferenza non salvata: resta valida per questa finestra
  }
}

// Pulsante «Traduci» accanto a un campo di testo esteso (trama, note).
// Il risultato non va in nessuna tabella: sostituisce o si aggiunge al testo del campo, se lo decidi tu.
// Senza `onApply` (pannello Dettagli) è in sola lettura: la traduzione si vede a parte e non cambia nulla.
export function TranslateButton({ text, onApply }) {
  const [open, setOpen] = useState(false)
  const empty = !String(text ?? '').trim()
  return (
    <>
      <button type="button" className="tr-btn" disabled={empty} onClick={() => setOpen(true)}
        title={empty ? 'Scrivi o incolla un testo da tradurre' : 'Traduci il testo con un servizio online'}>
        🌐 Traduci
      </button>
      {open && <TranslateDialog text={text} onApply={onApply} onClose={() => setOpen(false)} />}
    </>
  )
}

function TranslateDialog({ text, onApply, onClose }) {
  const canApply = typeof onApply === 'function'
  const { lang } = useLanguage()
  const prefs = readPrefs()
  const uiBase = lang.split('-')[0]
  const [languages, setLanguages] = useState([])
  const [settings, setSettings] = useState(null)
  const [source, setSource] = useState(prefs.source || 'auto')
  const [target, setTarget] = useState(prefs.target || (uiBase !== 'it' ? uiBase : 'en'))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState(null) // { text, detected_source }
  const [note, setNote] = useState('')
  const [showSettings, setShowSettings] = useState(false)

  useEffect(() => {
    let cancelled = false
    api.translateLanguages().then((d) => !cancelled && setLanguages(d.languages)).catch(() => {})
    api.translateSettings().then((d) => !cancelled && setSettings(d)).catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape' || showSettings) return
      e.stopPropagation() // chiude solo questa finestra, non quella sotto
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose, showSettings])

  const providerName = settings?.providers.find((p) => p.id === settings.provider)?.name ?? ''
  const needsKey = settings && settings.provider === 'deepl' && !settings.deepl_key_set
  const nameOf = (code) => languages.find((l) => l.code === code)?.name ?? code
  const sameLanguage = source !== 'auto' && source === target

  const run = async () => {
    setBusy(true)
    setError('')
    setNote('')
    setResult(null)
    try {
      const data = await api.translate({ text, source, target })
      setResult(data)
      writePrefs({ source, target })
    } catch (e) {
      setError(e.message || 'Traduzione non riuscita.')
    } finally {
      setBusy(false)
    }
  }

  const apply = (mode) => {
    onApply(mode === 'append' ? `${String(text).trimEnd()}\n\n${result.text}` : result.text)
    onClose()
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(result.text)
      setNote('Testo copiato negli appunti.')
    } catch {
      setNote('Non è stato possibile copiare: seleziona il testo e premi Ctrl+C.')
    }
  }

  return createPortal(
    <div className="modal-backdrop tr-over" role="presentation">
      <div className="modal translate-dialog" role="dialog" aria-modal="true" aria-label="Traduci il testo">
        <h2>Traduci il testo</h2>
        <p className="acc-hint">
          {providerName ? `Servizio online: ${providerName}. ` : ''}
          {canApply
            ? 'Il testo viene inviato al servizio via internet. Il risultato non viene salvato da solo: scegli tu se usarlo.'
            : 'Il testo viene inviato al servizio via internet. La traduzione serve solo per leggere: non modifica nulla.'}
        </p>
        {needsKey && <p className="acc-warn">DeepL richiede una chiave API: inseriscila in «Impostazioni traduzione».</p>}

        <div className="tr-langs">
          <div className="acc-row">
            <label htmlFor="tr-source">Lingua di origine</label>
            <select id="tr-source" value={source} onChange={(e) => setSource(e.target.value)}>
              <option value="auto">Rileva automaticamente</option>
              {languages.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
            </select>
          </div>
          <div className="acc-row">
            <label htmlFor="tr-target">Lingua di arrivo</label>
            <select id="tr-target" value={target} onChange={(e) => setTarget(e.target.value)}>
              {languages.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
            </select>
          </div>
          <button type="button" disabled={busy || sameLanguage || !languages.length} onClick={run}>Traduci</button>
        </div>
        <p className="acc-hint">Testo da tradurre: {String(text).length} caratteri.</p>
        {sameLanguage && <p className="error">Scegli due lingue diverse.</p>}
        {busy && <p className="acc-hint" id="tr-busy">Traduzione in corso…</p>}
        {error && <p className="error" id="tr-error">{error}</p>}

        {result && (
          <div className="tr-result">
            {result.detected_source && <p className="acc-hint">Lingua rilevata: {nameOf(result.detected_source)}</p>}
            <label htmlFor="tr-out" className="tr-out-label">Traduzione</label>
            <textarea id="tr-out" rows={9} value={result.text} readOnly={!canApply}
              onChange={(e) => setResult({ ...result, text: e.target.value })} />
            <div className="row">
              {canApply && <button type="button" onClick={() => apply('replace')}>Sostituisci il testo</button>}
              {canApply && <button type="button" onClick={() => apply('append')}>Aggiungi sotto</button>}
              <button type="button" onClick={copy}>Copia</button>
            </div>
            {note && <p className="acc-ok" id="tr-note">{note}</p>}
          </div>
        )}

        <div className="acc-foot">
          <button type="button" onClick={() => setShowSettings(true)}>Impostazioni traduzione…</button>
          <div className="row">
            <button type="button" onClick={onClose}>Chiudi</button>
          </div>
        </div>
        {showSettings && (
          <TranslationSettingsDialog onClose={() => setShowSettings(false)} onSaved={(saved) => setSettings(saved)} />
        )}
      </div>
    </div>,
    document.body,
  )
}