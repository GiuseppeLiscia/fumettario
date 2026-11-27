import { CREATOR_ROLES } from './credits'

// Elenchi dei valori suggeriti per alcuni campi (nomi delle liste di Fumettario)
export const LIST_FIELDS = {
  publisher: 'publisher',
  format: 'format',
  language: 'language',
  color: 'color',
  genre: 'genre',
  owner: 'owner',
  storage_box: 'storage_box',
}

export const OPERATOR_LABELS = {
  contains: 'contiene',
  equals: 'uguale',
  not_equals: 'diverso',
  starts: 'inizia con',
  ends: 'termina con',
  lt: 'minore di',
  gt: 'maggiore di',
  empty: 'è vuoto',
  not_empty: 'non è vuoto',
}
export const NO_VALUE_OPS = ['empty', 'not_empty']

const TEXT_OPS = ['contains', 'equals', 'not_equals', 'starts', 'ends', 'empty', 'not_empty']
const NUMERIC_OPS = ['equals', 'not_equals', 'lt', 'gt', 'empty', 'not_empty']
export const OPERATORS_BY_TYPE = {
  text: TEXT_OPS,
  list: TEXT_OPS,
  any: ['contains', 'equals', 'not_equals', 'starts', 'ends'],
  issue_number: [...TEXT_OPS, 'lt', 'gt'],
  number: NUMERIC_OPS,
  date: NUMERIC_OPS,
  bool: ['equals', 'not_equals'],
}

const BASE_FIELDS = [
  { id: 'any', label: '[Qualsiasi campo]', type: 'any' },
  { id: 'series', label: 'Serie', type: 'text' },
  { id: 'number', label: 'Uscita n.', type: 'issue_number' },
  { id: 'variant', label: 'Variant', type: 'text' },
  { id: 'title', label: 'Titolo', type: 'text' },
  { id: 'subtitle', label: 'Sottotitolo', type: 'text' },
  { id: 'plot', label: 'Trama', type: 'text' },
  { id: 'publisher', label: 'Casa Editrice', type: 'text' },
  { id: 'format', label: 'Formato', type: 'text' },
  { id: 'dimensions', label: 'Misure', type: 'text' },
  { id: 'language', label: 'Linguaggio', type: 'text' },
  { id: 'color', label: 'Colore', type: 'text' },
  { id: 'genre', label: 'Genere', type: 'list' },
  { id: 'barcode', label: 'Codice a barre', type: 'text' },
  { id: 'year', label: 'Anno di pubblicazione', type: 'number' },
  { id: 'pages', label: 'Num. pagine', type: 'number' },
  { id: 'cover_price', label: 'Prezzo copertina', type: 'number' },
  { id: 'tpb', label: 'TPB', type: 'bool' },
  { id: 'character', label: 'Personaggio', type: 'list' },
  { id: 'creator', label: 'Creatore (qualsiasi ruolo)', type: 'list' },
  { id: 'story_title', label: 'Titolo della storia', type: 'list' },
  { id: 'status', label: 'Stato della collezione', type: 'text' },
  { id: 'owner', label: 'Proprietario', type: 'text' },
  { id: 'storage_box', label: 'Storage Box', type: 'text' },
  { id: 'condition', label: 'Condizione', type: 'text' },
  { id: 'notes', label: 'Note', type: 'text' },
  { id: 'rating', label: 'Voto', type: 'number' },
  { id: 'is_read', label: 'Letto', type: 'bool' },
  { id: 'times_read', label: 'Volte letto', type: 'number' },
  { id: 'purchase_price', label: "Prezzo d'acquisto", type: 'number' },
  { id: 'estimated_value', label: 'Valore stimato', type: 'number' },
  { id: 'purchase_date', label: "Data d'acquisto", type: 'date' },
  { id: 'read_date', label: 'Data lettura', type: 'date' },
  { id: 'index', label: 'Indice', type: 'number' },
]

// Campi disponibili, con un campo per ogni ruolo dei creatori
export function buildFields(extraRoles = []) {
  const roles = [...new Set([...CREATOR_ROLES, ...extraRoles])]
  const roleFields = roles.map((r) => ({ id: `role:${r}`, label: r, type: 'list' }))
  const at = BASE_FIELDS.findIndex((f) => f.id === 'creator')
  return [...BASE_FIELDS.slice(0, at + 1), ...roleFields, ...BASE_FIELDS.slice(at + 1)]
}

export function fieldType(id) {
  if (typeof id === 'string' && id.startsWith('role:')) return 'list'
  return BASE_FIELDS.find((f) => f.id === id)?.type ?? 'text'
}

export const defaultOp = (type) =>
  ['number', 'date', 'bool'].includes(type) ? 'equals' : 'contains'

