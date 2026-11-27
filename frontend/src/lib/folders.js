const ROLES = [
  'Artista copertina',
  'Colorista copertina',
  'Colorista',
  'Disegnatore',
  'Inchiostratore',
  'Letterista',
  'Soggettista',
  'Sceneggiatore',
]

// Criteri del menu Visualizza → Cartelle (le voci disabilitate non hanno ancora dati)
export const FOLDER_GROUPS = [
  {
    label: 'Principale',
    items: [
      { id: 'year', label: 'Anno di copertina' },
      { id: 'publisher', label: 'Casa Editrice' },
      { id: 'color', label: 'Colore' },
      { id: 'format', label: 'Formato' },
      { id: 'genre', label: 'Genere' },
      { id: 'character', label: 'Personaggio' },
      { id: 'series', label: 'Serie' },
    ],
  },
  { label: 'Prestito', items: [{ id: 'loan', label: 'Prestato a' }] },
  {
    label: 'Personale',
    items: [
      { id: 'status', label: 'Nella collezione' },
      { id: 'owner', label: 'Proprietario' },
      { id: 'storage_box', label: 'Storage box' },
    ],
  },
  { label: 'Riconoscimenti', items: ROLES.map((r) => ({ id: `role:${r}`, label: r })) },
]

const LABELS = Object.fromEntries(
  FOLDER_GROUPS.flatMap((g) => g.items.map((i) => [i.id, i.label])),
)

export const folderLabel = (id) => LABELS[id] ?? id

export const isFolderEnabled = (id) =>
  FOLDER_GROUPS.some((g) => g.items.some((i) => i.id === id && !i.disabled))