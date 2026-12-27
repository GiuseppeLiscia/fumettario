// Tasto «indietro» di Android: chiude il livello più in alto dell'interfaccia (finestra, menu, dettaglio di un albo).
// Restituisce false se non c'è niente da chiudere: allora l'app si mette in secondo piano invece di uscire.
// `doc` e `makeEscape` si passano da fuori così la logica si prova senza browser.
export function closeTopLayer(doc, makeEscape) {
  // 1. finestre (importazioni, database, filtri...): chiudono tutte con il tasto Esc
  if (doc.querySelector('[role="dialog"], .modal-backdrop, .colpick-backdrop')) {
    doc.body.dispatchEvent(makeEscape())
    return true
  }
  // 2. cassetto del menu
  const menu = doc.querySelector('button[aria-label="Chiudi il menu"]')
  if (menu) {
    menu.click()
    return true
  }
  // 3. dettaglio di un albo (vista stretta)
  const detail = doc.querySelector('.m-detail-close')
  if (detail) {
    detail.click()
    return true
  }
  return false
}
