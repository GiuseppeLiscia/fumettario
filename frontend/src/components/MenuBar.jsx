import { useEffect, useState } from 'react'
import { api } from '../api'
import { getCommandState, sendCommand, useCommandState } from '../lib/commands'
import {
  DeleteDatabaseDialog,
  NewDatabaseDialog,
  OpenDatabaseDialog,
} from './DatabaseDialogs'
import { ExportDialog } from './ExportDialog'
import { ImportDialog } from './ImportDialog'
import { ListManagerDialog } from './ListManagerDialog'
import { FilterDialog } from './FilterDialog'
import { setFilterState, useFilterState } from '../lib/filterStore'
import { FOLDER_GROUPS } from '../lib/folders'
import { LAYOUT_OPTIONS, THEME_OPTIONS, setViewState, useViewState } from '../lib/viewStore'
import { LIST_MODES } from '../lib/listColumns'
import { LoansDialog } from './LoansDialog'
import { HelpDialog } from './HelpDialog'
import { AboutDialog } from './AboutDialog'
import { MissingDialog } from './MissingDialog'
import { StatsDialog } from './StatsDialog'
import { SettingsDialog } from './SettingsDialog'
import { AccountDialog } from './AccountDialog'
import { setLanguage, useLanguage } from '../lib/i18n'

const TOP_MENUS = ['File', 'Modifica', 'Cerca', 'Visualizza', 'Prestiti', 'Strumenti', 'Aiuto']
const ENABLED_MENUS = ['File', 'Modifica', 'Cerca', 'Visualizza', 'Prestiti', 'Strumenti', 'Aiuto']

function MenuItem({ icon, label, shortcut, arrow, disabled, onClick }) {
  return (
    <button type="button" role="menuitem" disabled={disabled} onClick={onClick}>
      <span className="ico">{icon}</span>
      <span>{label}</span>
      {(shortcut || arrow) && <span className="kbd">{shortcut ?? '▸'}</span>}
    </button>
  )
}

