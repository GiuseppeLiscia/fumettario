// Dati dell'indice completo GCD → campi del modulo. Riempie solo quelli vuoti.
import { suggestSort } from './credits'
import { newStory } from './stories'

const ROLES = { script: 'Sceneggiatore', pencils: 'Disegnatore', inks: 'Inchiostratore', colors: 'Colorista', letters: 'Letterista' }
const LANGUAGES = { it: 'Italiano', en: 'Inglese', fr: 'Francese', es: 'Spagnolo', de: 'Tedesco' }

// «A [nota]; B (altra nota)» → ['A', 'B']
const names = (text) => (text ?? '')
  .replace(/\[[^\]]*\]|\([^)]*\)/g, '')
  .split(';')
  .map((n) => n.trim())
  .filter((n) => n && n !== '?' && n.toLowerCase() !== 'none')

const unique = (list, key) => [...new Map(list.map((x) => [key(x), x])).values()]

function toStory(s) {
  return {
    ...newStory(),
    title: s.title ?? '',
    pages: s.pages ? Math.round(s.pages) : '',
    plot: s.plot ?? '',
    creators: Object.entries(ROLES).flatMap(([field, role]) => names(s[field]).map((name) => ({ role, name, sortName: suggestSort(name) }))),
    characters: names(s.characters).map((name) => ({ name, sortName: name, realName: '' })),
  }
}

// come nella scrittura a mano: creatori «Cognome, Nome», personaggi col nome così com'è
const withSort = (row) => ({
  ...row,
  creators: (row.creators ?? []).map((c) => (c.sortName ? c : { ...c, sortName: suggestSort(c.name) })),
  characters: (row.characters ?? []).map((c) => (c.sortName ? c : { ...c, sortName: c.name })),
})

export function applyDetails(form, details) {
  if (!details) return form
  const next = { ...form }
  const fill = (key, value) => {
    if (value && (!next[key] || next[key].length === 0)) next[key] = value
  }
  const stories = (details.stories ?? []).map(toStory)
  const [year, month, day] = (details.date ?? '').split('-').map(Number)
  if (!form.pubYear && year) {
    next.pubYear = String(year)
    next.pubMonth = month ? String(month) : ''
    next.pubDay = day ? String(day) : ''
  }
  const price = /([\d]+(?:[.,]\d+)?)\s*(EUR|ITL|USD)/.exec(details.price ?? '')
  if (price && !form.coverPrice) {
    next.coverPrice = price[1].replace(',', '.')
    next.coverCurrency = price[2]
  }
  const color = (details.color ?? '').toLowerCase()
  if (/black|bianco|b&w/.test(color)) fill('color', 'Bianco e nero')
  else if (/colou?r/.test(color)) fill('color', 'Colore')
  fill('pages', details.pages ? Math.round(details.pages) : '')
  fill('language', LANGUAGES[details.language])
  fill('publisher', details.publisher)
  fill('genres', unique((details.stories ?? []).flatMap((s) => names(s.genre)), (g) => g))
  if (stories.length === 1) {
    fill('title', stories[0].title)
    fill('plot', stories[0].plot)
  }
  fill('stories', stories)
  fill('creators', unique(stories.flatMap((s) => s.creators), (c) => `${c.role}|${c.name}`))
  fill('characters', unique(stories.flatMap((s) => s.characters), (c) => c.name))
  return { ...withSort(next), stories: (next.stories ?? []).map(withSort) }
}
