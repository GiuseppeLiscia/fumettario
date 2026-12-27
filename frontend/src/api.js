let onUnauthorized = () => {}
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn }

async function request(url, options) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  })
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/api/auth/')) onUnauthorized()
    const body = await res.json().catch(() => ({}))
    throw new Error(typeof body.detail === 'string' ? body.detail : 'Dati non validi')
  }
  return res.json()
}

const send = (method, data) => ({ method, body: JSON.stringify(data) })

export const api = {
  credits: (id) => request(`/api/issues/${id}/credits`),
  databases: () => request('/api/databases'),
  createDatabase: (name) => request('/api/databases', send('POST', { name })),
  openDatabase: (name) => request('/api/databases/open', send('POST', { name })),
  deleteDatabase: (name, permanent, confirm) =>
    request(
      `/api/databases/${encodeURIComponent(name)}?permanent=${permanent ? 1 : 0}&confirm=${encodeURIComponent(confirm || '')}`,
      { method: 'DELETE' },
    ),
  importDatabase: async (file, name) => {
    const res = await fetch('/api/databases/import?name=' + encodeURIComponent(name), {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
    })
    if (!res.ok) {
      if (res.status === 401) onUnauthorized()
      const body = await res.json().catch(() => ({}))
      throw new Error(typeof body.detail === 'string' ? body.detail : 'Importazione non riuscita')
    }
    return res.json()
  },
  importFile: async (file, kind, o) => {
    const query = new URLSearchParams({
      kind,
      dry: o.dry ? '1' : '0',
      on_duplicate: o.onDuplicate,
      no_series: o.noSeries,
      lire_before_2002: o.lire ? '1' : '0',
      covers: o.covers ? '1' : '0',
      not_owned: o.notOwned,
    })
    const res = await fetch('/api/import?' + query, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
    })
    if (!res.ok) {
      if (res.status === 401) onUnauthorized()
      const body = await res.json().catch(() => ({}))
      throw new Error(typeof body.detail === 'string' ? body.detail : 'Importazione non riuscita')
    }
    return res.json()
  },
  duplicateCopy: (id) => request(`/api/copies/${id}/duplicate`, { method: 'POST' }),
  saveCredits: (id, d) => request(`/api/issues/${id}/credits`, send('PUT', d)),
  creditSuggestions: () => request('/api/credit-suggestions'),
  authStatus: () => request('/api/auth/status'),
  setup: (d) => request('/api/auth/setup', send('POST', d)),
  login: (d) => request('/api/auth/login', send('POST', d)),
  logout: () => request('/api/auth/logout', { method: 'POST' }),
  stats: () => request('/api/stats'),
  series: () => request('/api/series'),
  seriesOverview: () => request('/api/series-overview'),
  createSeries: (d) => request('/api/series', send('POST', d)),
  updateSeries: (id, d) => request(`/api/series/${id}`, send('PATCH', d)),
  deleteSeries: (id) => request(`/api/series/${id}`, { method: 'DELETE' }),
  stories: (id) => request(`/api/issues/${id}/stories`),
  saveStories: (id, d) => request(`/api/issues/${id}/stories`, send('PUT', d)),
  uploadStoryImage: async (storyId, blob) => {
    const res = await fetch(`/api/stories/${storyId}/image`, {
      method: 'POST',
      headers: { 'Content-Type': blob.type || 'image/jpeg' },
      body: blob,
    })
    if (!res.ok) {
      if (res.status === 401) onUnauthorized()
      const body = await res.json().catch(() => ({}))
      throw new Error(typeof body.detail === 'string' ? body.detail : 'Caricamento non riuscito')
    }
    return res.json()
  },
  deleteStoryImage: (storyId) => request(`/api/stories/${storyId}/image`, { method: 'DELETE' }),
  issues: (seriesId) => request(`/api/series/${seriesId}/issues`),
  issuesByBarcode: (code) => request('/api/issues?barcode=' + encodeURIComponent(code)),
  createIssue: (d) => request('/api/issues', send('POST', d)),
  updateIssue: (id, d) => request(`/api/issues/${id}`, send('PATCH', d)),
  refreshIssue: (id) => request(`/api/issues/${id}/refresh`, { method: 'POST' }),
  lists: () => request('/api/lists'),
  addListItem: (kind, name) => request(`/api/lists/${kind}`, send('POST', { name })),
  copies: (status, q, seriesId) => {
    const p = new URLSearchParams()
    if (status) p.set('status', status)
    if (q) p.set('q', q)
    if (seriesId) p.set('series_id', seriesId)
    const qs = p.toString()
    return request('/api/copies' + (qs ? '?' + qs : ''))
  },
  createCopy: (d) => request('/api/copies', send('POST', d)),
  updateCopy: (id, d) => request(`/api/copies/${id}`, send('PATCH', d)),
  deleteCopy: (id) => request(`/api/copies/${id}`, { method: 'DELETE' }),

  lookup: (code) =>
    request('/api/lookup?barcode=' + encodeURIComponent(code), {
      signal: AbortSignal.timeout(25000),
    }),

  uploadCover: async (issueId, blob, side = 'front') => {
    const res = await fetch(`/api/issues/${issueId}/cover?side=${side}`, {
      method: 'POST',
      headers: { 'Content-Type': blob.type || 'image/jpeg' },
      body: blob,
    })
    if (!res.ok) {
      if (res.status === 401) onUnauthorized()
      const body = await res.json().catch(() => ({}))
      throw new Error(typeof body.detail === 'string' ? body.detail : 'Caricamento non riuscito')
    }
    return res.json()
  },
  deleteCover: (issueId, side = 'front') =>
    request(`/api/issues/${issueId}/cover?side=${side}`, { method: 'DELETE' }),
  setCoverFromUrl: (issueId, url, side = 'front') =>
    request(`/api/issues/${issueId}/cover-url`, send('POST', { url, side })),
  manageList: (kind) => request(`/api/manage-lists/${kind}`),
  manageAdd: (kind, name) => request(`/api/manage-lists/${kind}`, send('POST', { name })),
  manageRename: (kind, oldName, newName) =>
    request(`/api/manage-lists/${kind}`, send('PATCH', { old: oldName, new: newName })),
  manageDelete: (kind, names, force) =>
    request(`/api/manage-lists/${kind}/delete`, send('POST', { names, force })),
  manageMerge: (kind, names, target) =>
    request(`/api/manage-lists/${kind}/merge`, send('POST', { names, target })),
  copiesQuery: (body) => request('/api/copies/query', send('POST', body)),
  filters: () => request('/api/filters'),
  createFilter: (name, definition) => request('/api/filters', send('POST', { name, definition })),
  updateFilter: (id, patch) => request(`/api/filters/${id}`, send('PATCH', patch)),
  deleteFilter: (id) => request(`/api/filters/${id}`, { method: 'DELETE' }),
  filterFields: () => request('/api/filter-fields'),
  folders: (by) => request(`/api/folders?by=${encodeURIComponent(by)}`),
  loans: (params = '') => request(`/api/loans${params}`),
  loanBorrowers: () => request('/api/loans/borrowers'),
  createLoan: (data) => request('/api/loans', send('POST', data)),
  returnLoan: (id, data) => request(`/api/loans/${id}/return`, send('POST', data)),
  loansOverview: () => request('/api/loans/overview'),
  statistics: () => request('/api/statistics'),
  settings: () => request('/api/settings'),
  saveSettings: (data) => request('/api/settings', send('PUT', data)),
  backupNow: () => request('/api/backups', { method: 'POST' }),
  users: () => request('/api/users'),
  createUser: (data) => request('/api/users', send('POST', data)),
  resetUserPassword: (id, password) => request(`/api/users/${id}/password`, send('PUT', { password })),
  deleteUser: (id) => request(`/api/users/${id}`, { method: 'DELETE' }),
  gcdStatus: () => request('/api/gcd/status'),
  gcdCheck: () => request('/api/gcd/check', { method: 'POST' }),
  gcdDownload: () => request('/api/gcd/download', { method: 'POST' }),
  account: () => request('/api/account'),
  saveAccount: (data) => request('/api/account', send('PUT', data)),
  changePassword: (data) => request('/api/account/password', send('POST', data)),
  deleteAvatar: () => request('/api/account/avatar', { method: 'DELETE' }),
  accountStorage: () => request('/api/account/storage'),
  syncStatus: () => request('/api/sync/status'),
  syncSetProvider: (data) => request('/api/sync/provider', send('PUT', data)),
  syncSetGoogleClient: (data) => request('/api/sync/google/client', send('PUT', data)),
  syncClearGoogleClient: () => request('/api/sync/google/client', { method: 'DELETE' }),
  syncGoogleConnect: () => request('/api/sync/google/connect', { method: 'POST' }),
  syncGoogleDisconnect: () => request('/api/sync/google/disconnect', { method: 'POST' }),
  syncLibraries: () => request('/api/sync/libraries'),
  syncRun: (data) => request('/api/sync/run', send('POST', data)),
  syncMissing: () => request('/api/sync/missing'),
  syncClearMissing: () => request('/api/sync/missing/clear', { method: 'POST' }),
  syncCancel: () => request('/api/sync/cancel', { method: 'POST' }),
  uploadAvatar: async (blob) => {
    const res = await fetch('/api/account/avatar', {
      method: 'POST',
      headers: { 'Content-Type': blob.type || 'image/jpeg' },
      body: blob,
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      throw new Error(typeof body.detail === 'string' ? body.detail : 'Immagine non valida')
    }
    return res.json()
  },
  translateLanguages: () => request('/api/translate/languages'),
  translateSettings: () => request('/api/translate/settings'),
  saveTranslateSettings: (data) => request('/api/translate/settings', send('PUT', data)),
  translate: (data) => request('/api/translate', send('POST', data)),
  translateTest: () => request('/api/translate/test', { method: 'POST' }),
  printTemplates: () => request('/api/print/templates'),
  savePrintTemplate: (data) => request('/api/print/templates', send('POST', data)),
  deletePrintTemplate: (id) => request(`/api/print/templates/${id}`, { method: 'DELETE' }),
}