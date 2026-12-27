// Google Drive come cloud (cartella nascosta dell'app, scope drive.appdata): porta di GoogleDriveStorage di cloud_google.py.
// Stesse chiamate all'API Drive v3 e stesse regole del driver Python, che con il vero Drive funziona.
// Come si ottiene il permesso di accesso non riguarda questo file: gli si passa `getToken`.
//
//   getToken(force = false) -> Promise<string>   token di accesso valido; con force = true uno nuovo (dopo un 401)
//
// Funziona in qualunque ambiente con fetch (WebView di Capacitor, Node 22); fetch e attese si possono sostituire nelle prove.

const API = 'https://www.googleapis.com/drive/v3/files'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files'
const FOLDER = 'application/vnd.google-apps.folder'
const RESUMABLE_FROM = 4 * 1024 * 1024 // sopra questa dimensione si usa il caricamento «resumable» (il multipart arriva a 5 MB)
const RETRIES = 6

export class CloudError extends Error {}
export class CloudAuthError extends CloudError {}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function errorInfo(bytes) {
  try {
    const data = JSON.parse(decoder.decode(bytes))
    const err = data.error
    if (err && typeof err === 'object') return [err.message ?? '', err.errors?.[0]?.reason ?? '']
    return [data.error_description ?? String(err ?? ''), String(err ?? '')]
  } catch {
    return [decoder.decode(bytes.slice(0, 200)), '']
  }
}

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

