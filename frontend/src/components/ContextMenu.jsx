import { useState } from 'react'

export function ContextMenu({ x, y, row, actions, count = 1 }) {
  const multi = count > 1
  const [sub, setSub] = useState(false)
  const { copy, issue, series } = row
  const left = Math.max(4, Math.min(x, window.innerWidth - 280))
  const top = Math.max(4, Math.min(y, window.innerHeight - 330))
  const flip = left + 280 + 200 > window.innerWidth

  const item = (icon, label, onClick, { kbd, disabled } = {}) => (
    <button type="button" role="menuitem" disabled={disabled} onClick={onClick}>
      <span className="ico">{icon}</span>
      <span>{label}</span>
      {kbd && <span className="kbd">{kbd}</span>}
    </button>
  )

  return (
    <div
      className="ctx"
      style={{ left, top }}
      role="menu"
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="ctx-head">
        {multi ? `${count} albi selezionati` : `${series.title} #${issue.number}`}
      </div>
      {item('✏️', 'Modifica…', actions.edit, { kbd: 'Ctrl+Invio', disabled: multi })}
      {item('📄', 'Duplica come nuovo albo', actions.duplicate, { disabled: multi })}
      {item('🔄', 'Aggiorna dai database', actions.refresh, { disabled: multi })}
      {item('🗑️', multi ? `Rimuovi ${count} fumetti…` : 'Rimuovi…', actions.remove)}
      <hr />
      {item('🔍', 'Cerca immagine copertina', actions.searchCover, { disabled: multi })}
      {item('🖼️', 'Carica copertina da file…', actions.uploadCover, { disabled: multi })}
      <hr />
      <div
        className="sub-wrap"
        onMouseEnter={() => !multi && setSub(true)}
        onMouseLeave={() => setSub(false)}
      >
        <button
          type="button"
          role="menuitem"
          aria-haspopup="true"
          disabled={multi}
          onClick={(e) => {
            e.stopPropagation()
            setSub((s) => !s)
          }}
        >
          <span className="ico">🏷️</span>
          <span>Cambia lo status a</span>
          <span className="kbd">▸</span>
        </button>
        {sub && !multi && (
          <div className={'submenu' + (flip ? ' flip' : '')} role="menu">
            <button type="button" role="menuitem" onClick={() => actions.setStatus('owned')}>
              <span className="ico">{copy.status === 'owned' ? '✓' : ''}</span>
              <span>Posseduto</span>
            </button>
            <button type="button" role="menuitem" onClick={() => actions.setStatus('wishlist')}>
              <span className="ico">{copy.status === 'wishlist' ? '✓' : ''}</span>
              <span>Lista desideri</span>
            </button>
          </div>
        )}
      </div>
    </div>
  )
}