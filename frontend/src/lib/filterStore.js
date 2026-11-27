import { useSyncExternalStore } from 'react'

const KEY = 'fumettario.filter'
const listeners = new Set()

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null')
    if (saved && typeof saved === 'object') {
      return { enabled: Boolean(saved.enabled), filter: saved.filter ?? null }
    }
  } catch {
    // dati non leggibili: si riparte senza filtro
  }
  return { enabled: false, filter: null }
}

let state = load()

export function getFilterState() {
  return state
}

export function setFilterState(patch) {
  state = { ...state, ...patch }
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    // archivio del browser non disponibile: il filtro vale solo per questa sessione
  }
  listeners.forEach((listener) => listener())
}

const subscribe = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useFilterState() {
  return useSyncExternalStore(subscribe, getFilterState)
}