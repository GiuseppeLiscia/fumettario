// Traduzione dell'interfaccia. Il testo italiano originale è la chiave («Salva» → «Save»):
// i componenti non cambiano; il traduttore sostituisce i testi visibili e li ripristina tornando all'italiano.
// Le lingue sono file JSON nella cartella locales/ del progetto: aggiungendone uno compare nel menu.
import { useSyncExternalStore } from 'react'

export const SOURCE_LANGUAGE = 'it-IT'
const LANG_KEY = 'fumettario.lang'
const LIST_KEY = 'fumettario.i18n.languages'
const dictKey = (code) => `fumettario.i18n.${code}`
const MAX_MISSING = 2000

// ---------- Dizionario ----------

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Voci con {0}, {1}… = testi con parti variabili («Prestato a {0}»); le altre sono testi esatti
export function compileDictionary(strings) {
  const exact = new Map()
  const byPrefix = new Map() // primi due caratteri del testo fisso iniziale → modelli
  const open = [] // modelli che iniziano con una parte variabile (o con un solo carattere fisso)
  for (const [source, target] of Object.entries(strings || {})) {
    if (typeof target !== 'string' || target === '' || source.startsWith('_')) continue
    if (/\{\d+\}/.test(source)) {
      const parts = source.split(/\{\d+\}/)
      if (!parts.join('').trim()) continue // una voce fatta solo di parti variabili corrisponderebbe a qualsiasi testo
      const template = {
        target,
        re: new RegExp(`^${parts.map(escapeRegExp).join('(.+?)')}$`, 's'),
        labels: [...source.matchAll(/\{(\d+)\}/g)].map((m) => m[1]),
        weight: parts.join('').length,
      }
      if (parts[0].length >= 2) {
        const key = parts[0].slice(0, 2)
        if (!byPrefix.has(key)) byPrefix.set(key, [])
        byPrefix.get(key).push(template)
      } else {
        open.push(template)
      }
    } else {
      exact.set(source, target)
    }
  }
  const byWeight = (a, b) => b.weight - a.weight // vince il modello più specifico
  byPrefix.forEach((list) => list.sort(byWeight))
  open.sort(byWeight)
  return { exact, byPrefix, open }
}

export const EMPTY_DICTIONARY = compileDictionary({})

function firstMatch(list, core) {
  for (const t of list || []) {
    const m = t.re.exec(core)
    if (m) return { t, m }
  }
  return null
}

function lookup(dict, core) {
  const exact = dict.exact.get(core)
  if (exact !== undefined) return exact
  const a = firstMatch(dict.byPrefix.get(core.slice(0, 2)), core)
  const b = firstMatch(dict.open, core)
  const hit = a && b ? (a.t.weight >= b.t.weight ? a : b) : a || b
  if (!hit) return null
  // le parti variabili non si traducono mai: sono dati dell'utente (nome di un database, di una serie…)
  const values = {}
  hit.t.labels.forEach((label, i) => {
    values[label] = hit.m[i + 1]
  })
  return hit.t.target.replace(/\{(\d+)\}/g, (_, n) => values[n] ?? '')
}

// Traduce un testo mantenendo gli spazi iniziali e finali; se non c'è la traduzione lo restituisce uguale
export function translateText(dict, text) {
  const core = String(text).trim()
  if (!core) return text
  const hit = lookup(dict, core)
  if (hit === null) return text
  const start = text.indexOf(core)
  return text.slice(0, start) + hit + text.slice(start + core.length)
}
// Vero se il dizionario ha una voce per questo testo (anche se la traduzione è uguale all'originale)
export function isKnown(dict, text) {
  const core = String(text).trim()
  return core !== '' && lookup(dict, core) !== null
}

// Messaggi di confirm()/alert(): prima per intero, poi riga per riga
export function translateMessage(dict, message) {
  const whole = translateText(dict, message)
  if (whole !== message) return whole
  return String(message).split('\n').map((line) => translateText(dict, line)).join('\n')
}

