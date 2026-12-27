// Finto Google Drive (API v3, appDataFolder) per le prove: gira in memoria e si usa al posto di fetch.
// Può scrivere l'albero dei file su una cartella, così il motore Python può leggere ciò che il motore JavaScript ha caricato.
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const FOLDER = 'application/vnd.google-apps.folder'

function indexOfBytes(buf, needle, from = 0) {
  return Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength).indexOf(Buffer.from(needle), from)
}

export function fakeDrive() {
  const state = { files: new Map(), n: 0, valid: 'AT1', page: 3, sessions: new Map(), failOnce: [], calls: [] }
  const newId = () => `id${String((state.n += 1)).padStart(4, '0')}`
  const json = (obj, status = 200, headers = {}) => new Response(JSON.stringify(obj), { status, headers })
  const err = (status, message, reason = '') =>
    json({ error: { code: status, message, errors: [{ reason }] } }, status)
  const bytesOf = (body) => (body ? new Uint8Array(body) : new Uint8Array(0))

  async function fetchFn(url, init = {}) {
    const u = new URL(url)
    const method = init.method ?? 'GET'
    const headers = new Headers(init.headers)
    const q = Object.fromEntries(u.searchParams)
    state.calls.push([method, u.pathname, u.search])
    if (headers.get('authorization') !== `Bearer ${state.valid}`) return err(401, 'Invalid Credentials', 'authError')
    for (const rule of state.failOnce) {
      if (rule.method === method && url.includes(rule.needle) && rule.statuses.length) {
        return err(rule.statuses.shift(), 'errore simulato', rule.reason ?? 'rateLimitExceeded')
      }
    }
    const body = init.body ? new Uint8Array(init.body) : new Uint8Array(0)

    if (method === 'GET' && u.pathname === '/drive/v3/files') {
      const parent = /^'(.+)' in parents and trashed = false$/.exec(q.q)[1]
      const items = [...state.files.keys()].filter((i) => state.files.get(i).parents.includes(parent)).sort()
      const start = Number(q.pageToken ?? 0)
      const size = Math.min(Number(q.pageSize ?? 100), state.page)
      const out = { files: items.slice(start, start + size).map((i) => ({ id: i, name: state.files.get(i).name, mimeType: state.files.get(i).mime })) }
      if (start + size < items.length) out.nextPageToken = String(start + size)
      return json(out)
    }
    if (method === 'POST' && u.pathname === '/drive/v3/files') {
      const meta = JSON.parse(new TextDecoder().decode(body))
      const id = newId()
      state.files.set(id, { name: meta.name, parents: meta.parents, mime: meta.mimeType, data: new Uint8Array(0) })
      return json({ id })
    }
    const one = /^\/drive\/v3\/files\/(\w+)$/.exec(u.pathname)
    if (one && !state.files.has(one[1])) return err(404, 'File not found', 'notFound')
    if (one && method === 'GET') return new Response(state.files.get(one[1]).data, { status: 200 })
    if (one && method === 'DELETE') {
      state.files.delete(one[1])
      return new Response(null, { status: 204 })
    }
    if (method === 'POST' && u.pathname === '/upload/drive/v3/files') {
      if (q.uploadType === 'multipart') {
        const boundary = Buffer.from(headers.get('content-type').split('boundary=')[1])
        const sep = Buffer.concat([Buffer.from('--'), boundary])
        const first = indexOfBytes(body, sep)
        const second = indexOfBytes(body, sep, first + sep.length)
        const third = indexOfBytes(body, sep, second + sep.length)
        const part = (from, to) => {
          const start = indexOfBytes(body.subarray(from, to), '\r\n\r\n') + from + 4
          return body.subarray(start, to - 2)
        }
        const meta = JSON.parse(new TextDecoder().decode(part(first, second)))
        const id = newId()
        state.files.set(id, { name: meta.name, parents: meta.parents, mime: 'application/octet-stream', data: part(second, third).slice() })
        return json({ id })
      }
      const meta = JSON.parse(new TextDecoder().decode(body))
      const s = `s${state.sessions.size + 1}`
      state.sessions.set(s, ['create', meta, null])
      return new Response('{}', { status: 200, headers: { location: `https://www.googleapis.com/upload/session/${s}` } })
    }
    const upd = /^\/upload\/drive\/v3\/files\/(\w+)$/.exec(u.pathname)
    if (upd && method === 'PATCH') {
      if (q.uploadType === 'media') {
        state.files.get(upd[1]).data = body.slice()
        return json({ id: upd[1] })
      }
      const s = `s${state.sessions.size + 1}`
      state.sessions.set(s, ['update', null, upd[1]])
      return new Response('{}', { status: 200, headers: { location: `https://www.googleapis.com/upload/session/${s}` } })
    }
    const sess = /^\/upload\/session\/(\w+)$/.exec(u.pathname)
    if (sess && method === 'PUT') {
      const [kind, meta, fid] = state.sessions.get(sess[1])
      let id = fid
      if (kind === 'create') {
        id = newId()
        state.files.set(id, { name: meta.name, parents: meta.parents, mime: 'application/octet-stream', data: body.slice() })
      } else state.files.get(id).data = body.slice()
      return json({ id })
    }
    return err(400, `percorso non gestito ${method} ${u.pathname}`)
  }

  // scrive l'albero dei file (appDataFolder = radice) in una cartella
  async function dump(dir) {
    const pathOf = (id) => {
      const f = state.files.get(id)
      const parent = f.parents[0]
      return parent === 'appDataFolder' ? f.name : `${pathOf(parent)}/${f.name}`
    }
    for (const [id, f] of state.files) {
      if (f.mime === FOLDER) {
        await mkdir(join(dir, pathOf(id)), { recursive: true })
      } else {
        const target = join(dir, pathOf(id))
        await mkdir(dirname(target), { recursive: true })
        await writeFile(target, f.data)
      }
    }
  }

  return { state, fetchFn, dump, bytesOf }
}