// ---------- Costruzione dell'albero ----------

let counter = 0
export const uid = () => `n${Date.now().toString(36)}${(counter += 1)}`

export const newCondition = (field = 'any') => ({
  id: uid(),
  type: 'condition',
  field,
  op: defaultOp(fieldType(field)),
  value: '',
  not: false,
})

export const newGroup = (op = 'AND', children = []) => ({
  id: uid(),
  type: 'group',
  op,
  children,
  not: false,
})

export const emptyFilter = () => ({
  case_sensitive: false,
  root: newGroup('AND', [newCondition('any')]),
})

function normalizeNode(raw) {
  if (raw && raw.type === 'group') {
    return {
      id: raw.id || uid(),
      type: 'group',
      op: raw.op === 'OR' ? 'OR' : 'AND',
      not: Boolean(raw.not),
      children: (raw.children || []).map(normalizeNode),
    }
  }
  const field = raw?.field || 'any'
  const type = fieldType(field)
  return {
    id: raw?.id || uid(),
    type: 'condition',
    field,
    op: OPERATORS_BY_TYPE[type].includes(raw?.op) ? raw.op : defaultOp(type),
    value: String(raw?.value ?? ''),
    not: Boolean(raw?.not),
  }
}

// Copia pulita di un filtro (anche di uno salvato in precedenza)
export function normalizeFilter(raw) {
  if (!raw || !raw.root) return emptyFilter()
  const root = normalizeNode(raw.root)
  return {
    case_sensitive: Boolean(raw.case_sensitive),
    root: root.type === 'group' ? root : newGroup('AND', [root]),
  }
}

export function findNode(node, id) {
  if (node.id === id) return node
  if (node.type !== 'group') return null
  for (const child of node.children) {
    const found = findNode(child, id)
    if (found) return found
  }
  return null
}

export function updateNode(node, id, patch) {
  if (node.id === id) return { ...node, ...patch }
  if (node.type !== 'group') return node
  return { ...node, children: node.children.map((c) => updateNode(c, id, patch)) }
}

export function removeNode(node, id) {
  if (node.type !== 'group') return node
  const children = node.children
    .filter((c) => c.id !== id)
    .map((c) => removeNode(c, id))
    .filter((c) => c.type !== 'group' || c.children.length > 0)
  return { ...node, children }
}

export function insertAfter(node, id, newNode) {
  if (node.type !== 'group') return node
  const index = node.children.findIndex((c) => c.id === id)
  if (index >= 0) {
    const children = [...node.children]
    children.splice(index + 1, 0, newNode)
    return { ...node, children }
  }
  return { ...node, children: node.children.map((c) => insertAfter(c, id, newNode)) }
}

export function appendTo(node, groupId, newNode) {
  if (node.type !== 'group') return node
  if (node.id === groupId) return { ...node, children: [...node.children, newNode] }
  return { ...node, children: node.children.map((c) => appendTo(c, groupId, newNode)) }
}

// Righe della tabella: condizioni, intestazioni dei gruppi e righe AND/OR
export function flattenRows(root) {
  const rows = []
  const walk = (node, depth, isRoot) => {
    if (node.type === 'condition') {
      rows.push({ kind: 'cond', node, depth, key: node.id })
      return
    }
    if (!isRoot) rows.push({ kind: 'group', node, depth, key: node.id })
    const childDepth = isRoot ? 0 : depth + 1
    node.children.forEach((child, index) => {
      if (index > 0) rows.push({ kind: 'op', node, depth: childDepth, key: `${node.id}:${index}` })
      walk(child, childDepth, false)
    })
  }
  walk(root, 0, true)
  return rows
}

// ---------- Anteprima e verifica ----------

const isActive = (c) => NO_VALUE_OPS.includes(c.op) || String(c.value ?? '').trim() !== ''

export function hasActive(node) {
  if (node.type === 'group') return node.children.some(hasActive)
  return isActive(node)
}

function fieldRef(id, fields) {
  if (id === 'any') return '[Qualsiasi campo]'
  const f = fields.find((x) => x.id === id)
  return `Fumetto.${f ? f.label : id}`
}

function describeNode(node, fields) {
  if (node.type === 'condition') {
    const noValue = NO_VALUE_OPS.includes(node.op)
    const text = `${fieldRef(node.field, fields)} ${OPERATOR_LABELS[node.op]}${
      noValue ? '' : ` '${node.value ?? ''}'`
    }`
    return node.not ? `NOT (${text})` : text
  }
  const inner = node.children.map((c) => describeNode(c, fields)).join(` ${node.op} `)
  return `${node.not ? 'NOT ' : ''}(${inner})`
}

export const describeFilter = (filter, fields) => describeNode(filter.root, fields)