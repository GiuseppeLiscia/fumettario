// Prova della logica del tasto «indietro» con un finto documento (nessun browser).
import assert from 'node:assert/strict'
import { closeTopLayer } from '../../phone/src/back.js'

const make = (present) => {
  const events = []
  const clicked = []
  const doc = {
    querySelector: (selector) => {
      for (const [key, name] of present) if (selector.includes(key)) return { click: () => clicked.push(name) }
      return null
    },
    body: { dispatchEvent: (e) => events.push(e.key) },
  }
  return { doc, events, clicked }
}
const escape = () => ({ key: 'Escape' })
let done = 0

{ // una finestra aperta: si chiude con Esc, prima del resto
  const t = make([['role="dialog"', 'finestra'], ['Chiudi il menu', 'menu'], ['m-detail-close', 'dettaglio']])
  assert.equal(closeTopLayer(t.doc, escape), true)
  assert.deepEqual([t.events, t.clicked], [['Escape'], []])
  done += 1
}
{ // il menu laterale
  const t = make([['Chiudi il menu', 'menu'], ['m-detail-close', 'dettaglio']])
  assert.equal(closeTopLayer(t.doc, escape), true)
  assert.deepEqual([t.events, t.clicked], [[], ['menu']])
  done += 1
}
{ // il dettaglio di un albo
  const t = make([['m-detail-close', 'dettaglio']])
  assert.equal(closeTopLayer(t.doc, escape), true)
  assert.deepEqual(t.clicked, ['dettaglio'])
  done += 1
}
{ // niente da chiudere: l'app va in secondo piano
  const t = make([])
  assert.equal(closeTopLayer(t.doc, escape), false)
  assert.deepEqual([t.events, t.clicked], [[], []])
  done += 1
}
console.log(`OK: ${done} prove superate`)
