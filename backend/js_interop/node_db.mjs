// Adattatore per node:sqlite (Node 22.13 o più recente) con l'interfaccia che si aspetta il motore: run() e transaction().
import { DatabaseSync } from 'node:sqlite'

// objectRows = true imita il plugin del telefono: le righe sono oggetti per nome di colonna (i nomi doppi si sovrappongono)
export function openNodeDb(path, { objectRows = false } = {}) {
  const raw = new DatabaseSync(path)
  raw.exec('PRAGMA busy_timeout = 30000')
  const stats = { calls: 0, batches: 0 }
  const exec = (sql, params = []) => {
    const stmt = raw.prepare(sql)
    if (objectRows) return stmt.all(...params).map((row) => Object.values(row))
    stmt.setReturnArrays(true)
    return stmt.all(...params)
  }
  const run = async (sql, params = []) => {
    stats.calls += 1
    return exec(sql, params)
  }
  // un gruppo di istruzioni di scrittura in una sola chiamata (sul telefono è executeSet del plugin)
  const batch = async (statements) => {
    stats.batches += 1
    for (const { statement, values } of statements) exec(statement, values)
  }
  return {
    raw,
    run,
    batch,
    stats,
    async transaction(fn) {
      raw.exec('BEGIN IMMEDIATE')
      try {
        const out = await fn(run, batch)
        raw.exec('COMMIT')
        return out
      } catch (error) {
        raw.exec('ROLLBACK')
        throw error
      }
    },
    close() {
      raw.close()
    },
  }
}