// ---------- Traduttore dell'interfaccia (DOM) ----------

const ATTRS = ['placeholder', 'title', 'aria-label', 'alt']
const SKIP = 'script,style,textarea,code,pre,noscript,[translate="no"],.notranslate,[contenteditable="true"]'
const textState = new WeakMap() // nodo → { source, shown }
const attrState = new WeakMap() // elemento → Map(attr → { source, shown })

let dict = EMPTY_DICTIONARY
let active = false // false = lingua originale: i testi restano come sono
let observer = null
const missing = new Set()

const looksLikeText = (s) => /[A-Za-zÀ-ÿ]{3}/.test(s) && !/^[\d\s.,:/%€$£+#-]+$/.test(s)

function note(source) {
  if (active && missing.size < MAX_MISSING && looksLikeText(source)) missing.add(source.trim())
}

function processText(node) {
  if (node.parentElement?.closest(SKIP)) return
  const st = textState.get(node)
  const value = node.nodeValue
  const source = st && value === st.shown ? st.source : value // se è cambiato non da noi, è un testo nuovo
  const shown = active ? translateText(dict, source) : source
  if (shown !== value) node.nodeValue = shown
  textState.set(node, { source, shown })
  if (active && shown === source && !isKnown(dict, source)) note(source)
}

function processAttr(el, name) {
  if (el.closest(SKIP) && el.closest(SKIP) !== el) return
  const value = el.getAttribute(name)
  if (value === null) return
  let map = attrState.get(el)
  if (!map) attrState.set(el, (map = new Map()))
  const st = map.get(name)
  const source = st && value === st.shown ? st.source : value
  const shown = active ? translateText(dict, source) : source
  if (shown !== value) el.setAttribute(name, shown)
  map.set(name, { source, shown })
  if (active && shown === source && !isKnown(dict, source)) note(source)
}

function walk(root) {
  if (root.nodeType === Node.TEXT_NODE) return processText(root)
  if (root.nodeType !== Node.ELEMENT_NODE) return
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (n) =>
      n.nodeType === Node.ELEMENT_NODE && n.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  })
  const attrsOf = (el) => ATTRS.forEach((a) => el.hasAttribute(a) && processAttr(el, a))
  if (!root.matches(SKIP)) attrsOf(root)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) processText(n)
    else attrsOf(n)
  }
}

function onMutations(records) {
  for (const r of records) {
    if (r.type === 'characterData') processText(r.target)
    else if (r.type === 'attributes') processAttr(r.target, r.attributeName)
    else r.addedNodes.forEach(walk)
  }
}

function startObserver() {
  if (observer || typeof MutationObserver === 'undefined') return
  observer = new MutationObserver(onMutations)
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ATTRS,
  })
}

function stopObserver() {
  observer?.disconnect()
  observer = null
}

// Ricalcola tutta la pagina (cambio di lingua): i testi tradotti vengono ripristinati partendo dall'originale
export function retranslatePage() {
  if (typeof document === 'undefined' || !document.body) return
  missing.clear()
  if (observer) observer.takeRecords()
  walk(document.body)
  if (observer) observer.takeRecords() // le nostre modifiche non vanno rielaborate
}

// ---------- Stato: lingua attiva, elenco delle lingue ----------

const listeners = new Set()
let state = { lang: SOURCE_LANGUAGE, locale: SOURCE_LANGUAGE, languages: [], ready: false }

function setState(patch) {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}
const subscribe = (l) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
export const getLanguageState = () => state
export function useLanguage() {
  return useSyncExternalStore(subscribe, getLanguageState)
}
export const currentLocale = () => state.locale
export const tr = (text) => translateText(dict, text)
export const untranslated = () => [...missing].sort((a, b) => a.localeCompare(b, 'it'))

// ---------- Caricamento ----------

const readCache = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null')
  } catch {
    return null
  }
}
const writeCache = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // archivio del browser non disponibile: si riparte dalla rete
  }
}

