// Costruisce il documento da stampare (HTML con una <section> per pagina).
// Stesso risultato per anteprima e stampa. Tutto il testo dell'utente viene protetto (esc).
import { COLUMN_BY_KEY, IDENTITY_FMT, PAGE_TRIM, expandTokens, fontStack, headOf, layoutReport, normalizeSettings, weightOf } from './model.js'

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c])
const mm = (n) => `${Math.round(n * 1000) / 1000}mm`
// solo indirizzi di immagini normali: niente javascript: o altro
export const safeImage = (u) => (typeof u === 'string' && /^(https?:\/\/|\/(?!\/)|data:image\/(png|jpe?g|gif|webp);)/i.test(u.trim()) ? u.trim() : '')
const COVER_COL_MM = 9

function css(lay, st, mode) {
  const { box } = lay
  const sec = st[st.kind]
  const rep = sec.report
  const hfBorder = st.hf.line ? '0.2mm solid #888' : '0 none'
  return `
@page { size: ${mm(box.w)} ${mm(box.h)}; margin: 0 }
* { box-sizing: border-box }
html, body { margin: 0; padding: 0; background: #fff }
body { font-family: ${fontStack(rep.font)}; font-size: ${rep.size}pt; color: ${rep.color}; -webkit-print-color-adjust: exact; print-color-adjust: exact }
.page { width: ${mm(box.w)}; height: ${mm(box.h - PAGE_TRIM)}; padding: ${mm(box.mt)} ${mm(box.mr)} ${mm(box.mb)} ${mm(box.ml)}; display: flex; flex-direction: column; overflow: hidden; background: #fff; break-after: page; page-break-after: always }
.page:last-child { break-after: auto; page-break-after: auto }
.title { flex: none; height: ${mm(lay.titleH)}; display: flex; justify-content: space-between; align-items: flex-start; gap: 4mm; line-height: 1.25; font-size: ${rep.size + 4}pt; font-weight: 700 }
.title .d { font-size: ${rep.size}pt; font-weight: 400; white-space: nowrap }
.hf { flex: none; display: flex; gap: 3mm; font-size: ${st.hf.size}pt; line-height: 1.4 }
.hf span { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.hf .c { text-align: center } .hf .r { text-align: right }
.hf.head { height: ${mm(lay.headerH)}; border-bottom: ${hfBorder}; padding-bottom: 0.8mm; margin-bottom: 0 }
.hf.foot { height: ${mm(lay.footerH)}; border-top: ${hfBorder}; padding-top: 0.8mm; align-items: flex-end }
.body { flex: 1 1 auto; min-height: 0; overflow: hidden }
.empty { margin: 8mm 0; text-align: center; opacity: .7 }
table { width: 100%; border-collapse: collapse; table-layout: fixed }
th, td { padding: 0 1.2mm; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; vertical-align: middle; line-height: 1.25; text-align: left }
th { height: ${mm(lay.headH ?? 0)}; font-weight: 700; border-bottom: 0.3mm solid ${rep.color} }
tbody tr { height: ${mm(lay.rowH ?? 0)} }
td { border-bottom: 0.1mm solid #d4d4d4 }
th.r, td.r { text-align: right }
td.cv { padding: 0.8mm 1.2mm; text-align: center }
td.cv img { display: block; height: ${mm((lay.rowH ?? 0) - 2.2)}; max-width: ${mm(COVER_COL_MM - 2.4)}; margin: 0 auto; object-fit: contain }
${sec.zebra ? 'tbody tr:nth-child(even) td { background: #eceef2 }' : ''}
.grid { display: grid; width: 100%; height: ${mm(lay.bodyH)}; grid-template-columns: repeat(${lay.cols ?? 1}, minmax(0, 1fr)); grid-template-rows: repeat(${lay.rows ?? 1}, minmax(0, 1fr)) }
.cell { display: flex; flex-direction: column; min-width: 0; min-height: 0; padding: 1.2mm }
.cell .img { flex: 1 1 auto; min-height: 0; display: flex; align-items: center; justify-content: center; background: ${st.thumbs.bg}; overflow: hidden }
.cell .img img { max-width: 100%; max-height: 100%; object-fit: contain }
.cell .no { font-size: ${Math.max(5, rep.size - 1)}pt; opacity: .6; text-align: center; padding: 1mm }
.cell .cap { flex: none; height: ${mm(lay.capH ?? 0)}; padding-top: 0.8mm; line-height: 1.2; text-align: center; overflow: hidden }
.cell .cap div { white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
${mode === 'preview' ? `html { background: #8a9099 } body.preview { padding: 6mm 0 1mm; background: transparent } body.preview .page { margin: 0 auto 6mm; height: ${mm(box.h)}; box-shadow: 0 1px 8px #0008 }` : ''}`
}

export function buildDocument({ items, settings, setup, ctx = {}, mode = 'print', maxPages = Infinity, t = (x) => x, fmt = IDENTITY_FMT }) {
  const st = normalizeSettings(settings)
  const lay = layoutReport(items, st, setup)
  const sec = st[st.kind]
  const rep = { ...sec.report, title: t(sec.report.title) }
  const total = lay.pageCount
  const tokens = (n) => ({ titolo: rep.title, data: ctx.date ?? '', ora: ctx.time ?? '', pagina: n, pagine: total, totale: lay.total })
  const hf = (cls, conf, n) => {
    if (!conf.on) return ''
    const tk = tokens(n)
    return `<div class="hf ${cls}"><span class="l">${esc(expandTokens(t(conf.left), tk))}</span><span class="c">${esc(expandTokens(t(conf.center), tk))}</span><span class="r">${esc(expandTokens(t(conf.right), tk))}</span></div>`
  }

  let bodyOf
  if (st.kind === 'list') {
    const cols = sec.columns.map((k) => COLUMN_BY_KEY[k]).filter(Boolean)
    const coverPct = sec.cover ? (COVER_COL_MM / lay.box.cw) * 100 : 0
    const heads = cols.map((c) => t(headOf(c)))
    const weights = cols.map((c, i) => weightOf(c, heads[i]))
    const weight = weights.reduce((sum, w) => sum + w, 0)
    const widths = weights.map((w) => ((100 - coverPct) * w) / weight)
    const colgroup = `<colgroup>${sec.cover ? `<col style="width:${coverPct.toFixed(3)}%">` : ''}${widths.map((w) => `<col style="width:${w.toFixed(3)}%">`).join('')}</colgroup>`
    const head = `<thead><tr>${sec.cover ? '<th></th>' : ''}${cols.map((c, i) => `<th class="${c.align === 'right' ? 'r' : ''}">${esc(heads[i])}</th>`).join('')}</tr></thead>`
    bodyOf = (rows) =>
      rows.length
        ? `<table>${colgroup}${head}<tbody>${rows
            .map((row) => {
              const img = safeImage(row.issue?.cover_url)
              return `<tr>${sec.cover ? `<td class="cv">${img ? `<img src="${esc(img)}" alt="">` : ''}</td>` : ''}${cols
                .map((c) => {
                  const v = c.text(row, fmt)
                  return `<td class="${c.align === 'right' ? 'r' : ''}">${esc(['Sì', 'Posseduto', 'Lista desideri'].includes(v) ? t(v) : v)}</td>`
                })
                .join('')}</tr>`
            })
            .join('')}</tbody></table>`
        : `<p class="empty">${esc(t('Nessun fumetto da stampare'))}</p>`
  } else {
    bodyOf = (rows) =>
      rows.length
        ? `<div class="grid">${rows
            .map((row) => {
              const img = safeImage(row.issue?.cover_url)
              const first = `${row.series?.title ?? ''} #${row.issue?.number ?? ''}`.trim()
              const second = row.issue?.title || row.issue?.variant || ''
              return `<div class="cell"><div class="img">${img ? `<img src="${esc(img)}" alt="">` : `<div class="no">${esc(t('Senza copertina'))}</div>`}</div>${
                sec.caption ? `<div class="cap"><div>${esc(first)}</div><div>${esc(second)}</div></div>` : ''
              }</div>`
            })
            .join('')}</div>`
        : `<p class="empty">${esc(t('Nessun fumetto da stampare'))}</p>`
  }

  const shown = lay.pages.slice(0, maxPages)
  const pages = shown
    .map(
      (rows, i) =>
        `<section class="page">${hf('head', st.hf.header, i + 1)}<div class="title"><span class="t">${esc(rep.title)}</span>${
          rep.date ? `<span class="d">${esc(t('Creato il'))} ${esc(ctx.date ?? '')}</span>` : ''
        }</div><div class="body">${bodyOf(rows)}</div>${hf('foot', st.hf.footer, i + 1)}</section>`,
    )
    .join('')
  const html = `<!doctype html><html lang="it"><head><meta charset="utf-8"><title>${esc(rep.title)}</title><style>${css(lay, st, mode)}</style></head><body class="${mode}">${pages}</body></html>`
  return { html, pageCount: total, shown: shown.length, layout: lay }
}