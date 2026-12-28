import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'
import { useIsWide } from '../hooks'
import { DATE_FORMATS, formatIsoDate } from '../lib/dateFormat'
import {
  COVER_SIZES,
  CURRENCY_OPTIONS,
  CUSTOM_DETAIL,
  DEFAULT_SETTINGS,
  DOUBLE_CLICK_OPTIONS,
  SERVER_DEFAULTS,
  getSettings,
  setSettings,
} from '../lib/settings'
import { playBeep } from '../lib/sound'
import { GcdIndexPanel } from './GcdIndexPanel'
import { LockSetting } from './LockSetting'

const TABS = [
  ['generale', 'Generale'],
  ['visualizzazione', 'Visualizzazione'],
  ['scansione', 'Scansione & Fonti Dati'],
  ['backup', 'Backup e Salvataggio'],
  ['campi', 'Campi Personalizzati'],
]

export function SettingsDialog({ onClose }) {
  const wide = useIsWide() // le opzioni solo per PC si mostrano nella versione per schermi larghi
  const [tab, setTab] = useState('generale')
  const [draft, setDraft] = useState(() => getSettings())
  const [server, setServer] = useState({ backup_auto: SERVER_DEFAULTS.backup_auto, backup_keep: String(SERVER_DEFAULTS.backup_keep) })
  const [info, setInfo] = useState(null) // percorsi e ultimo backup, dal server
  const [serverReady, setServerReady] = useState(false)
  const [serverError, setServerError] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [menuOpen, setMenuOpen] = useState(false) // indice a tendina (solo telefono)

  useEffect(() => {
    let cancelled = false
    api
      .settings()
      .then((data) => {
        if (cancelled) return
        setInfo(data)
        setServer({ backup_auto: data.backup_auto, backup_keep: String(data.backup_keep) })
        setServerReady(true)
      })
      .catch((e) => {
        if (!cancelled) setServerError(e.message || 'Impostazioni del server non disponibili.')
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const set = (key, value) => setDraft((d) => ({ ...d, [key]: value }))
  const toggleHidden = (key, name, visible) =>
    setDraft((d) => ({
      ...d,
      [key]: visible ? d[key].filter((x) => x !== name) : [...d[key], name],
    }))

  const keep = Number(server.backup_keep)
  const keepOk = server.backup_keep !== '' && Number.isInteger(keep) && keep >= 1 && keep <= 50

  const save = async () => {
    setSaving(true)
    setError('')
    try {
      if (serverReady) await api.saveSettings({ backup_auto: server.backup_auto, backup_keep: keep })
      setSettings(draft)
      onClose()
    } catch (e) {
      setError(e.message)
      setSaving(false)
    }
  }

  const reset = () => {
    setDraft({ ...DEFAULT_SETTINGS })
    setServer({ backup_auto: SERVER_DEFAULTS.backup_auto, backup_keep: String(SERVER_DEFAULTS.backup_keep) })
    setError('')
    setMessage('Valori predefiniti ripristinati: premi Salva per applicarli.')
  }

  const backupNow = async () => {
    setError('')
    setMessage('')
    try {
      const made = await api.backupNow()
      setInfo((i) => ({ ...i, last_backup: made }))
      setMessage(`Backup creato: ${made.name}`)
    } catch (e) {
      setError(e.message)
    }
  }

  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text)
      setMessage('Percorso copiato negli appunti.')
    } catch {
      setMessage('Non è stato possibile copiare: seleziona il percorso e premi Ctrl+C.')
    }
  }

  const check = (id, label, checked, onChange, hint) => (
    <div>
      <label className="set-check" htmlFor={id}>
        <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span>{label}</span>
      </label>
      {hint && <p className="set-hint">{hint}</p>}
    </div>
  )

  const select = (id, label, value, onChange, options, hint) => (
    <div className="set-row">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
      {hint && <p className="set-hint">{hint}</p>}
    </div>
  )

  const pathRow = (id, label, value) => (
    <div className="set-row">
      <label htmlFor={id}>{label}</label>
      <div className="set-path">
        <input id={id} readOnly value={value ?? (serverError ? 'Non disponibile' : 'Caricamento…')} />
        <button type="button" disabled={!value} onClick={() => copy(value)}>Copia</button>
      </div>
    </div>
  )

  const last = info?.last_backup
  const lastLabel = last
    ? `${formatIsoDate(last.created.slice(0, 10), draft.dateFormat)} ${last.created.slice(11, 16)} (${last.name})`
    : 'nessun backup ancora'

  return createPortal(
    <div className="modal-backdrop" role="presentation">
      <div className="modal settings" role="dialog" aria-modal="true" aria-label="Impostazioni">
        <h2>Impostazioni</h2>

        <div className="set-layout">
          <button
            type="button"
            className="set-picker"
            aria-expanded={menuOpen}
            aria-controls="set-list"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span>{TABS.find(([id]) => id === tab)?.[1]}</span>
            <span aria-hidden="true">▾</span>
          </button>
          <nav id="set-list" className={'set-list' + (menuOpen ? ' open' : '')} aria-label="Categorie">
            {TABS.map(([id, label]) => (
              <button
                type="button"
                key={id}
                className={'set-item' + (id === tab ? ' active' : '')}
                aria-current={id === tab ? 'true' : undefined}
                onClick={() => {
                  setTab(id)
                  setMenuOpen(false)
                }}
              >
                {label}
              </button>
            ))}
          </nav>

          <main className="set-main" onClick={() => setMenuOpen(false)}>
            {tab === 'generale' && (
              <>
                <h3>Generale</h3>
                {pathRow('set-data-dir', 'Percorso cartella dati e salvataggi', info?.data_dir)}
                {check('set-updates', "Controlla aggiornamenti all'avvio", draft.checkUpdates, (v) => set('checkUpdates', v),
                  "All'apertura del programma controlla se è disponibile una nuova versione dell'applicazione.")}
                {wide && select('set-dblclick', 'Azione al doppio click sul fumetto', draft.doubleClick, (v) => set('doubleClick', v),
                  DOUBLE_CLICK_OPTIONS)}
                <LockSetting />
              </>
            )}

            {tab === 'visualizzazione' && (
              <>
                <h3>Visualizzazione</h3>
                {select('set-currency', 'Valuta predefinita', draft.currency, (v) => set('currency', v), CURRENCY_OPTIONS,
                  'Valuta proposta per i prezzi di un fumetto nuovo.')}
                {select('set-date', 'Formato data', draft.dateFormat, (v) => set('dateFormat', v),
                  DATE_FORMATS.map((f) => [f.id, f.label]))}
                {wide && select('set-cover', 'Dimensione anteprima copertine nella vista a griglia', draft.coverSize, (v) => set('coverSize', v),
                  Object.entries(COVER_SIZES).map(([id, s]) => [id, s.label]), 'Vale per la vista Copertine.')}
              </>
            )}

            {tab === 'scansione' && (
              <>
                <h3>Scansione &amp; Fonti Dati</h3>
                {check('set-lookup', 'Scarica automaticamente informazioni e copertine da internet tramite Barcode',
                  draft.scanAutoLookup, (v) => set('scanAutoLookup', v),
                  'Dopo una scansione con la fotocamera. Con la casella spenta il codice viene solo inserito e i dati si scaricano con il pulsante di ricerca accanto al codice.')}
                <div>
                  {check('set-beep', 'Riproduci un suono (Beep) alla scansione di un codice a barre', draft.scanBeep, (v) => set('scanBeep', v))}
                  <button type="button" className="set-test" onClick={playBeep}>Prova il suono</button>
                </div>
                <GcdIndexPanel />
              </>
            )}

            {tab === 'backup' && (
              <>
                <h3>Backup e Salvataggio</h3>
                {serverError && <p className="error">Le impostazioni dei backup non sono disponibili: {serverError}</p>}
                {pathRow('set-backup-dir', 'Cartella dei backup', info?.backups_dir)}
                <div>
                  <label className="set-check" htmlFor="set-backup-auto">
                    <input id="set-backup-auto" type="checkbox" disabled={!serverReady} checked={server.backup_auto}
                      onChange={(e) => setServer((s) => ({ ...s, backup_auto: e.target.checked }))} />
                    <span>Esegui backup automatico del database alla chiusura</span>
                  </label>
                  <p className="set-hint">Il backup si crea quando chiudi la pagina del programma, solo se il database è cambiato dall'ultimo backup.</p>
                </div>
                <div className="set-row">
                  <label htmlFor="set-backup-keep">Conserva gli ultimi N backup</label>
                  <input id="set-backup-keep" type="number" min="1" max="50" step="1" disabled={!serverReady}
                    value={server.backup_keep} onChange={(e) => setServer((s) => ({ ...s, backup_keep: e.target.value }))} />
                  {!keepOk && <p className="error">Indica un numero intero da 1 a 50.</p>}
                </div>
                <div>
                  <button type="button" disabled={!serverReady} onClick={backupNow}>Esegui backup adesso</button>
                  <p className="set-hint" id="last-backup">Ultimo backup: {lastLabel}</p>
                </div>
              </>
            )}

            {tab === 'campi' && (
              <>
                <h3>Campi Personalizzati</h3>
                <p className="set-hint">
                  Scegli che cosa mostrare nella vista dettaglio dell'albo. I dati delle voci nascoste non vengono
                  cancellati e il modulo di aggiunta e modifica mostra sempre tutti i campi.
                </p>
                {CUSTOM_DETAIL.map((g) => (
                  <div className="set-row" key={g.group}>
                    <span className="set-label">{g.group}</span>
                    <div className="set-groups">
                      {g.items.map((name) => (
                        <label className="set-check" key={name}>
                          <input type="checkbox" checked={!draft.hiddenDetail.includes(name)}
                            onChange={(e) => toggleHidden('hiddenDetail', name, e.target.checked)} />
                          <span>{name}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </>
            )}
          </main>
        </div>

        <div className="set-foot">
          <span className={error ? 'error' : 'set-msg'} role="status">{error || message}</span>
          <div className="row">
            <button type="button" onClick={reset}>Ripristina Predefiniti</button>
            <button type="button" onClick={onClose}>Annulla</button>
            <button type="button" disabled={saving || !keepOk} onClick={save}>Salva</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}