// Data di oggi nel fuso orario del computer, nel formato dei campi data (aaaa-mm-gg)
export function todayIso(now = new Date()) {
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}