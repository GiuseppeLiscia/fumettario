// Modelli di stampa sul telefono (come print_templates.py), conservati nella memoria dell'app.
import { HttpError } from './router.js'

const KEY = 'printTemplates'

export function registerPrintHandlers(router, { store }) {
  const load = () => JSON.parse(store.get(KEY) || '[]')
  const save = (list) => {
    store.set(KEY, JSON.stringify(list))
    return list
  }
  router.add('GET', '/api/print/templates', async () => load())
  router.add('POST', '/api/print/templates', async ({ body }) => {
    const name = String(body.name ?? '').split(/\s+/).filter(Boolean).join(' ')
    if (!name || name.length > 60) throw new HttpError(400, 'Indica un nome per il modello (massimo 60 caratteri)')
    if (!['list', 'thumbs'].includes(body.settings?.kind)) throw new HttpError(400, 'Impostazioni di stampa non valide')
    const settings = { ...body.settings }
    delete settings.scope // cosa stampare non fa parte del modello
    const list = load()
    const old = list.find((t) => t.name.toLowerCase() === name.toLowerCase())
    const entry = { id: old?.id ?? Math.random().toString(16).slice(2, 14), name, settings, saved_at: new Date().toISOString() }
    return save([...list.filter((t) => t !== old), entry].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase(), 'it')))
  })
  router.add('DELETE', '/api/print/templates/:id', async ({ params }) => {
    const list = load()
    const kept = list.filter((t) => t.id !== params.id)
    if (kept.length === list.length) throw new HttpError(404, 'Modello non trovato')
    return save(kept)
  })
}
