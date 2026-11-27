import { useSyncExternalStore } from 'react'
import { DATE_FORMATS } from './dateFormat'

const KEY = 'fumettario.settings'
const listeners = new Set()

export const DEFAULT_SETTINGS = {
  checkUpdates: true,
  doubleClick: 'edit',
  currency: 'EUR',
  dateFormat: 'DD/MM/YYYY',
  coverSize: 'medium',
  scanAutoLookup: true,
  scanBeep: false,
  hiddenDetail: [],
}
// Impostazioni del server (backup): devono coincidere con DEFAULTS di backup.py
export const SERVER_DEFAULTS = { backup_auto: true, backup_keep: 5 }

export const DOUBLE_CLICK_OPTIONS = [
  ['edit', 'Modifica'],
  ['details', 'Vista dettagli'],
  ['cover', 'Copertina'],
]
export const CURRENCY_OPTIONS = [
  ['EUR', '€ Euro'],
  ['USD', '$ Dollaro'],
  ['GBP', '£ Sterlina'],
]
export const COVER_SIZES = {
  small: { label: 'Piccole', min: 100 },
  medium: { label: 'Medie', min: 130 },
  large: { label: 'Grandi', min: 180 },
}

// Parti della vista dettaglio dell'albo che si possono nascondere (i nomi sono quelli delle etichette).
// Il modulo di aggiunta e modifica mostra sempre tutti i campi.
export const CUSTOM_DETAIL = [
  {
    group: 'Sezioni',
    items: ['Trama', 'Personaggi', 'Riconoscimenti', 'Albo', 'Dettagli personali', 'Valore', 'Storie'],
  },
  {
    group: 'Albo',
    items: ['Serie', 'Numero', 'Autori', 'Data', 'Casa editrice', 'Formato', 'Misure', 'TPB', 'Genere',
      'Pagine', 'Linguaggio', 'Colore', 'Prezzo copertina', 'Codice a barre'],
  },
  {
    group: 'Dettagli personali',
    items: ['Stato', 'Proprietario', 'Letto', 'Volte letto', 'Data lettura', 'Voto', 'Storage Box',
      'Condizione', 'Note'],
  },
  {
    group: 'Valore',
    items: ['Prezzo pagato', 'Valore stimato', 'Data acquisto'],
  },
]

const DETAIL_NAMES = CUSTOM_DETAIL.flatMap((g) => g.items)

// Rende valido qualunque contenuto salvato o ricevuto: valori sconosciuti tornano a quelli predefiniti
export function normalizeSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const bool = (k) => (typeof r[k] === 'boolean' ? r[k] : DEFAULT_SETTINGS[k])
  const pick = (k, allowed) => (allowed.includes(r[k]) ? r[k] : DEFAULT_SETTINGS[k])
  // sempre nell'ordine dell'elenco, senza doppioni e solo con voci conosciute
  const list = (k, allowed) => (Array.isArray(r[k]) ? allowed.filter((x) => r[k].includes(x)) : [])
  return {
    checkUpdates: bool('checkUpdates'),
    doubleClick: pick('doubleClick', DOUBLE_CLICK_OPTIONS.map((o) => o[0])),
    currency: pick('currency', CURRENCY_OPTIONS.map((o) => o[0])),
    dateFormat: pick('dateFormat', DATE_FORMATS.map((o) => o.id)),
    coverSize: pick('coverSize', Object.keys(COVER_SIZES)),
    scanAutoLookup: bool('scanAutoLookup'),
    scanBeep: bool('scanBeep'),
    hiddenDetail: list('hiddenDetail', DETAIL_NAMES),
  }
}

function load() {
  try {
    return normalizeSettings(JSON.parse(localStorage.getItem(KEY) || 'null'))
  } catch {
    return normalizeSettings(null)
  }
}

let state = load()

// Applica ciò che non dipende dai componenti: dimensione delle anteprime nella vista Copertine
export function applySettings(s = state) {
  if (typeof document === 'undefined') return
  document.documentElement.style.setProperty('--cover-min', `${COVER_SIZES[s.coverSize].min}px`)
}
applySettings()

export const getSettings = () => state

export function setSettings(next) {
  state = normalizeSettings({ ...state, ...next })
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    // archivio del browser non disponibile: le impostazioni valgono solo per questa sessione
  }
  applySettings()
  listeners.forEach((listener) => listener())
}

export const resetSettings = () => setSettings(DEFAULT_SETTINGS)

const subscribe = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export function useSettings() {
  return useSyncExternalStore(subscribe, getSettings)
}

// ---- usi nel resto dell'app ----
export const isDetailHidden = (name) => state.hiddenDetail.includes(name)

// Valuta predefinita per un albo nuovo (prezzo di copertina, d'acquisto e valore stimato)
export const withDefaultCurrency = (form, currency = state.currency) => ({
  ...form,
  coverCurrency: currency,
  priceCurrency: currency,
  valueCurrency: currency,
})