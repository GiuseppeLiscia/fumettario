import { useEffect, useState } from 'react'
import { useCreditSuggestions } from '../hooks'
import { CREATOR_ROLES, suggestSort } from '../lib/credits'

function RoleMenu({ onPick }) {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    const onKey = (e) => { if (e.key === 'Escape') close() }
    window.addEventListener('click', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="menu-wrap">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          setOpen((o) => !o)
        }}
      >
        + Aggiungi creatore
      </button>
      {open && (
        <div className="menu-pop" role="menu">
          {CREATOR_ROLES.map((role) => (
            <button type="button" role="menuitem" key={role} onClick={() => onPick(role)}>
              {role}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function CreditsTab({ f, setF }) {
  const suggestions = useCreditSuggestions()

  const addRow = (key, row) => setF((prev) => ({ ...prev, [key]: [...prev[key], row] }))
  const removeRow = (key, i) =>
    setF((prev) => ({ ...prev, [key]: prev[key].filter((_, idx) => idx !== i) }))
  const patchRow = (key, i, patch) =>
    setF((prev) => ({
      ...prev,
      [key]: prev[key].map((r, idx) => (idx === i ? { ...r, ...patch } : r)),
    }))

  const onCreatorName = (i, value) => {
    const match = suggestions.creators.find(
      (s) => s.name.toLowerCase() === value.trim().toLowerCase(),
    )
    setF((prev) => ({
      ...prev,
      creators: prev.creators.map((r, idx) => {
        if (idx !== i) return r
        const next = { ...r, name: value }
        if (!r.sortName || r.sortName === suggestSort(r.name)) {
          next.sortName = match?.sort_name || suggestSort(value)
        }
        return next
      }),
    }))
  }

  const onCharacterName = (i, value) => {
    const match = suggestions.characters.find(
      (s) => s.name.toLowerCase() === value.trim().toLowerCase(),
    )
    setF((prev) => ({
      ...prev,
      characters: prev.characters.map((r, idx) => {
        if (idx !== i) return r
        return {
          ...r,
          name: value,
          sortName: !r.sortName || r.sortName === r.name ? match?.sort_name || value : r.sortName,
          realName: r.realName || match?.real_name || '',
        }
      }),
    }))
  }

  const creatorNames = [...new Set(suggestions.creators.map((s) => s.name))]
  const characterNames = [...new Set(suggestions.characters.map((s) => s.name))]

  return (
    <div className="credits">
      <div className="credits-box">
        <div className="credits-head">
          <span>Creatori</span>
          <RoleMenu
            onPick={(role) => addRow('creators', { role, name: '', sortName: '' })}
          />
        </div>
        <div className="credits-scroll">
          <table className="credits-table">
            <thead>
              <tr>
                <th>Ruolo</th>
                <th>Nome visualizzato</th>
                <th>Nome classificazione</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {f.creators.map((c, i) => (
                <tr key={i}>
                  <td>
                    <span className="credits-cell-label">Ruolo</span>
                    <select
                      value={c.role}
                      onChange={(e) => patchRow('creators', i, { role: e.target.value })}
                    >
                      {(CREATOR_ROLES.includes(c.role) ? CREATOR_ROLES : [c.role, ...CREATOR_ROLES]).map(
                        (r) => (
                          <option key={r} value={r}>{r}</option>
                        ),
                      )}
                    </select>
                  </td>
                  <td>
                    <span className="credits-cell-label">Nome visualizzato</span>
                    <input
                      list="creator-names"
                      value={c.name}
                      onChange={(e) => onCreatorName(i, e.target.value)}
                    />
                  </td>
                  <td>
                    <span className="credits-cell-label">Nome classificazione</span>
                    <input
                      value={c.sortName}
                      onChange={(e) => patchRow('creators', i, { sortName: e.target.value })}
                    />
                  </td>
                  <td>
                    <button type="button" title="Rimuovi" onClick={() => removeRow('creators', i)}>✕</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {f.creators.length === 0 && (
          <p className="credits-empty">Nessun creatore: usa «Aggiungi creatore».</p>
        )}
        <datalist id="creator-names">
          {creatorNames.map((n) => <option key={n} value={n} />)}
        </datalist>
      </div>

      <div className="credits-box">
        <div className="credits-head">
          <span>Personaggi</span>
          <button
            type="button"
            onClick={() => addRow('characters', { name: '', sortName: '', realName: '' })}
          >
            + Aggiungi personaggio
          </button>
        </div>
        <div className="credits-scroll">
          <table className="credits-table">
            <thead>
              <tr>
                <th>Nome</th>
                <th>Nome classificazione</th>
                <th>Real Name</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {f.characters.map((c, i) => (
                <tr key={i}>
                  <td>
                    <span className="credits-cell-label">Nome</span>
                    <input
                      list="character-names"
                      value={c.name}
                      onChange={(e) => onCharacterName(i, e.target.value)}
                    />
                  </td>
                  <td>
                    <span className="credits-cell-label">Nome classificazione</span>
                    <input
                      value={c.sortName}
                      onChange={(e) => patchRow('characters', i, { sortName: e.target.value })}
                    />
                  </td>
                  <td>
                    <span className="credits-cell-label">Real Name</span>
                    <input
                      value={c.realName}
                      onChange={(e) => patchRow('characters', i, { realName: e.target.value })}
                    />
                  </td>
                  <td>
                    <button type="button" title="Rimuovi" onClick={() => removeRow('characters', i)}>✕</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {f.characters.length === 0 && (
          <p className="credits-empty">Nessun personaggio: usa «Aggiungi personaggio».</p>
        )}
        <datalist id="character-names">
          {characterNames.map((n) => <option key={n} value={n} />)}
        </datalist>
      </div>
    </div>
  )
}
