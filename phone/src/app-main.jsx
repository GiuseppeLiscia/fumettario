// L'interfaccia vera di Fumettario (la stessa del PC) dentro l'app del telefono.
// Le chiamate /api non vanno a un server: le risolve il livello locale (frontend/src/localApi) sul database del telefono.
import '../../frontend/src/index.css'
import { App as CapacitorApp } from '@capacitor/app'
import { registerPlugin } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from '../../frontend/src/App.jsx'
import { initI18n } from '../../frontend/src/lib/i18n'
import { createLocalFetch } from '../../frontend/src/localApi/index.js'
import { setImageResolver } from '../../frontend/src/localApi/serialize.js'
import { closeTopLayer } from './back.js'
import { openPhoneDb } from './sqlite-db.js'
import { openThumbFiles } from './thumb-files.js'
import { showWelcome } from './welcome.js'
import { uuid4 } from '../../frontend/src/sync/util.js'

const googleAuth = registerPlugin('GoogleAuth')
const gcdIndex = registerPlugin('GcdIndex')
const appLock = registerPlugin('AppLock')
const printer = registerPlugin('Printer')

// le immagini vanno dentro la pagina: la stampa non può leggere i file dell'app
window.fumettarioPrint = async (doc) => {
  for (const img of doc.images) {
    if (!img.naturalWidth || img.src.startsWith('data:')) continue
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    canvas.getContext('2d').drawImage(img, 0, 0)
    try {
      img.src = canvas.toDataURL('image/jpeg', 0.85)
    } catch {
      // immagine di un altro sito: resta com'è
    }
  }
  await printer.print({ html: `<!doctype html>${doc.documentElement.outerHTML}` })
}

window.fumettarioSaveFile = async (name, text) => {
  const path = name.replace(/[\\/:*?"<>|]/g, '_')
  const { uri } = await Filesystem.writeFile({ path, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 })
  try {
    await Share.share({ title: path, files: [uri] })
  } catch (error) {
    if (!/cancel/i.test(error.message)) throw error
  }
}
// stesso nome di dispositivo della pagina strumenti
function deviceId() {
  let id = localStorage.getItem('deviceId')
  if (!id) {
    id = `TEL-${uuid4().slice(0, 6)}`
    localStorage.setItem('deviceId', id)
  }
  return id
}

// i file delle lingue (stessa cartella locales/ del programma per PC): il codice è il nome del file con il trattino
const files = import.meta.glob('../../locales/*.json', { eager: true, import: 'default' })
const locales = Object.fromEntries(
  Object.entries(files).map(([path, data]) => [path.split('/').pop().replace('.json', '').replace('_', '-'), data]),
)

const PREFIX = 'fumettario.phone.'
const store = {
  get: (key) => localStorage.getItem(PREFIX + key),
  set: (key, value) => localStorage.setItem(PREFIX + key, value),
}

// le chiamate che il livello locale non sa ancora gestire si ricordano: la pagina degli strumenti le elenca
function rememberMissing(call) {
  const known = JSON.parse(store.get('missing') ?? '[]')
  if (!known.includes(call)) store.set('missing', JSON.stringify([...known, call]))
}

async function start() {
  const db = await openPhoneDb('fumettario')
  // copertine: le miniature scaricate sul telefono prendono il posto degli indirizzi dell'albo
  const thumbs = await openThumbFiles().catch(() => null)
  if (thumbs) setImageResolver((hash) => thumbs.url(hash))
  const cloud = thumbs && { db, files: thumbs, deviceId, authorize: async (options) => (await googleAuth.authorize(options)).accessToken }
  // telefono mai sincronizzato e senza albi: schermata di benvenuto
  const has = await db.run("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'issue'")
  const ready = has[0][0]
    && (store.get('collection') || (await db.run('SELECT count(*) FROM issue'))[0][0]
      || (await db.run("SELECT value FROM sync_meta WHERE key = 'cloud_id'").catch(() => [])).length)
  if (!ready) {
    if (!cloud) throw new Error('Memoria delle immagini non disponibile')
    showWelcome({ ...cloud, store })
    return
  }
  window.fetch = createLocalFetch({ lock: appLock, gcd: gcdIndex, cloud, images: thumbs, run: db.run, transaction: db.transaction, locales, store, realFetch: window.fetch.bind(window), onMissing: rememberMissing })
  await initI18n().catch(() => {})
  // tasto indietro: chiude finestra, menu o dettaglio; se non c'è nulla da chiudere l'app va in secondo piano
  CapacitorApp.addListener('backButton', () => {
    const escape = () => new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    if (!closeTopLayer(document, escape)) CapacitorApp.minimizeApp()
  })
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

start().catch((error) => {
  document.getElementById('root').textContent = `Errore all'avvio: ${error.message ?? error}`
})
