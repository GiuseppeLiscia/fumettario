export const CREATOR_ROLES = [
  'Soggettista', 'Sceneggiatore', 'Disegnatore', 'Inchiostratore',
  'Colorista', 'Letterista', 'Artista copertina', 'Colorista copertina',
]

export const suggestSort = (name) => {
  const parts = name.trim().split(/\s+/)
  if (parts.length < 2) return name.trim()
  return `${parts[parts.length - 1]}, ${parts.slice(0, -1).join(' ')}`
}

export const creditsPayload = (f) => ({
  creators: f.creators
    .filter((c) => c.name.trim())
    .map((c) => ({ role: c.role, name: c.name.trim(), sort_name: c.sortName.trim() || null })),
  characters: f.characters
    .filter((c) => c.name.trim())
    .map((c) => ({
      name: c.name.trim(),
      sort_name: c.sortName.trim() || null,
      real_name: c.realName.trim() || null,
    })),
})
