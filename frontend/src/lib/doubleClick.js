// Che cosa fa il doppio clic su un fumetto, secondo le Impostazioni (Generale)
export function doubleClickPlan(action, row) {
  if (action === 'details') return { type: 'details' }
  if (action === 'cover') {
    const { issue, series } = row
    const label = `${series.title} #${issue.number}`
    const images = [
      issue.cover_url && { src: issue.cover_url, label },
      issue.back_cover_url && { src: issue.back_cover_url, label: `${label} (retro)` },
    ].filter(Boolean)
    return images.length ? { type: 'cover', images } : { type: 'message', message: 'Questo albo non ha una copertina.' }
  }
  return { type: 'edit' }
}