async function getJson(url) {
  const res = await fetch(url, { credentials: 'same-origin' })
  if (!res.ok) throw new Error(`${res.status}`)
  return res.json()
}

function apply(code, data) {
  const isSource = code === SOURCE_LANGUAGE
  dict = isSource ? EMPTY_DICTIONARY : compileDictionary(data?.strings)
  active = !isSource
  if (typeof document !== 'undefined') {
    document.documentElement.lang = code.split('-')[0]
    if (active) startObserver()
    retranslatePage()
    if (!active) stopObserver()
  }
  setState({ lang: code, locale: data?.locale || code, ready: true })
}

// Dizionario di una lingua: subito dalla copia salvata, poi aggiornato dalla rete
async function loadDictionary(code) {
  if (code === SOURCE_LANGUAGE) return { data: null, fresh: Promise.resolve(null) }
  const cached = readCache(dictKey(code))
  const fresh = getJson(`/api/locales/${encodeURIComponent(code)}`).then((d) => {
    writeCache(dictKey(code), d)
    return d
  })
  if (cached) {
    fresh.catch(() => {})
    return { data: cached, fresh }
  }
  return { data: await fresh, fresh: Promise.resolve(null) }
}

async function activate(code) {
  const { data, fresh } = await loadDictionary(code)
  apply(code, data)
  // la copia salvata può essere vecchia: se il file è cambiato, si riapplica
  fresh.then((d) => d && JSON.stringify(d.strings) !== JSON.stringify(data?.strings) && state.lang === code && apply(code, d)).catch(() => {})
}

export async function loadLanguages() {
  try {
    const list = await getJson('/api/locales')
    writeCache(LIST_KEY, list)
    return list
  } catch {
    return readCache(LIST_KEY) || []
  }
}

const withSource = (list) =>
  list.some((l) => l.code === SOURCE_LANGUAGE)
    ? list
    : [{ code: SOURCE_LANGUAGE, name: 'Italiano', nativeName: 'Italiano', locale: 'it-IT', source: true, count: 0 }, ...list]

// All'avvio dell'app: usa la lingua ricordata da questo browser (senza attese), poi verifica l'elenco
export async function initI18n() {
  patchDialogs()
  const stored = (() => {
    try {
      return localStorage.getItem(LANG_KEY)
    } catch {
      return null
    }
  })()
  const languages = withSource(await loadLanguages())
  setState({ languages })
  const code = languages.some((l) => l.code === stored) ? stored : SOURCE_LANGUAGE
  try {
    await activate(code)
  } catch {
    apply(SOURCE_LANGUAGE, null) // file della lingua non raggiungibile: resta l'italiano
  }
}

// Scelta dal menu: si applica subito, si ricorda in questo browser e nel file di configurazione dell'utente
export async function setLanguage(code) {
  if (!state.languages.some((l) => l.code === code)) return false
  await activate(code)
  try {
    localStorage.setItem(LANG_KEY, code)
  } catch {
    // resta valida per questa sessione
  }
  fetch('/api/language', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ language: code }),
  }).catch(() => {})
  return true
}

// Dopo l'accesso: la lingua salvata sul server vale anche per gli altri dispositivi
export async function syncLanguageFromServer() {
  try {
    const { language } = await getJson('/api/language')
    if (language && language !== state.lang && state.languages.some((l) => l.code === language)) {
      await activate(language)
      try {
        localStorage.setItem(LANG_KEY, language)
      } catch {
        // resta valida per questa sessione
      }
    }
  } catch {
    // server non raggiungibile: si resta con la lingua attuale
  }
}

// ---------- confirm() e alert() ----------

let patched = false
function patchDialogs() {
  if (patched || typeof window === 'undefined') return
  patched = true
  for (const name of ['confirm', 'alert']) {
    const original = window[name].bind(window)
    window[name] = (message) => original(translateMessage(dict, String(message ?? '')))
  }
}

if (typeof window !== 'undefined') window.__i18nMissing = untranslated