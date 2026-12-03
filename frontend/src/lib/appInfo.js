export const APP_NAME = 'Fumettario'
export const APP_VERSION = '0.3.0'
export const APP_YEAR = 2026
export const APP_AUTHOR = 'Giuseppe Liscia' // facoltativo: nome dell'autore o del team di sviluppo

// «© Tutti i diritti riservati.» oppure, se indichi l'autore, «© 2026 Nome. Tutti i diritti riservati.»
export function copyrightLine(author = APP_AUTHOR, year = APP_YEAR) {
  const name = String(author ?? '').trim()
  return name ? `© ${year} ${name}. Tutti i diritti riservati.` : '© Tutti i diritti riservati.'
}