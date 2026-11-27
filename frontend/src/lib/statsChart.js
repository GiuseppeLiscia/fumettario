// Geometria dei grafici delle statistiche (grafici in SVG, senza librerie)

export function truncateLabel(name, max = 16) {
  return name.length > max ? name.slice(0, max - 1).trimEnd() + '…' : name
}

// Scala dell'asse Y con valori interi «tondi»: 0, 1, 2… oppure 0, 5, 10… oppure 0, 500, 1000…
export function yScale(maxCount) {
  const max = Math.max(1, Math.ceil(maxCount))
  const raw = max / 5
  const pow = 10 ** Math.floor(Math.log10(raw))
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw))
  const top = Math.ceil(max / step) * step
  const ticks = []
  for (let v = 0; v <= top; v += step) ticks.push(v)
  return { top, step, ticks }
}

// Posizione di assi e barre; con molte voci il grafico si allarga (e scorre in orizzontale)
export function barLayout(
  items,
  { slot = 52, height = 420, top = 22, left = 52, right = 16, bottom = 100, minWidth = 560 } = {},
) {
  const max = Math.max(0, ...items.map((i) => i.count))
  const scale = yScale(max)
  const plotW = Math.max(minWidth - left - right, items.length * slot)
  const plotH = height - top - bottom
  const slotW = plotW / Math.max(items.length, 1)
  const barW = Math.min(36, slotW * 0.7)
  const bars = items.map((item, i) => {
    const h = (item.count / scale.top) * plotH
    const cx = left + slotW * (i + 0.5)
    return {
      name: item.name,
      count: item.count,
      label: truncateLabel(item.name),
      cx,
      x: cx - barW / 2,
      y: top + plotH - h,
      w: barW,
      h,
    }
  })
  const ticks = scale.ticks.map((value) => ({ value, y: top + plotH - (value / scale.top) * plotH }))
  return {
    width: left + plotW + right,
    height,
    plot: { x: left, y: top, w: plotW, h: plotH },
    bars,
    ticks,
  }
}

// Segmenti dell'anello come cerchi con tratteggio; il primo parte dall'alto
export function donutSegments(slices, r) {
  const total = slices.reduce((sum, s) => sum + s.count, 0)
  const circumference = 2 * Math.PI * r
  let used = 0
  const segments = total
    ? slices
        .filter((s) => s.count > 0)
        .map((s) => {
          const fraction = s.count / total
          const dash = fraction * circumference
          const segment = { ...s, pct: fraction * 100, dash, gap: circumference - dash, offset: -used }
          used += dash
          return segment
        })
    : []
  return { total, circumference, segments }
}

// 66,7%  ·  50%
export function fmtPct(pct) {
  const rounded = Math.round(pct * 10) / 10
  return `${String(rounded).replace('.', ',')}%`
}