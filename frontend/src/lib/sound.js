// Beep breve alla scansione di un codice a barre
export function playBeep() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext
    if (!Ctx) return
    const ctx = new Ctx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'square'
    osc.frequency.value = 1200
    gain.gain.value = 0.08
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.onended = () => ctx.close()
    osc.start()
    osc.stop(ctx.currentTime + 0.12)
  } catch {
    // nessun audio disponibile: la scansione funziona lo stesso
  }
}