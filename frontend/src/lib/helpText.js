// Utilità della guida: testo con segni semplici (**grassetto**, {{Tasto}}, [[argomento|testo]]) e ricerca

// Divide un testo in pezzi: text, bold, key, link
export function parseInline(text) {
  const tokens = []
  const re = /\*\*(.+?)\*\*|\{\{(.+?)\}\}|\[\[([a-z0-9-]+)(?:\|(.+?))?\]\]/g
  let last = 0
  let m
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) tokens.push({ type: 'text', text: text.slice(last, m.index) })
    if (m[1] !== undefined) tokens.push({ type: 'bold', text: m[1] })
    else if (m[2] !== undefined) tokens.push({ type: 'key', text: m[2] })
    else tokens.push({ type: 'link', target: m[3], label: m[4] ?? null })
    last = re.lastIndex
  }
  if (last < text.length) tokens.push({ type: 'text', text: text.slice(last) })
  return tokens
}

export const plainText = (text) =>
  parseInline(text)
    .map((t) => (t.type === 'link' ? (t.label ?? '') : (t.text ?? '')))
    .join('')

// Testo semplice di un blocco (per la ricerca)
export function blockText(block) {
  if (block.h) return plainText(block.h)
  if (block.p) return plainText(block.p)
  if (block.note) return plainText(block.note)
  if (block.ul) return block.ul.map(plainText).join(' ')
  if (block.ol) return block.ol.map(plainText).join(' ')
  if (block.keys) return block.keys.map(([k, d]) => `${k} ${d}`).join(' ')
  return ''
}

export const flatTopics = (groups) =>
  groups.flatMap((g) => g.topics.map((t) => ({ ...t, groupId: g.id, group: g.title })))

export const findTopic = (groups, id) => flatTopics(groups).find((t) => t.id === id) ?? null

// Minuscole e senza accenti; la parola perde la vocale finale per trovare singolari e plurali
const fold = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
const stem = (w) => (w.length >= 5 && 'aeio'.includes(w[w.length - 1]) ? w.slice(0, -1) : w)

const countOf = (hay, word) => {
  let n = 0
  for (let i = hay.indexOf(word); i !== -1 && n < 5; i = hay.indexOf(word, i + word.length)) n += 1
  return n
}

// Argomenti che contengono tutte le parole cercate; prima quelli con la parola nel titolo
export function searchTopics(groups, query) {
  const words = fold(query)
    .split(/[^a-z0-9+]+/)
    .filter(Boolean)
    .map(stem)
  if (!words.length) return []
  const found = []
  flatTopics(groups).forEach((topic, index) => {
    const title = fold(topic.title)
    const body = fold(`${topic.keywords ?? ''} ${topic.blocks.map(blockText).join(' ')}`)
    const hay = `${title} ${body}`
    if (!words.every((w) => hay.includes(w))) return
    const score = words.reduce(
      (s, w) => s + (title.includes(w) ? 10 : 0) + countOf(body, w),
      0,
    )
    found.push({ topic, score, index })
  })
  found.sort((a, b) => b.score - a.score || a.index - b.index)
  return found.map((f) => f.topic)
}