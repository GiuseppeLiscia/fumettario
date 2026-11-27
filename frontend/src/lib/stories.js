import { api } from '../api'
import { creditsPayload } from './credits'
import { numOrNull } from './format'

export const EMPTY_STORY = {
  id: null,
  key: '',
  title: '',
  issueNumber: '',
  startPage: 0,
  pages: '',
  color: '',
  rating: 0,
  plot: '',
  notes: '',
  creators: [],
  characters: [],
  image: '',
  imageFile: null,
  imageName: '',
  imageRemove: false,
  updated: '',
}

let counter = 0
export const newStory = () => ({ ...EMPTY_STORY, key: `new${++counter}` })

export const storyFromApi = (s) => ({
  ...EMPTY_STORY,
  key: `db${s.id}`,
  id: s.id,
  title: s.title ?? '',
  issueNumber: s.issue_number ?? '',
  startPage: s.start_page ?? 0,
  pages: s.pages ?? '',
  color: s.color ?? '',
  rating: s.rating ?? 0,
  plot: s.plot ?? '',
  notes: s.notes ?? '',
  creators: s.creators.map((c) => ({ role: c.role, name: c.name, sortName: c.sort_name ?? '' })),
  characters: s.characters.map((c) => ({
    name: c.name,
    sortName: c.sort_name ?? '',
    realName: c.real_name ?? '',
  })),
  image: s.image_url ?? '',
  updated: s.updated_at ?? '',
})

const storiesPayload = (stories) => ({
  stories: stories.map((s) => ({
    id: s.id,
    title: s.title.trim() || null,
    issue_number: s.issueNumber.trim() || null,
    start_page: Number(s.startPage) || 0,
    pages: numOrNull(s.pages),
    color: s.color || null,
    rating: s.rating ? Number(s.rating) : null,
    plot: s.plot || null,
    notes: s.notes || null,
    ...creditsPayload(s),
  })),
})

// Salva l'elenco delle storie di un albo, poi carica o rimuove le immagini
export async function syncStories(issueId, stories) {
  const saved = await api.saveStories(issueId, storiesPayload(stories))
  for (let i = 0; i < saved.length; i++) {
    const local = stories[i]
    const id = saved[i].id
    if (local.imageRemove && saved[i].image_url) await api.deleteStoryImage(id)
    if (local.imageFile) await api.uploadStoryImage(id, local.imageFile)
  }
}