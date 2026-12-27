// Adattatore tra il motore di sincronizzazione e il plugin @capacitor-community/sqlite.
// Il motore chiede due cose: run(sql, params) -> righe come array di valori, e transaction(fn).
// Il plugin restituisce le righe come oggetti e non fa transazioni manuali di default: qui si traduce.
import { CapacitorSQLite, SQLiteConnection } from '@capacitor-community/sqlite'

const sqlite = new SQLiteConnection(CapacitorSQLite)

// contatori per capire quanto costa ogni chiamata fra JavaScript e codice nativo
export const phoneStats = { calls: 0, ms: 0, ddlPath: '', batchPath: '', batches: 0 }
const BATCH = 300 // istruzioni per ogni chiamata di scrittura a gruppi

const isRead = (statement) => /^\s*(SELECT|WITH)\b/i.test(statement)

async function openConnection(name) {
  const consistent = (await sqlite.checkConnectionsConsistency()).result
  const exists = (await sqlite.isConnection(name, false)).result
  const conn = consistent && exists
    ? await sqlite.retrieveConnection(name, false)
    : await sqlite.createConnection(name, false, 'no-encryption', 1, false)
  await conn.open()
  return conn
}

export async function openPhoneDb(name) {
  const conn = await openConnection(name)

  // DDL e trigger: si prova la via più semplice e si ricorda quale funziona
  async function runStatement(statement, params) {
    if (params.length) {
      await conn.run(statement, params, false)
      return
    }
    const paths = [
      ['run', () => conn.run(statement, [], false)],
      ['executeSet', () => conn.executeSet([{ statement, values: [] }], false)],
      ['execute', () => conn.execute(statement, false)],
    ]
    const errors = []
    for (const [label, attempt] of paths) {
      try {
        await attempt()
        if (!phoneStats.ddlPath.includes(label)) phoneStats.ddlPath += (phoneStats.ddlPath ? ',' : '') + label
        return
      } catch (error) {
        errors.push(`${label}: ${error.message ?? error}`)
      }
    }
    throw new Error(`Istruzione rifiutata (${statement.slice(0, 60)}…) -> ${errors.join(' | ')}`)
  }

  const run = async (statement, params = []) => {
    const started = performance.now()
    try {
      if (isRead(statement)) {
        const res = await conn.query(statement, params)
        return (res.values ?? []).filter((row) => !('ios_columns' in row)).map((row) => Object.values(row))
      }
      await runStatement(statement, params)
      return []
    } finally {
      phoneStats.calls += 1
      phoneStats.ms += performance.now() - started
    }
  }

  // più istruzioni di scrittura in una sola chiamata al plugin: sul telefono ogni chiamata costa alcuni millisecondi
  const batch = async (statements) => {
    const started = performance.now()
    try {
      for (let i = 0; i < statements.length; i += BATCH) {
        const chunk = statements.slice(i, i + BATCH)
        try {
          await conn.executeSet(chunk.map(({ statement, values }) => ({ statement, values: values ?? [] })), false)
          if (!phoneStats.batchPath.includes('executeSet')) phoneStats.batchPath += 'executeSet '
        } catch (error) {
          // se il gruppo non passa si riprova una istruzione alla volta (più lento) e si ricorda il motivo
          if (!phoneStats.batchPath.includes('run')) phoneStats.batchPath += `run(riserva: ${error.message ?? error}) `
          for (const { statement, values } of chunk) await conn.run(statement, values ?? [], false)
        }
        phoneStats.batches += 1
      }
    } finally {
      phoneStats.ms += performance.now() - started
    }
  }

  return {
    run,
    batch,
    async transaction(fn) {
      await conn.beginTransaction()
      try {
        const out = await fn(run, batch)
        await conn.commitTransaction()
        return out
      } catch (error) {
        try {
          await conn.rollbackTransaction()
        } catch {
          // niente da annullare: la transazione non era più attiva
        }
        throw error
      }
    },
    async close() {
      await sqlite.closeConnection(name, false)
    },
    async remove() {
      await conn.delete()
      await sqlite.closeConnection(name, false)
    },
  }
}