export function MenuBar({ onLogout, onAddComic }) {
  const [openMenu, setOpenMenu] = useState(null)
  const [dialog, setDialog] = useState(null)
  const [importKind, setImportKind] = useState(null)
  const [exportKind, setExportKind] = useState(null)
  const [active, setActive] = useState('')
  const [message, setMessage] = useState('')
  const selection = useCommandState()
  const view = useViewState()
  const filterState = useFilterState()
  const { lang, languages } = useLanguage()

  const toggleFilter = () => {
    if (!filterState.filter) {
      setDialog('filter')
      return
    }
    setFilterState({ enabled: !filterState.enabled })
  }

  useEffect(() => {
    api.databases().then((info) => setActive(info.active)).catch(() => {})
  }, [])

  useEffect(() => {
    if (active) document.title = `${active} — Fumettario`
  }, [active])

  useEffect(() => {
    if (!openMenu) return
    const close = () => setOpenMenu(null)
    const onKey = (e) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('click', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [openMenu])

  // I messaggi che finiscono con «…» restano finché non vengono sostituiti
  useEffect(() => {
    if (!message || message.endsWith('…')) return
    const t = setTimeout(() => setMessage(''), 7000)
    return () => clearTimeout(t)
  }, [message])

  // Salva database: scarica il backup nella cartella dei download
  const saveDatabase = () => {
    setMessage('Preparazione del file di backup. Controlla i download del browser.')
    const link = document.createElement('a')
    link.href = '/api/databases/export'
    link.download = ''
    document.body.appendChild(link)
    link.click()
    link.remove()
  }

  // Salva database come: finestra di Windows per scegliere cartella e nome
  const saveDatabaseAs = async () => {
    if (!('showSaveFilePicker' in window)) {
      setMessage(
        'Questo browser non permette di scegliere la cartella da qui: uso il download normale.',
      )
      saveDatabase()
      return
    }

    let handle
    try {
      handle = await window.showSaveFilePicker({
        suggestedName: `${active || 'Fumettario'}.fumettario`,
        types: [
          {
            description: 'Database Fumettario',
            accept: { 'application/octet-stream': ['.fumettario'] },
          },
        ],
      })
    } catch (err) {
      if (err.name !== 'AbortError') {
        setMessage(`Impossibile aprire la finestra di salvataggio: ${err.message}`)
      }
      return
    }

    setMessage('Salvataggio in corso…')
    try {
      const res = await fetch('/api/databases/export')
      if (!res.ok || !res.body) throw new Error('il server non ha creato il file')
      const writable = await handle.createWritable()
      await res.body.pipeTo(writable)
      setMessage(`Database salvato come «${handle.name}».`)
    } catch (err) {
      setMessage(`Salvataggio non riuscito: ${err.message}`)
    }
  }

  // Scorciatoie: Ctrl+S salva, Ctrl+Maiusc+S salva come, Ctrl+O apre
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      const key = e.key.toLowerCase()
      if (key === 's') {
        e.preventDefault()
        if (e.shiftKey) saveDatabaseAs()
        else saveDatabase()
      } else if (key === 'o' && !e.shiftKey) {
        e.preventDefault()
        setDialog('open')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // F5: aggiorna la collezione senza ricaricare la pagina
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'F5' || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
      if (!getCommandState().collectionActive) return // altrove F5 ricarica la pagina come sempre
      e.preventDefault()
      sendCommand('refresh')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  // F1: apre la guida (se non c'è già una finestra aperta)
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'F1' || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
      e.preventDefault()
      if (document.querySelector('.modal-backdrop')) return
      setDialog('help')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  const pick = (action) => () => {
    setOpenMenu(null)
    action()
  }

  return (
    <>
      <div className="menubar" role="menubar">
        {TOP_MENUS.map((name) => (
          <div className="menu-top" key={name}>
            <button
              type="button"
              role="menuitem"
              disabled={!ENABLED_MENUS.includes(name)}
              className={openMenu === name ? 'open' : ''}
              onClick={(e) => {
                e.stopPropagation()
                setOpenMenu(openMenu === name ? null : name)
              }}
            >
              {name}
            </button>

            {name === 'File' && openMenu === 'File' && (
              <div className="menu-drop" role="menu">
                <MenuItem icon="🆕" label="Nuovo database…" onClick={pick(() => setDialog('new'))} />
                <MenuItem
                  icon="📂"
                  label="Apri database…"
                  shortcut="Ctrl+O"
                  onClick={pick(() => setDialog('open'))}
                />
                <MenuItem
                  icon="💾"
                  label="Salva database"
                  shortcut="Ctrl+S"
                  onClick={pick(saveDatabase)}
                />
                <MenuItem
                  icon="💾"
                  label="Salva database come…"
                  shortcut="Ctrl+Maiusc+S"
                  onClick={pick(saveDatabaseAs)}
                />
                <MenuItem
                  icon="🗑️"
                  label="Elimina database…"
                  onClick={pick(() => setDialog('delete'))}
                />
                <hr />
                <MenuItem
                  icon="🖨️"
                  label="Stampa…"
                  shortcut="Ctrl+P"
                  onClick={pick(() => window.dispatchEvent(new Event('fumettario:print')))}
                />
                <hr />
                <div className="menu-sub-wrap">
                  <MenuItem
                    icon="📥"
                    label="Importa da"
                    arrow
                    onClick={(e) => e.stopPropagation()}
                  />
                  <div className="menu-sub" role="menu">
                    <MenuItem
                      icon="🧾"
                      label="File XML (anche Comic Collector)…"
                      onClick={pick(() => setImportKind('xml'))}
                    />
                    <MenuItem
                      icon="📄"
                      label="File di testo (TXT)…"
                      onClick={pick(() => setImportKind('txt'))}
                    />
                  </div>
                </div>
                <div className="menu-sub-wrap">
                  <MenuItem
                    icon="📤"
                    label="Esporta come"
                    arrow
                    onClick={(e) => e.stopPropagation()}
                  />
                  <div className="menu-sub" role="menu">
                    <MenuItem
                      icon="🧾"
                      label="File XML…"
                      onClick={pick(() => setExportKind('xml'))}
                    />
                    <MenuItem
                      icon="📄"
                      label="File di testo (TXT)…"
                      onClick={pick(() => setExportKind('txt'))}
                    />
                  </div>
                </div>
                <hr />
                <MenuItem icon="🚪" label="Esci" onClick={pick(onLogout)} />
              </div>
            )}

            {name === 'Modifica' && openMenu === 'Modifica' && (
              <div className="menu-drop" role="menu">
                <MenuItem icon="➕" label="Aggiungi un fumetto" onClick={pick(onAddComic)} />
                <MenuItem
                  icon="✏️"
                  label="Modifica un fumetto"
                  shortcut="Ctrl+Invio"
                  disabled={selection.selectedCount !== 1}
                  onClick={pick(() => sendCommand('edit'))}
                />
                <MenuItem
                  icon="📄"
                  label="Duplica un fumetto"
                  disabled={selection.selectedCount !== 1}
                  onClick={pick(() => sendCommand('duplicate'))}
                />
                <MenuItem
                  icon="🗑️"
                  label={
                    selection.selectedCount > 1
                      ? `Rimuovi ${selection.selectedCount} fumetti`
                      : 'Rimuovi un fumetto'
                  }
                  disabled={selection.selectedCount < 1}
                  onClick={pick(() => sendCommand('remove'))}
                />
                <hr />
                <MenuItem
                  icon="🗂️"
                  label="Gestisci Liste"
                  onClick={pick(() => setDialog('lists'))}
                />
                <MenuItem
                  icon="☑️"
                  label="Seleziona Tutti"
                  shortcut="Ctrl+A"
                  disabled={selection.rowCount < 1}
                  onClick={pick(() => sendCommand('selectAll'))}
                />
                <hr />
              </div>
            )}
            {name === 'Cerca' && openMenu === 'Cerca' && (
              <div className="menu-drop" role="menu">
                <MenuItem
                  icon="🔎"
                  label="Imposta Filtro…"
                  onClick={pick(() => setDialog('filter'))}
                />
                <MenuItem
                  icon={filterState.enabled ? '✅' : '⬜'}
                  label="Filtro On/Off"
                  shortcut={filterState.enabled ? 'On' : 'Off'}
                  onClick={pick(toggleFilter)}
                />
              </div>
            )}
            {name === 'Visualizza' && openMenu === 'Visualizza' && (
              <div className="menu-drop" role="menu">
                <div className="menu-sub-wrap">
                  <MenuItem
                    icon="📁"
                    label="Cartelle"
                    arrow
                    onClick={(e) => e.stopPropagation()}
                  />
                  <div className="menu-sub" role="menu">
                    {FOLDER_GROUPS.map((group) => (
                      <div className="menu-sub-wrap" key={group.label}>
                        <MenuItem
                          icon=""
                          label={group.label}
                          arrow
                          onClick={(e) => e.stopPropagation()}
                        />
                        <div className="menu-sub" role="menu">
                          {group.items.map((item) => (
                            <MenuItem
                              key={item.id}
                              icon={view.folderBy === item.id ? '✓' : ''}
                              label={item.label}
                              disabled={item.disabled}
                              onClick={pick(() => setViewState({ folderBy: item.id }))}
                            />
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                <hr />
                <div className="menu-sub-wrap">
                  <MenuItem
                    icon="📋"
                    label="Vista lista"
                    arrow
                    onClick={(e) => e.stopPropagation()}
                  />
                  <div className="menu-sub" role="menu">
                    {LIST_MODES.map((mode) => (
                      <MenuItem
                        key={mode.id}
                        icon={view.listMode === mode.id ? '✓' : ''}
                        label={mode.label}
                        onClick={pick(() => setViewState({ listMode: mode.id }))}
                      />
                    ))}
                  </div>
                </div>
                <div className="menu-sub-wrap">
                  <MenuItem
                    icon="🎨"
                    label="Tema"
                    arrow
                    onClick={(e) => e.stopPropagation()}
                  />
                  <div className="menu-sub" role="menu">
                    {THEME_OPTIONS.map((theme) => (
                      <MenuItem
                        key={theme.id}
                        icon={view.theme === theme.id ? '✓' : ''}
                        label={theme.label}
                        onClick={pick(() => setViewState({ theme: theme.id }))}
                      />
                    ))}
                  </div>
                </div>
                <div className="menu-sub-wrap">
                  <MenuItem
                    icon="🖥️"
                    label="Layout Schermo"
                    arrow
                    onClick={(e) => e.stopPropagation()}
                  />
                  <div className="menu-sub" role="menu">
                    {LAYOUT_OPTIONS.map((opt) => (
                      <MenuItem
                        key={opt.id}
                        icon={view.layout === opt.id ? '✓' : ''}
                        label={opt.label}
                        onClick={pick(() => setViewState({ layout: opt.id }))}
                      />
                    ))}
                    <hr />
                    <MenuItem
                      icon={view.showFolders ? '' : '✓'}
                      label="Nascondi Pannello Cartelle"
                      onClick={pick(() => setViewState({ showFolders: !view.showFolders }))}
                    />
                    <MenuItem
                      icon={view.showDetails ? '' : '✓'}
                      label="Nascondi Pannello Dettagli"
                      onClick={pick(() => setViewState({ showDetails: !view.showDetails }))}
                    />
                  </div>
                </div>
                <hr />
                <MenuItem
                  icon="🔄"
                  label="Aggiorna"
                  shortcut="F5"
                  onClick={pick(() => sendCommand('refresh'))}
                />
              </div>
            )}
            {name === 'Prestiti' && openMenu === 'Prestiti' && (
              <div className="menu-drop" role="menu">
                <MenuItem
                  icon="📤"
                  label="Presta Fumetto…"
                  disabled={!selection.canLend}
                  onClick={pick(() => sendCommand('lend'))}
                />
                <MenuItem
                  icon="📥"
                  label="Restituzione Fumetto…"
                  disabled={!selection.canReturn}
                  onClick={pick(() => sendCommand('return'))}
                />
                <MenuItem
                  icon="📋"
                  label="Gestione Prestiti…"
                  onClick={pick(() => setDialog('loans'))}
                />
              </div>
            )}
            {name === 'Strumenti' && openMenu === 'Strumenti' && (
              <div className="menu-drop" role="menu">
                <MenuItem
                  icon="🔎"
                  label="Fumetti mancanti…"
                  onClick={pick(() => setDialog('missing'))}
                />
                <MenuItem
                  icon="📊"
                  label="Statistiche…"
                  onClick={pick(() => setDialog('stats'))}
                />
                <hr />
                <MenuItem
                  icon="⚙️"
                  label="Impostazioni…"
                  onClick={pick(() => setDialog('settings'))}
                />
                <MenuItem
                  icon="👤"
                  label="Gestione Account…"
                  onClick={pick(() => setDialog('account'))}
                />
                <div className="menu-sub-wrap">
                  <MenuItem icon="🌐" label="Lingua" onClick={() => {}} />
                  <div className="menu-sub" role="menu">
                    {languages.map((l) => (
                      <MenuItem
                        key={l.code}
                        icon={l.code === lang ? '✓' : ''}
                        label={l.name}
                        onClick={pick(() => setLanguage(l.code))}
                      />
                    ))}
                  </div>
                </div>
              </div>
            )}
            {name === 'Aiuto' && openMenu === 'Aiuto' && (
              <div className="menu-drop" role="menu">
                <MenuItem
                  icon="❓"
                  label="Guida di Fumettario…"
                  shortcut="F1"
                  onClick={pick(() => setDialog('help'))}
                />
                <hr />
                <MenuItem
                  icon="ℹ️"
                  label="A proposito di…"
                  onClick={pick(() => setDialog('about'))}
                />
              </div>
            )}
          </div>
        ))}
        <span className="menu-info">{message || (active && `Database: ${active}`)}</span>
      </div>

      {dialog === 'new' && <NewDatabaseDialog onClose={() => setDialog(null)} />}
      {dialog === 'open' && <OpenDatabaseDialog onClose={() => setDialog(null)} />}
      {dialog === 'delete' && <DeleteDatabaseDialog onClose={() => setDialog(null)} />}
      {dialog === 'lists' && <ListManagerDialog onClose={() => setDialog(null)} />}
      {dialog === 'filter' && <FilterDialog onClose={() => setDialog(null)} />}
      {dialog === 'loans' && <LoansDialog onClose={() => setDialog(null)} />}
      {dialog === 'help' && <HelpDialog onClose={() => setDialog(null)} />}
      {dialog === 'about' && <AboutDialog onClose={() => setDialog(null)} />}
      {dialog === 'missing' && <MissingDialog onClose={() => setDialog(null)} />}
      {dialog === 'stats' && <StatsDialog onClose={() => setDialog(null)} />}
      {dialog === 'settings' && <SettingsDialog onClose={() => setDialog(null)} />}
      {dialog === 'account' && (
        <AccountDialog
          onClose={() => setDialog(null)}
          onLogout={onLogout}
          onSaved={({ usernameChanged }) => {
            if (usernameChanged) window.location.reload()
          }}
        />
      )}
      {importKind && <ImportDialog kind={importKind} onClose={() => setImportKind(null)} />}
      {exportKind && (
        <ExportDialog kind={exportKind} name={active} onClose={() => setExportKind(null)} />
      )}
    </>
  )
}