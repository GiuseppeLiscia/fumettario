import { useSyncExternalStore } from 'react'

// Comandi inviati dal menu in alto alla schermata della collezione
const COMMAND_EVENT = 'fumettario:command'

export function sendCommand(name) {
  window.dispatchEvent(new CustomEvent(COMMAND_EVENT, { detail: name }))
}

export function onCommand(handler) {
  const listener = (event) => handler(event.detail)
  window.addEventListener(COMMAND_EVENT, listener)
  return () => window.removeEventListener(COMMAND_EVENT, listener)
}

// Stato che la collezione comunica al menu (ad esempio se c'è un albo selezionato)
let state = { selectedCount: 0, rowCount: 0, collectionActive: false, canLend: false, canReturn: false }
const listeners = new Set()

export function setCommandState(next) {
  const merged = { ...state, ...next }
  if (Object.keys(merged).every((k) => merged[k] === state[k])) return
  state = merged
  listeners.forEach((listener) => listener())
}

const subscribe = (listener) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const getCommandState = () => state
const getSnapshot = getCommandState

export function useCommandState() {
  return useSyncExternalStore(subscribe, getSnapshot)
}