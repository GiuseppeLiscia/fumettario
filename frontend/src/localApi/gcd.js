// Indice Grand Comics Database sul telefono: stesse rotte e stessa ricerca del server (gcd_index.py, gcd_download.py).
import { HttpError } from './router.js'

const MANIFEST = 'https://github.com/GiuseppeLiscia/fumettario/releases/download/gcd-index/gcd-index.json'

// dati completi dell'albo, se l'indice completo è installato e lo contiene
export async function gcdDetails(gcd, issueId) {
  const { rows } = await gcd.query({ db: 'full', sql: 'SELECT data FROM details WHERE issue_id = ?', arg: String(issueId) })
  return rows[0] ? JSON.parse(rows[0][0]) : null
}

export async function gcdLookup(gcd, code) {
  if (!gcd || ![12, 13, 14, 15, 17, 18].includes(code.length)) return null
  const query = async (sql, arg) => (await gcd.query({ sql, arg })).rows
  const [row] = await query('SELECT issue_id, series_name, number, title FROM barcodes WHERE barcode = ? LIMIT 1', code)
  if (row) return { exact: true, issue_id: row[0], series_title: row[1], number: row[2], title: row[3] }
  const addonLength = code.length >= 17 ? 5 : code.length >= 14 ? 2 : 0
  if (!addonLength) return null
  const rows = await query('SELECT series_name, number, addon FROM barcodes WHERE base = ? LIMIT 300', code.slice(0, -addonLength))
  if (!rows.length) return null
  const counts = new Map()
  for (const [title] of rows) counts.set(title, (counts.get(title) ?? 0) + 1)
  const title = [...counts].sort((a, b) => b[1] - a[1])[0][0]
  const same = rows.filter((r) => r[0] === title)
  const matching = same.filter(([, number, addon]) => addon.length === 5 && parseInt(number, 10) === Number(addon.slice(1))).length
  const verified = same.length >= 3 && matching / same.length >= 0.8
  const value = addonLength === 5 ? Number(code.slice(-4)) : 0
  return { exact: false, series_title: title, verified, suggested_number: verified && value > 0 ? String(value) : null }
}

export function registerGcdHandlers(router, { gcd }) {
  let latest = null

  const status = async () => {
    const info = gcd ? await gcd.info() : { installed: false, size: 0, state: 'idle', error: '', progress: 0 }
    return {
      ...info,
      version: info.version ?? null,
      available: latest,
      update: Boolean(latest) && latest !== info.version,
      configured: Boolean(gcd),
      can_manage: true,
    }
  }
  const manifest = async (url = MANIFEST, kind = 'gcd-barcode-index') => {
    let data
    try {
      data = JSON.parse((await gcd.fetchText({ url })).text)
    } catch (error) {
      throw new HttpError(502, error.message ?? 'Informazioni sull’indice non valide')
    }
    const hashes = [data.sha256, data.sha256_gz].every((h) => /^[0-9a-f]{64}$/.test(h))
    if (data.kind !== kind || data.format !== 1 || !hashes || /[/\\]/.test(data.file)) {
      throw new HttpError(502, 'Le informazioni sull’indice non sono valide.')
    }
    if (url === MANIFEST) latest = data.version
    return data
  }

  router.add('GET', '/api/gcd/status', status)
  router.add('POST', '/api/gcd/check', async () => {
    await manifest()
    return status()
  })
  router.add('POST', '/api/gcd/download', async () => {
    const m = await manifest()
    const entry = (x) => ({ url: new URL(x.file, MANIFEST).href, size: x.size, sizeGz: x.size_gz, sha256: x.sha256, sha256Gz: x.sha256_gz })
    // l'indice completo è facoltativo: se non è pubblicato si scarica solo quello leggero
    const full = await manifest(new URL('gcd-full.json', MANIFEST).href, 'gcd-full-index').catch(() => null)
    await gcd.download({ ...entry(m), version: m.version, full: full ? entry(full) : undefined })
    return status()
  })
}
