import { useEffect, useRef, useState } from 'react'
import { BrowserMultiFormatReader } from '@zxing/browser'
import { BarcodeFormat, DecodeHintType } from '@zxing/library'

const hints = new Map([
  [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A]],
])

export default function Scanner({ onResult, onClose }) {
  const videoRef = useRef(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let controls
    let cancelled = false
    const reader = new BrowserMultiFormatReader(hints)

    reader
      .decodeFromConstraints(
        { video: { facingMode: 'environment' } },
        videoRef.current,
        (result, _err, ctrl) => {
          if (result) {
            ctrl.stop()
            onResult(result.getText())
          }
        },
      )
      .then((c) => {
        if (cancelled) c.stop()
        else controls = c
      })
      .catch(() => setError('Impossibile usare la fotocamera. Controlla i permessi del browser.'))

    return () => {
      cancelled = true
      controls?.stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="scanner">
      <video ref={videoRef} muted playsInline />
      <p>{error || 'Inquadra il codice a barre dell\'albo'}</p>
      <button type="button" onClick={onClose}>Annulla</button>
    </div>
  )
}