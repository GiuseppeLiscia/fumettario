// Deposito delle miniature delle copertine nella memoria dell'app (Capacitor Filesystem, cartella «thumbs»).
// url(hash) dà l'indirizzo con cui la WebView può mostrare il file, oppure null se non è ancora sul telefono.
import { Capacitor } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'

const DIR = 'thumbs'
const ORIGINALS = 'originals' // foto non ancora inviate al cloud

// ridisegna l'immagine con il lato lungo al massimo di `size`, in JPEG su sfondo bianco
async function jpeg(bitmap, size) {
  const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const context = canvas.getContext('2d')
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88))
  return new Uint8Array(await blob.arrayBuffer())
}

async function prepare(blob) {
  const bitmap = await createImageBitmap(blob)
  const known = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[blob.type]
  const keep = known && blob.size <= 3_000_000 && Math.max(bitmap.width, bitmap.height) <= 2000
  const bytes = keep ? new Uint8Array(await blob.arrayBuffer()) : await jpeg(bitmap, 2000)
  return { bytes, ext: keep ? known : 'jpg', thumb: await jpeg(bitmap, 320) }
}

async function readBytes(path) {
  try {
    const { data } = await Filesystem.readFile({ path, directory: Directory.Data })
    return Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
  } catch {
    return null
  }
}

function toBase64(bytes) {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

async function listNames() {
  const res = await Filesystem.readdir({ path: DIR, directory: Directory.Data })
  return new Set(res.files.map((f) => (typeof f === 'string' ? f : f.name)))
}

export async function openThumbFiles() {
  try {
    await Filesystem.mkdir({ path: DIR, directory: Directory.Data, recursive: true })
  } catch {
    // la cartella esiste già
  }
  const { uri } = await Filesystem.getUri({ path: DIR, directory: Directory.Data })
  const base = Capacitor.convertFileSrc(uri)
  let names = await listNames()
  return {
    prepare,
    readThumb: (name) => readBytes(`${DIR}/${name}`),
    readOriginal: (name) => readBytes(`${ORIGINALS}/${name}`),
    async saveOriginal(name, bytes) {
      await Filesystem.writeFile({ path: `${ORIGINALS}/${name}`, data: toBase64(bytes), directory: Directory.Data, recursive: true })
    },
    async removeOriginal(name) {
      await Filesystem.deleteFile({ path: `${ORIGINALS}/${name}`, directory: Directory.Data }).catch(() => {})
    },
    // originale già sul telefono (scaricato, oppure foto non ancora inviata)
    async fullUrl(name) {
      for (const dir of ['full', ORIGINALS]) {
        try {
          const path = `${dir}/${name}`
          await Filesystem.stat({ path, directory: Directory.Data })
          return Capacitor.convertFileSrc((await Filesystem.getUri({ path, directory: Directory.Data })).uri)
        } catch {
          // non c'è in questa cartella
        }
      }
      return null
    },
    async saveFull(name, bytes) {
      await Filesystem.writeFile({ path: `full/${name}`, data: toBase64(bytes), directory: Directory.Data, recursive: true })
    },
    // nome e dimensione di ogni immagine conservata sul telefono
    async sizes() {
      const all = []
      for (const path of [DIR, ORIGINALS, 'full']) {
        try {
          all.push(...(await Filesystem.readdir({ path, directory: Directory.Data })).files)
        } catch {
          // cartella non ancora creata
        }
      }
      return all.map(({ name, size }) => ({ name, size }))
    },
    async list() {
      names = await listNames()
      return names
    },
    async write(name, bytes) {
      await Filesystem.writeFile({ path: `${DIR}/${name}`, data: toBase64(bytes), directory: Directory.Data })
      names.add(name)
    },
    url(hash) {
      const name = `${hash.split('.')[0]}.jpg`
      return names.has(name) ? `${base}/${name}` : null
    },
  }
}
