// /api/lookup sul telefono: ISBN su Google Books e Open Library; per i periodici si usa il proprio catalogo.
// Se scaricato, si usa anche l'indice Grand Comics Database.
import { gcdDetails, gcdLookup } from './gcd.js'

const getJson = async (realFetch, url) => {
  try {
    const res = await realFetch(url, { signal: AbortSignal.timeout(6000) })
    return res.ok ? await res.json() : null
  } catch {
    return null
  }
}
const withSubtitle = (info) => (info.subtitle ? `${info.title}: ${info.subtitle}` : info.title)

async function googleBooks(realFetch, code) {
  const info = (await getJson(realFetch, `https://www.googleapis.com/books/v1/volumes?q=isbn:${code}&country=IT&maxResults=1`))?.items?.[0]?.volumeInfo
  if (!info?.title) return null
  const cover = info.imageLinks?.thumbnail ?? info.imageLinks?.smallThumbnail
  return { title: withSubtitle(info), authors: info.authors?.join(', ') ?? null, publisher: info.publisher ?? null, cover_url: cover?.replace('http://', 'https://') ?? null, source: 'Google Books' }
}

async function openLibrary(realFetch, code) {
  const info = await getJson(realFetch, `https://openlibrary.org/isbn/${code}.json`)
  if (!info?.title) return null
  const authors = []
  for (const ref of (info.authors ?? []).slice(0, 3)) {
    const name = (await getJson(realFetch, `https://openlibrary.org${ref.key}.json`))?.name
    if (name) authors.push(name)
  }
  const cover = info.covers?.find((c) => c > 0)
  return { title: withSubtitle(info), authors: authors.join(', ') || null, publisher: info.publishers?.join(', ') || null, cover_url: cover ? `https://covers.openlibrary.org/b/id/${cover}-L.jpg` : null, source: 'Open Library' }
}

export function registerLookupHandlers(router, { realFetch, gcd }) {
  router.add('GET', '/api/lookup', async ({ run, query }) => {
    const code = (query.get('barcode') ?? '').replace(/\D/g, '')
    // periodici: prefisso 977 (13 cifre) più un eventuale codice aggiuntivo di 2 o 5 cifre
    const periodical = code.startsWith('977') && [13, 15, 18].includes(code.length)
    if (!periodical && [10, 13].includes(code.length)) {
      const book = (await googleBooks(realFetch, code)) ?? (await openLibrary(realFetch, code))
      if (book) return { found: true, data: book }
    }
    const index = await gcdLookup(gcd, code).catch(() => null)
    let own = null
    if (periodical) {
      const known = await run(
        'SELECT s.title FROM issue i JOIN series s ON s.id = i.series_id WHERE i.barcode LIKE ? ORDER BY i.id DESC LIMIT 1',
        [`${code.slice(0, 13)}%`])
      own = known[0]?.[0] ?? null
    }
    if (index?.exact) {
      const details = await gcdDetails(gcd, index.issue_id).catch(() => null)
      return {
        found: true,
        data: {
          series_title: own ?? index.series_title, number: index.number || null, title: index.title || null, authors: null, cover_url: null,
          details, source: 'Grand Comics Database', url: `https://www.comics.org/issue/${index.issue_id}/`,
        },
      }
    }
    if (periodical || index) {
      const addon = periodical ? code.slice(13) : ''
      const number = addon.length === 5 ? Number(addon.slice(1)) : 0
      const suggested = index?.suggested_number ?? (number > 0 ? String(number) : null)
      return { found: false, periodical: { series_title: own ?? index?.series_title ?? null, suggested_number: suggested, verified: Boolean(index?.suggested_number) } }
    }
    return { found: false, data: null }
  })
}
