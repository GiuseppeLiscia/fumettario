// Sostituisce fetch per gli indirizzi /api: la richiesta viene risolta dal database del telefono.
// Tutto il resto (indirizzi esterni) passa al fetch vero.
import { registerCoverHandlers } from './covers.js'
import { registerGalleryHandlers } from './gallery.js'
import { registerGcdHandlers } from './gcd.js'
import { registerFilterHandlers } from './filters.js'
import { registerHandlers } from './handlers.js'
import { registerLookupHandlers } from './lookup.js'
import { registerListManagerHandlers } from './lists.js'
import { registerLoanHandlers } from './loans.js'
import { registerStatisticsHandlers } from './statistics.js'
import { registerExportHandlers } from './export.js'
import { registerPrintHandlers } from './print.js'
import { registerImportHandlers } from './import.js'
import { registerIssueHandlers } from './issues.js'
import { registerSyncHandlers } from './sync.js'
import { HttpError, createRouter } from './router.js'

export function createLocalFetch({ run, locales, store, realFetch, onMissing = () => {}, transaction = (fn) => fn(run), cloud = null, images = null, gcd = null, lock = null }) {
  const router = createRouter()
  registerFilterHandlers(router) // prima degli altri: sostituisce la ricerca semplice
  registerHandlers(router, { store, locales })
  registerIssueHandlers(router, { transaction })
  registerLookupHandlers(router, { realFetch, gcd })
  registerGcdHandlers(router, { gcd })
  registerLoanHandlers(router)
  registerImportHandlers(router, { transaction })
  registerPrintHandlers(router, { store })
  registerExportHandlers(router)
  registerStatisticsHandlers(router)
  registerListManagerHandlers(router, { transaction })
  if (lock) {
    router.add('GET', '/api/lock', async () => lock.status())
    router.add('PUT', '/api/lock', async ({ body }) => lock.setEnabled({ enabled: Boolean(body.enabled) }).catch((error) => {
      throw new HttpError(400, error.message)
    }))
  }
  registerGalleryHandlers(router, { files: images })
  registerCoverHandlers(router, { store, files: images, gcd })
  const syncing = cloud ? registerSyncHandlers(router, { store, cloud }) : () => false
  const json = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json' },
  })

  return async function localFetch(input, init = {}) {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = new URL(raw, 'http://telefono.local')
    if (!url.pathname.startsWith('/api/')) return realFetch(input, init)
    const method = (init.method ?? (typeof input === 'object' ? input.method : null) ?? 'GET').toUpperCase()
    const match = router.match(method, url.pathname)
    if (!match) {
      onMissing(`${method} ${url.pathname}`)
      return json(404, { detail: 'Non ancora disponibile sul telefono' })
    }
    // durante la sincronizzazione il database è impegnato: niente scritture dall'interfaccia
    if (method !== 'GET' && syncing() && !url.pathname.startsWith('/api/sync/')) return json(409, { detail: 'Sincronizzazione in corso: riprova fra poco' })
    try {
      let body
      if (typeof init.body === 'string' && init.body) body = JSON.parse(init.body)
      else if (init.body instanceof Blob && /\/(cover|images|import)$/.test(url.pathname)) body = init.body // foto di copertina
      else if (init.body) throw new HttpError(400, 'I file non si possono ancora caricare dal telefono')
      return json(200, await match.handler({ run, query: url.searchParams, params: match.params, body }))
    } catch (error) {
      if (error instanceof HttpError) return json(error.status, { detail: error.detail })
      onMissing(`ERRORE ${method} ${url.pathname}: ${error.message ?? error}`) // l'interfaccia spesso nasconde gli errori
      return json(500, { detail: `Errore sul telefono: ${error.message ?? error}` })
    }
  }
}
