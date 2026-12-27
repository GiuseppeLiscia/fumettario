import { useEffect, useRef, useState } from 'react'
import { BrowserMultiFormatReader } from '@zxing/browser'
import { readAddon, readEan13 } from './lib/ean5'
import { BarcodeFormat, DecodeHintType, ResultMetadataType } from '@zxing/library'

const hints = new Map([
  [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A]],
  [DecodeHintType.TRY_HARDER, true], // legge anche il codice girato di 90 gradi
])

export default function Scanner({ onResult, onClose }) {
  const videoRef = useRef(null)
  const [error, setError] = useState('')
  const [partial, setPartial] = useState(false)

  useEffect(() => {
    let controls
    let cancelled = false
    let done = false
    let first = ''
    let timer
    let poll
    const canvas = document.createElement('canvas')
    const reader = new BrowserMultiFormatReader(hints)

    const finish = (code) => {
      if (done) return
      done = true
      clearTimeout(timer)
      clearInterval(poll)
      controls?.stop()
      onResult(code)
    }
    const accept = (code, addon) => {
      if (done) return
      if (!code.startsWith('977') || addon) {
        finish(code + (addon ?? ''))
      } else if (!first) {
        // periodico senza codice aggiuntivo: si aspetta ancora qualche secondo
        first = code
        setPartial(true)
        timer = setTimeout(() => finish(first), 10000)
      }
    }

    // lettore proprio sui fotogrammi: codice girato e 5 cifre aggiuntive
    poll = setInterval(() => {
      const video = videoRef.current
      if (done || !video?.videoWidth) return
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      const context = canvas.getContext('2d', { willReadFrequently: true })
      context.drawImage(video, 0, 0)
      const image = context.getImageData(0, 0, canvas.width, canvas.height)
      if (!first) {
        const code = readEan13(image)
        if (code) accept(code, null)
      }
      if (first) {
        const extra = readAddon(image)
        if (extra) finish(first + extra)
      }
    }, 250)

    reader
      .decodeFromConstraints(
        // risoluzione alta: le barre del codice aggiuntivo sono sottili
        { video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } },
        videoRef.current,
        (result) => {
          // le cifre aggiuntive (numero dell'albo nei periodici) arrivano a parte
          if (result) accept(result.getText(), result.getResultMetadata()?.get(ResultMetadataType.UPC_EAN_EXTENSION))
        },
      )
      .then((c) => {
        if (cancelled) c.stop()
        else controls = c
      })
      .catch(() => setError('Impossibile usare la fotocamera. Controlla i permessi del browser.'))

    return () => {
      cancelled = true
      done = true
      clearTimeout(timer)
      clearInterval(poll)
      controls?.stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="scanner">
      <video ref={videoRef} muted playsInline />
      <p>{error || (partial ? 'Codice letto: inquadra anche il piccolo codice accanto' : 'Inquadra il codice a barre dell\'albo')}</p>
      <button type="button" onClick={onClose}>Annulla</button>
    </div>
  )
}