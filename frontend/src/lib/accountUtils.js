// Gestione Account: controlli del modulo, dimensioni in forma leggibile e immagine del profilo

// Stessa regola del server (account_rules.py)
export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/
export const PASSWORD_MIN = 8

// Vuota è valida (l'email è facoltativa)
export function isValidEmail(value) {
  const text = String(value ?? '').trim()
  return text === '' || (text.length <= 254 && EMAIL_RE.test(text))
}

// 1.536 → «1,5 KB»; sotto i 100 si mostra un decimale
export function humanSize(bytes) {
  const n = Math.max(0, Number(bytes) || 0)
  if (n < 1024) return `${n} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = n / 1024
  let i = 0
  while (Math.round(value * 10) / 10 >= 1024 && i < units.length - 1) {
    value /= 1024
    i += 1
  }
  const rounded = Math.round(value * 10) / 10
  const text = rounded >= 100 ? String(Math.round(value)) : rounded.toFixed(1)
  return `${text.replace('.', ',')} ${units[i]}`
}

// Iniziali per l'immagine del profilo quando manca: «Giuseppe Liscia» → «GL»
export function initials(name) {
  const words = String(name ?? '').trim().split(/\s+/).filter(Boolean)
  if (!words.length) return '?'
  return words.slice(0, 2).map((w) => Array.from(w)[0].toUpperCase()).join('')
}

// Primo problema dei campi della nuova password; testo vuoto se si può procedere
export function passwordProblem({ current, next, confirm }) {
  if (!current) return 'Inserisci la password attuale'
  if (next.length < PASSWORD_MIN) return `La nuova password deve avere almeno ${PASSWORD_MIN} caratteri`
  if (next === current) return 'La nuova password deve essere diversa da quella attuale'
  if (next !== confirm) return 'Le due password nuove non coincidono'
  return ''
}

// Ritaglia al centro un quadrato e lo riduce: l'immagine del profilo pesa pochi KB
export async function squareAvatar(file, size = 256) {
  const bitmap = await createImageBitmap(file)
  const side = Math.min(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#ffffff' // le trasparenze diventano bianche (si salva in JPEG)
  ctx.fillRect(0, 0, size, size)
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size)
  bitmap.close?.()
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Immagine non leggibile'))), 'image/jpeg', 0.9),
  )
}