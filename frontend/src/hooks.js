import { useEffect, useState } from 'react'
import { api } from './api'

export function useIsWide() {
  const query = '(min-width: 1000px)'
  const [wide, setWide] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const m = window.matchMedia(query)
    const onChange = () => setWide(m.matches)
    m.addEventListener('change', onChange)
    return () => m.removeEventListener('change', onChange)
  }, [])
  return wide
}

export function useLists() {
  const [lists, setLists] = useState({})
  const load = () => api.lists().then(setLists).catch(() => {})
  useEffect(() => { load() }, [])

  const add = async (kind, name) => {
    const res = await api.addListItem(kind, name)
    await load()
    return res.name
  }

  const ensure = async (pairs) => {
    for (const [kind, value] of pairs) {
      if (!value) continue
      const known = (lists[kind] ?? []).some((v) => v.toLowerCase() === value.toLowerCase())
      if (!known) await api.addListItem(kind, value)
    }
  }

  return { lists, add, ensure }
}

export function useCreditSuggestions() {
  const [data, setData] = useState({ creators: [], characters: [] })
  useEffect(() => {
    api.creditSuggestions().then(setData).catch(() => {})
  }, [])
  return data
}
export function useFilePreview(file) {
  const [state, setState] = useState({ file: null, src: '' })
  useEffect(() => {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => setState({ file, src: String(reader.result) })
    reader.readAsDataURL(file)
    return () => {
      reader.onload = null
    }
  }, [file])
  return file && state.file === file ? state.src : ''
}

// Carica una risorsa legata all'albo selezionato (creatori, storie…)
const RESOURCES = {
  credits: {
    fetch: (id) => api.credits(id),
    empty: { creators: [], characters: [] },
  },
  stories: {
    fetch: (id) => api.stories(id),
    empty: [],
  },
}

// Carica i creatori ('credits') o le storie ('stories') dell'albo selezionato.
// `version` è un numero che cambia quando l'elenco viene ricaricato.
export function useIssueResource(issueId, kind, version) {
  const [state, setState] = useState({ issueId: null, data: null })

  useEffect(() => {
    if (!issueId) return
    let cancelled = false
    RESOURCES[kind]
      .fetch(issueId)
      .then((data) => {
        if (!cancelled) setState({ issueId, data })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [issueId, kind, version])

  return state.issueId === issueId && state.data ? state.data : RESOURCES[kind].empty
}