const randomBoundary = () => [...globalThis.crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')

export class GoogleDriveStorage {
  constructor({ getToken, fetchFn = (...args) => globalThis.fetch(...args), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
    this.getToken = getToken
    this.fetchFn = fetchFn
    this.sleep = sleep
    this.ids = new Map() // percorso della cartella -> id
    this.kids = new Map() // percorso della cartella -> Map(nome -> [id, mimeType])
  }

  // --- chiamate ---
  async call(method, url, { params, headers = {}, body, ok = [200, 201, 204], allow404 = false } = {}) {
    if (params) url += '?' + new URLSearchParams(params).toString()
    let refreshed = false
    for (let attempt = 0; attempt < RETRIES; attempt += 1) {
      const token = await this.getToken(false)
      let status
      let responseHeaders = null
      let bytes = new Uint8Array(0)
      try {
        const res = await this.fetchFn(url, { method, headers: { ...headers, Authorization: `Bearer ${token}` }, body })
        status = res.status
        responseHeaders = res.headers
        bytes = new Uint8Array(await res.arrayBuffer())
      } catch {
        status = 0 // rete assente o interrotta
      }
      if (ok.includes(status)) return { status, headers: responseHeaders, bytes }
      if (status === 404 && allow404) return { status, headers: responseHeaders, bytes }
      if (status === 401 && !refreshed) {
        refreshed = true
        await this.getToken(true)
        continue
      }
      const [message, reason] = bytes.length ? errorInfo(bytes) : ['', '']
      if (status === 0 || [429, 500, 502, 503, 504].includes(status) || (status === 403 && reason.toLowerCase().includes('ratelimit'))) {
        await this.sleep(Math.min(2 ** attempt, 30) * 1000)
        continue
      }
      if (reason === 'storageQuotaExceeded') throw new CloudError('Lo spazio su Google Drive è esaurito.')
      if (status === 401 || status === 403) throw new CloudAuthError(`Google Drive non ha concesso l'accesso (${status}): ${message}`)
      throw new CloudError(`Google Drive ha risposto ${status}: ${message || reason}`)
    }
    throw new CloudError('Google Drive non risponde: riprova più tardi.')
  }

  json = (res) => JSON.parse(decoder.decode(res.bytes))

  // --- cartelle ---
  async children(path, folderId) {
    if (this.kids.has(path)) return this.kids.get(path)
    const kids = new Map()
    let token = null
    do {
      const params = {
        spaces: 'appDataFolder', q: `'${folderId}' in parents and trashed = false`,
        fields: 'nextPageToken, files(id, name, mimeType)', pageSize: '1000',
      }
      if (token) params.pageToken = token
      const page = this.json(await this.call('GET', API, { params }))
      for (const f of page.files ?? []) if (!kids.has(f.name)) kids.set(f.name, [f.id, f.mimeType ?? ''])
      token = page.nextPageToken ?? null
    } while (token)
    this.kids.set(path, kids)
    return kids
  }

  async createFolder(name, parentId) {
    const body = encoder.encode(JSON.stringify({ name, mimeType: FOLDER, parents: [parentId] }))
    return this.json(await this.call('POST', API, { params: { fields: 'id' }, headers: { 'Content-Type': 'application/json' }, body })).id
  }

  async folder(path, create = false) {
    if (this.ids.has(path)) return this.ids.get(path)
    let curPath = ''
    let curId = 'appDataFolder'
    for (const part of path.split('/').filter(Boolean)) {
      const next = curPath ? `${curPath}/${part}` : part
      if (this.ids.has(next)) {
        curPath = next
        curId = this.ids.get(next)
        continue
      }
      const kids = await this.children(curPath, curId)
      const entry = kids.get(part)
      let newId
      if (entry && entry[1] === FOLDER) newId = entry[0]
      else if (create) {
        newId = await this.createFolder(part, curId)
        kids.set(part, [newId, FOLDER])
      } else return null
      this.ids.set(next, newId)
      curPath = next
      curId = newId
    }
    return curId
  }

  static split(path) {
    const parts = path.split('/').filter(Boolean)
    if (!parts.length || parts.some((p) => p === '.' || p === '..')) throw new CloudError(`Percorso non valido: ${path}`)
    return [parts.slice(0, -1).join('/'), parts[parts.length - 1]]
  }

  // --- interfaccia di archiviazione ---
  async listDirs(prefix) {
    const id = await this.folder(prefix)
    if (id === null) return []
    return [...(await this.children(prefix, id))].filter(([, [, m]]) => m === FOLDER).map(([n]) => n).sort()
  }

  async listFiles(prefix) {
    const id = await this.folder(prefix)
    if (id === null) return []
    return [...(await this.children(prefix, id))].filter(([, [, m]]) => m !== FOLDER).map(([n]) => n).sort()
  }

  async read(path) {
    const [parent, name] = GoogleDriveStorage.split(path)
    const id = await this.folder(parent)
    if (id === null) return null
    const entry = (await this.children(parent, id)).get(name)
    if (!entry || entry[1] === FOLDER) return null
    const res = await this.call('GET', `${API}/${entry[0]}`, { params: { alt: 'media' }, allow404: true })
    return res.status === 404 ? null : res.bytes
  }

  async write(path, data) {
    const [parent, name] = GoogleDriveStorage.split(path)
    const id = await this.folder(parent, true)
    const kids = await this.children(parent, id)
    const entry = kids.get(name)
    if (entry && entry[1] !== FOLDER) {
      await this.update(entry[0], data)
      return
    }
    kids.set(name, [await this.create(name, id, data), 'application/octet-stream'])
  }

  async remove(path) {
    const [parent, name] = GoogleDriveStorage.split(path)
    const id = await this.folder(parent)
    if (id === null) return
    const kids = await this.children(parent, id)
    const entry = kids.get(name)
    kids.delete(name)
    if (entry) await this.call('DELETE', `${API}/${entry[0]}`, { allow404: true })
  }

  async ensureDir(path) {
    await this.folder(path, true)
  }

  // --- caricamento ---
  async create(name, parentId, data) {
    const meta = encoder.encode(JSON.stringify({ name, parents: [parentId] }))
    if (data.length >= RESUMABLE_FROM) return this.resumable('POST', UPLOAD, meta, data)
    const boundary = randomBoundary()
    const body = concat([
      encoder.encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`), meta,
      encoder.encode(`\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`), data,
      encoder.encode(`\r\n--${boundary}--`),
    ])
    const res = await this.call('POST', UPLOAD, {
      params: { uploadType: 'multipart', fields: 'id' }, headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body,
    })
    return this.json(res).id
  }

  async update(fileId, data) {
    if (data.length >= RESUMABLE_FROM) {
      await this.resumable('PATCH', `${UPLOAD}/${fileId}`, null, data)
      return
    }
    await this.call('PATCH', `${UPLOAD}/${fileId}`, {
      params: { uploadType: 'media', fields: 'id' }, headers: { 'Content-Type': 'application/octet-stream' }, body: data,
    })
  }

  async resumable(method, url, meta, data) {
    const headers = { 'X-Upload-Content-Type': 'application/octet-stream', 'X-Upload-Content-Length': String(data.length) }
    if (meta !== null) headers['Content-Type'] = 'application/json; charset=UTF-8'
    const first = await this.call(method, url, { params: { uploadType: 'resumable', fields: 'id' }, headers, body: meta ?? new Uint8Array(0) })
    const session = first.headers?.get('location')
    if (!session) throw new CloudError('Google Drive non ha aperto il caricamento del file.')
    const done = await this.call('PUT', session, { headers: { 'Content-Type': 'application/octet-stream' }, body: data })
    return this.json(done).id
  }
}

// Provider di token per le prove e per la prima verifica sul telefono: un token incollato a mano (dura circa un'ora).
export function staticToken(token) {
  return async (force) => {
    if (force) throw new CloudAuthError('Il token di accesso è scaduto: incollane uno nuovo.')
    return token
  }
}
