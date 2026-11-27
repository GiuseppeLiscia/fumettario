import { useSyncExternalStore } from 'react'
import { isFolderEnabled } from './folders'
import { DEFAULT_COLUMNS, LIST_MODES, isColumnId } from './listColumns'

const KEY = 'fumettario.view'
const listeners = new Set()

// Temi del menu Visualizza → Tema
export const THEME_OPTIONS = [
  { id: 'light', label: 'Chiaro' },
  { id: 'dark', label: 'Scuro' },
]

// Disposizioni dei pannelli (Visualizza → Layout Schermo)
export const LAYOUT_OPTIONS = [
  { id: 'horizontal', label: 'Layout Orizzontale' },
  { id: 'vertical', label: 'Layout Verticale' },
]

// Prima scelta: lo stesso aspetto di sistema che l'utente vede già
const systemTheme = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches
    ? 'light'
    : 'dark'

// Applica il tema a tutta l'interfaccia: i colori di sistema (sfondi, testo, campi, barre di scorrimento)
// seguono la proprietà color-scheme della pagina
export function applyTheme(theme) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.style.colorScheme = theme
  root.dataset.theme = theme
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#242424' : '#ffffff')
}

function load() {
  const defaults = {
    folderBy: 'series',
    listMode: 'cards',
    listColumns: DEFAULT_COLUMNS,
    theme: systemTheme(),
    layout: 'horizontal',
    showFolders: true,
    showDetails: true,
  }
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null')
    if (saved && typeof saved === 'object') {
      const columns = Array.isArray(saved.listColumns) ? saved.listColumns.filter(isColumnId) : []
      return {
        folderBy: isFolderEnabled(saved.folderBy) ? saved.folderBy : defaults.folderBy,
        listMode: LIST_MODES.some((m) => m.id === saved.listMode) ? saved.listMode : defaults.listMode,
        listColumns: columns.length ? columns : defaults.listColumns,
        theme: THEME_OPTIONS.some((t) => t.id === saved.theme) ? saved.theme : defaults.theme,
        layout: LAYOUT_OPTIONS.some((l) => l.id === saved.layout) ? saved.layout : defaults.layout,
        showFolders: typeof saved.showFolders === 'boolean' ? saved.showFolders : defaults.showFolders,
        showDetails: typeof saved.showDetails === 'boolean' ? saved.showDetails : defaults.showDetails,
      }
    }
  } catch {
    // dati non leggibili: si riparte dalle impostazioni predefinite
  }
  return defaults
}

let state = load()
applyTheme(state.theme)

export function setViewState(patch) {
  state = { ...state, ...patch }
  if (patch.theme) applyTheme(state.theme)
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    // archivio del browser non disponibile: la scelta vale solo per questa sessione
  }
  listeners.forEach((listener) => listener())
}

const subscribe = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useViewState() {
  return useSyncExternalStore(subscribe, () => state)
}