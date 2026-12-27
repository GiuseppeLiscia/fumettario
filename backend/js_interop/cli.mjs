// Comandi per provare il motore JavaScript da fuori (lo usa test_js_interop.py).
//   node cli.mjs init   --db F --cloud C --library ID      crea il database dal file schema.json del cloud
//   node cli.mjs sync   --db F --cloud C --device D [--adopt ID|nuova] [--name N]
//   node cli.mjs sql    --db F (--sql "..." | --sqlb64 BASE64)   esegue SQL (modifiche «a mano») e stampa le righe
//   node cli.mjs digest --db F
import { applySchema, upgrade } from '../../frontend/src/sync/schema.js'
import { NEW_LIBRARY, ROOT, contentDigest, sync } from '../../frontend/src/sync/engine.js'
import { toText, uuid4 } from '../../frontend/src/sync/util.js'
import { openNodeDb } from './node_db.mjs'
import { folderStorage } from './node_storage.mjs'

const [command, ...rest] = process.argv.slice(2)
const args = {}
for (let i = 0; i < rest.length; i += 2) args[rest[i].replace(/^--/, '')] = rest[i + 1]

const db = openNodeDb(args.db)
try {
  if (command === 'init') {
    const storage = folderStorage(args.cloud)
    const schema = JSON.parse(toText(await storage.read(`${ROOT}/${args.library}/schema.json`)))
    await db.transaction((run) => applySchema(run, schema))
    await db.transaction((run) => upgrade(run, uuid4()))
    console.log(JSON.stringify({ tables: schema.tables.length }))
  } else if (command === 'sync') {
    const adopt = args.adopt === 'nuova' ? NEW_LIBRARY : (args.adopt ?? null)
    const stats = await sync(db, folderStorage(args.cloud), args.device, { adopt, name: args.name ?? null })
    console.log(JSON.stringify({ ...stats, bridge_calls: db.stats.calls, bridge_batches: db.stats.batches }))
  } else if (command === 'sql') {
    const query = args.sqlb64 ? Buffer.from(args.sqlb64, 'base64').toString('utf8') : args.sql
    console.log(JSON.stringify(await db.run(query)))
  } else if (command === 'digest') {
    console.log(await contentDigest(db))
  } else {
    throw new Error(`Comando sconosciuto: ${command}`)
  }
} catch (error) {
  console.error(`${error.constructor.name}: ${error.message}`)
  process.exitCode = 2
} finally {
  db.close()
}
