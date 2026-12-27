// Utilità comuni del motore di sincronizzazione: funzionano uguali nel browser e in Node 22 (nessuna dipendenza).

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export const toBytes = (text) => encoder.encode(text)
export const toText = (bytes) => decoder.decode(bytes)
export const now = () => Date.now()
export const uuid4 = () => globalThis.crypto.randomUUID()

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort()) out[key] = sortKeys(value[key])
    return out
  }
  return value
}

// JSON con chiavi in ordine e senza spazi: lo stesso formato che usa il motore Python per confrontare i record
export const canon = (value) => JSON.stringify(sortKeys(value))

// come canon, ma con i caratteri non ASCII scritti come \uXXXX (formato dei segmenti nel cloud)
export const canonAscii = (value) =>
  canon(value).replace(/[\u0080-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))

const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('')

export async function sha1Hex(text) {
  return hex(await globalThis.crypto.subtle.digest('SHA-1', toBytes(text)))
}

export async function sha256Hex(bytes) {
  return hex(await globalThis.crypto.subtle.digest('SHA-256', bytes))
}

async function pipe(stream, bytes) {
  const writer = stream.writable.getWriter()
  const done = writer.write(bytes).then(() => writer.close())
  const [out] = await Promise.all([new Response(stream.readable).arrayBuffer(), done])
  return new Uint8Array(out)
}

export const gzip = (bytes) => pipe(new globalThis.CompressionStream('gzip'), bytes)
export const gunzip = (bytes) => pipe(new globalThis.DecompressionStream('gzip'), bytes)

export class SyncError extends Error {}
