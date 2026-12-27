// Lettore del codice a 13 cifre (EAN-13) e di quello aggiuntivo di 5 (EAN-5), in qualsiasi orientamento.
const L = ['3211', '2221', '2122', '1411', '1132', '1231', '1114', '1312', '1213', '3112']
// quali cifre sono «G» (specchiate), secondo la cifra di controllo
const PARITY = [0x18, 0x14, 0x12, 0x11, 0x0c, 0x06, 0x03, 0x0a, 0x09, 0x05]

// lunghezze dei tratti chiari e scuri di una linea di grigi (soglia calcolata sul contorno di ogni punto)
function runsOf(line, half) {
  const runs = []
  for (let i = 0; i < line.length; i += 1) {
    let min = 255
    let max = 0
    for (let j = Math.max(0, i - half); j < Math.min(line.length, i + half); j += 1) {
      if (line[j] < min) min = line[j]
      if (line[j] > max) max = line[j]
    }
    const dark = max - min > 50 && line[i] < (min + max) / 2
    if (runs.length && runs[runs.length - 1].dark === dark) runs[runs.length - 1].size += 1
    else runs.push({ dark, size: 1 })
  }
  return runs
}

function digit(sizes) {
  const total = sizes.reduce((a, b) => a + b, 0)
  let best = null
  for (let value = 0; value < 10; value += 1) {
    for (const g of [false, true]) {
      const pattern = g ? [...L[value]].reverse() : [...L[value]]
      const error = sizes.reduce((sum, size, k) => sum + Math.abs((size * 7) / total - Number(pattern[k])), 0)
      if (!best || error < best.error) best = { value, g, error }
    }
  }
  return best.error < 1.8 ? best : null
}

// 31 tratti: guardia (3), cinque cifre (4 ciascuna) e quattro separatori (2 ciascuno) = 47 moduli
function decodeAt(runs, start) {
  const sizes = runs.slice(start, start + 31).map((r) => r.size)
  const module = sizes.reduce((a, b) => a + b, 0) / 47
  const near = (size, n) => Math.abs(size / module - n) < 0.8
  if (runs[start - 1].size < 4 * module || !near(sizes[0], 1) || !near(sizes[1], 1) || !near(sizes[2], 2)) return null
  let text = ''
  let parity = 0
  for (let k = 0; k < 5; k += 1) {
    const at = 3 + k * 6
    const found = digit(sizes.slice(at, at + 4))
    if (!found || (k < 4 && !(near(sizes[at + 4], 1) && near(sizes[at + 5], 1)))) return null
    text += found.value
    if (found.g) parity |= 1 << (4 - k)
  }
  const d = [...text].map(Number)
  return PARITY[(3 * (d[0] + d[2] + d[4]) + 9 * (d[1] + d[3])) % 10] === parity ? text : null
}

// EAN-13: la prima cifra si ricava da quali delle sei cifre di sinistra sono specchiate
const FIRST = [0x00, 0x0b, 0x0d, 0x0e, 0x13, 0x19, 0x1c, 0x15, 0x16, 0x1a]

function ean13At(runs, start) {
  const sizes = runs.slice(start, start + 59).map((r) => r.size)
  const module = sizes.reduce((a, b) => a + b, 0) / 95
  if ([0, 1, 2, 27, 28, 29, 30, 31, 56, 57, 58].some((k) => Math.abs(sizes[k] / module - 1) > 0.8)) return null
  let text = ''
  let parity = 0
  for (let k = 0; k < 12; k += 1) {
    const at = k < 6 ? 3 + k * 4 : 32 + (k - 6) * 4
    const found = digit(sizes.slice(at, at + 4))
    if (!found || (k >= 6 && found.g)) return null
    text += found.value
    if (found.g) parity |= 1 << (5 - k)
  }
  const first = FIRST.indexOf(parity)
  if (first < 0) return null
  text = first + text
  const sum = [...text].reduce((total, c, i) => total + Number(c) * (i % 2 ? 3 : 1), 0)
  return sum % 10 ? null : text
}

function findIn(line, length, decode) {
  for (const half of [12, 24]) {
    const runs = runsOf(line, half)
    for (let i = 1; i + length <= runs.length; i += 1) {
      const text = runs[i].dark && decode(runs, i)
      if (text) return text
    }
  }
  return null
}

// Prova righe e colonne nei due versi (il telefono può essere girato); vale se almeno due linee concordano
function scan({ data, width, height }, length, decode) {
  const votes = new Map()
  const gray = (x, y) => data[(y * width + x) * 4 + 1]
  for (const vertical of [false, true]) {
    const [size, across] = vertical ? [height, width] : [width, height]
    for (let n = 1; n < 60; n += 1) {
      const pos = Math.floor((across * n) / 60)
      const line = Array.from({ length: size }, (_, i) => (vertical ? gray(pos, i) : gray(i, pos)))
      const text = findIn(line, length, decode) ?? findIn(line.reverse(), length, decode)
      if (!text) continue
      votes.set(text, (votes.get(text) ?? 0) + 1)
      if (votes.get(text) >= 2) return text
    }
  }
  return null
}

export const readEan13 = (image) => scan(image, 59, ean13At)
export const readAddon = (image) => scan(image, 31, decodeAt)
