// Stampa vera: il documento va in un riquadro nascosto e si apre la finestra di stampa del browser.

// Aspetta che le immagini (le copertine) siano arrivate o abbiano fallito, ma non all'infinito
export function waitForImages(doc, timeoutMs = 30000) {
  const pending = [...doc.images].filter((img) => !img.complete)
  if (!pending.length) return Promise.resolve()
  return new Promise((resolve) => {
    let left = pending.length
    const done = () => {
      left -= 1
      if (left <= 0) {
        clearTimeout(timer)
        resolve()
      }
    }
    const timer = setTimeout(resolve, timeoutMs)
    pending.forEach((img) => {
      img.addEventListener('load', done, { once: true })
      img.addEventListener('error', done, { once: true })
    })
  })
}

export async function printHtml(html) {
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
  frame.srcdoc = html
  document.body.appendChild(frame)
  try {
    await new Promise((resolve, reject) => {
      frame.addEventListener('load', resolve, { once: true })
      setTimeout(() => reject(new Error('Impossibile preparare la stampa.')), 15000)
    })
    await waitForImages(frame.contentDocument)
    if (window.fumettarioPrint) {
      // sul telefono la pagina va alla stampa di Android
      await window.fumettarioPrint(frame.contentDocument)
      return
    }
    const win = frame.contentWindow
    win.focus()
    win.print() // si ferma finché la finestra di stampa del browser è aperta
  } finally {
    setTimeout(() => frame.remove(), 1000)
  }
}

export const mmToPx = (mm) => (mm / 25.4) * 96