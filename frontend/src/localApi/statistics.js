// Statistiche complete sul telefono (come stats_rules.py e routers/statistics.py).
const TOP = 15
const ORDER = { EUR: 0, USD: 1, ITL: 2 }
const clean = (v) => String(v ?? '').split(/\s+/).filter(Boolean).join(' ')

function ranking(rows, namesOf) {
  const found = new Map()
  for (const row of rows) {
    const seen = new Set() // una persona o un personaggio conta una volta per albo
    for (const raw of namesOf(row)) {
      const name = clean(raw)
      const key = name.toLowerCase()
      if (!name || seen.has(key)) continue
      seen.add(key)
      const item = found.get(key) ?? { name, count: 0 }
      item.count += 1
      found.set(key, item)
    }
  }
  const items = [...found.values()].sort((a, b) => b.count - a.count || a.name.toLowerCase().localeCompare(b.name.toLowerCase(), 'it'))
  return { items: items.slice(0, TOP), total_items: items.length }
}

function bars(rows, credits, characters) {
  const perYear = new Map()
  const dated = rows.filter((r) => Number.isInteger(r.year) && r.year > 0)
  for (const { year } of dated) perYear.set(year, (perYear.get(year) ?? 0) + 1)
  let years = [...perYear.keys()].sort((a, b) => a - b)
  // senza buchi se l'intervallo è ragionevole
  if (years.length && years.at(-1) - years[0] <= 100) years = Array.from({ length: years.at(-1) - years[0] + 1 }, (_, i) => years[0] + i)
  return {
    series: ranking(rows, (r) => [r.series]),
    publishers: { ...ranking(rows, (r) => [r.publisher]), missing: rows.filter((r) => !clean(r.publisher)).length },
    years: { items: years.map((y) => ({ name: String(y), count: perYear.get(y) ?? 0 })), total_items: perYear.size, missing: rows.length - dated.length },
    credits: ranking(rows, (r) => credits.get(r.issue_id) ?? []),
    characters: ranking(rows, (r) => characters.get(r.issue_id) ?? []),
  }
}

export function registerStatisticsHandlers(router) {
  router.add('GET', '/api/statistics', async ({ run }) => {
    const keys = ['issue_id', 'status', 'series', 'publisher', 'year', 'price', 'currency']
    const rows = (await run(
      `SELECT i.id AS issue_id, c.status AS status, s.title AS series, i.publisher AS publisher, i.pub_year AS year,
              c.purchase_price AS price, c.purchase_currency AS currency
       FROM copies c JOIN issue i ON i.id = c.issue_id JOIN series s ON s.id = i.series_id`,
    )).map((row) => Object.fromEntries(keys.map((k, n) => [k, row[n]])))
    const names = async (table, storyTable) => {
      const map = new Map()
      for (const [id, name] of await run(`SELECT issue_id AS i, name FROM ${table} UNION ALL SELECT s.issue_id, p.name FROM ${storyTable} p JOIN stories s ON s.id = p.story_id`)) {
        map.set(id, [...(map.get(id) ?? []), name])
      }
      return map
    }
    const credits = await names('creators', 'story_creators')
    const characters = await names('characters', 'story_characters')
    const owned = rows.filter((r) => r.status === 'owned')
    const wishlist = rows.filter((r) => r.status === 'wishlist').length

    // spesa: prezzi d'acquisto degli albi posseduti, per valuta
    const prices = new Map()
    for (const r of owned) {
      if (r.price == null) continue
      const currency = clean(r.currency).toUpperCase() || 'EUR'
      prices.set(currency, [...(prices.get(currency) ?? []), Number(r.price)])
    }
    const currencies = [...prices.keys()].sort((a, b) => (ORDER[a] ?? 99) - (ORDER[b] ?? 99) || a.localeCompare(b)).map((currency) => {
      const values = prices.get(currency)
      const total = Math.round(values.reduce((a, b) => a + b, 0) * 100) / 100
      return { currency, total, albums: values.length, average: Math.round((total / values.length) * 100) / 100 }
    })

    return {
      ...bars(owned, credits, characters),
      status: { owned: owned.length, wishlist },
      spending: { currencies, unpriced: owned.filter((r) => r.price == null).length, owned: owned.length },
      with_wishlist: bars(rows.filter((r) => r.status === 'owned' || r.status === 'wishlist'), credits, characters),
    }
  })
}
