import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'
import {
  DeleteDatabaseDialog,
  NewDatabaseDialog,
  OpenDatabaseDialog,
} from './DatabaseDialogs'
import { ExportDialog } from './ExportDialog'
import { FilterDialog } from './FilterDialog'
import { ImportDialog } from './ImportDialog'
import { ListManagerDialog } from './ListManagerDialog'
import { LoansDialog } from './LoansDialog'
import { HelpDialog } from './HelpDialog'
import { AboutDialog } from './AboutDialog'
import { MissingDialog } from './MissingDialog'
import { StatsDialog } from './StatsDialog'
import { SettingsDialog } from './SettingsDialog'
import { AccountDialog } from './AccountDialog'
import { sendCommand, useCommandState } from '../lib/commands'
import { LIST_MODES } from '../lib/listColumns'
import { setFilterState, useFilterState } from '../lib/filterStore'
import { THEME_OPTIONS, setViewState, useViewState } from '../lib/viewStore'
import { setLanguage, useLanguage } from '../lib/i18n'

// Voce del cassetto (alta almeno 44 px). `checked` = voce attiva (tema, lingua)
function Item({ icon, label, checked, disabled, onClick }) {
  return (
    <button
      type="button"
      className="mm-item"
      disabled={disabled}
      aria-current={checked ? 'true' : undefined}
      onClick={onClick}
    >
      {icon && (
        <span className="mm-ico" aria-hidden="true">
          {icon}
        </span>
      )}
      <span className="mm-label">{label}</span>
      {checked && (
        <span className="mm-check" aria-hidden="true">
          ✓
        </span>
      )}
    </button>
  )
}

// Sezione a fisarmonica: intestazione-pulsante + pannello
function Section({ id, title, open, onToggle, children }) {
  return (
    <section className="mm-section">
      <h3 className="mm-section-head">
        <button
          type="button"
          id={`mm-h-${id}`}
          className="mm-head"
          aria-expanded={open}
          aria-controls={`mm-p-${id}`}
          onClick={onToggle}
        >
          <span>{title}</span>
          <span className="mm-chev" aria-hidden="true">
            ▸
          </span>
        </button>
      </h3>
      <div
        id={`mm-p-${id}`}
        className="mm-panel"
        role="region"
        aria-labelledby={`mm-h-${id}`}
        hidden={!open}
      >
        {children}
      </div>
    </section>
  )
}

// Gruppo con titolo non cliccabile (al posto dei sottomenu che si aprono col mouse)
function Group({ id, icon, label, children }) {
  return (
    <div className="mm-group" role="group" aria-labelledby={`mm-g-${id}`}>
      <div className="mm-group-label" id={`mm-g-${id}`}>
        <span aria-hidden="true">{icon}</span>
        <span>{label}</span>
      </div>
      {children}
    </div>
  )
}

export function MobileMenu({ username, onLogout, onAddComic }) {
  const [open, setOpen] = useState(false)
  const [section, setSection] = useState(null)
  const [dialog, setDialog] = useState(null)
  const [importKind, setImportKind] = useState(null)
  const [exportKind, setExportKind] = useState(null)
  const [active, setActive] = useState('')
  const [message, setMessage] = useState('')
  const selection = useCommandState()
  const filterState = useFilterState()
  const view = useViewState()
  const { lang, languages } = useLanguage()
  const buttonRef = useRef(null)
  const drawerRef = useRef(null)

  useEffect(() => {
    api.databases().then((info) => setActive(info.active)).catch(() => {})
  }, [])

  useEffect(() => {
    if (active) document.title = `${active} — Fumettario`
  }, [active])

  // Il messaggio (es. «Preparazione del file di backup…») sparisce da solo
  useEffect(() => {
    if (!message) return
    const t = setTimeout(() => setMessage(''), 7000)
    return () => clearTimeout(t)
  }, [message])

  // Cassetto aperto: pagina sotto bloccata, Esc chiude, il focus resta nel cassetto
  useEffect(() => {
    if (!open) return
    const drawer = drawerRef.current
    const html = document.documentElement
    const prevHtml = html.style.overflow
    const prevBody = document.body.style.overflow
    html.style.overflow = 'hidden'
    document.body.style.overflow = 'hidden'
    drawer?.querySelector('.mm-close')?.focus()

    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(false)
        buttonRef.current?.focus()
        return
      }
      if (e.key !== 'Tab' || !drawer) return
      const focusable = [...drawer.querySelectorAll('button:not([disabled])')].filter(
        (el) => el.getClientRects().length > 0,
      )
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      html.style.overflow = prevHtml
      document.body.style.overflow = prevBody
    }
  }, [open])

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

  const openDrawer = () => {
    setSection(null)
    setOpen(true)
  }
  const closeDrawer = () => {
    setOpen(false)
    buttonRef.current?.focus()
  }
  // Chiude il cassetto PRIMA di eseguire la voce scelta (finestra, cambio tema, ecc.)
  const pick = (action) => () => {
    setOpen(false)
    action()
  }
  const toggleSection = (id) => () => setSection(section === id ? null : id)
  const closeDialog = () => setDialog(null)
  const toggleFilter = () => setFilterState({ enabled: !filterState.enabled })

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="mm-toggle"
        aria-label="Apri il menu"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="mm-drawer"
        onClick={openDrawer}
      >
        ☰
      </button>

      {createPortal(
        <>
          {open && (
            <div
              className="mm-overlay"
              onClick={(e) => {
                if (e.target === e.currentTarget) closeDrawer()
              }}
            >
              <div
                ref={drawerRef}
                id="mm-drawer"
                className="mm-drawer"
                role="dialog"
                aria-modal="true"
                aria-labelledby="mm-title"
              >
                <div className="mm-top">
                  <h2 id="mm-title" className="mm-title">
                    Menu
                  </h2>
                  <button
                    type="button"
                    className="mm-close"
                    aria-label="Chiudi il menu"
                    onClick={closeDrawer}
                  >
                    ✕
                  </button>
                </div>

                {active && (
                  <div className="mm-db">
                    <span>Database</span>
                    <strong translate="no">{active}</strong>
                  </div>
                )}

                <div className="mm-body">
                  <Section id="file" title="File" open={section === 'file'} onToggle={toggleSection('file')}>
                    <Item icon="🆕" label="Nuovo database…" onClick={pick(() => setDialog('new'))} />
                    <Item icon="📂" label="Apri database…" onClick={pick(() => setDialog('open'))} />
                    <Item icon="💾" label="Salva database" onClick={pick(saveDatabase)} />
                    <Item icon="🗑️" label="Elimina database…" onClick={pick(() => setDialog('delete'))} />
                    <Item
                      icon="🖨️"
                      label="Stampa…"
                      disabled={!selection.collectionActive}
                      onClick={pick(() => window.dispatchEvent(new Event('fumettario:print')))}
                    />
                    <Group id="import" icon="📥" label="Importa da">
                      <Item label="File XML (anche Comic Collector)…" onClick={pick(() => setImportKind('xml'))} />
                      <Item label="File di testo (TXT)…" onClick={pick(() => setImportKind('txt'))} />
                    </Group>
                    <Group id="export" icon="📤" label="Esporta come">
                      <Item label="File XML…" onClick={pick(() => setExportKind('xml'))} />
                      <Item label="File di testo (TXT)…" onClick={pick(() => setExportKind('txt'))} />
                    </Group>
                  </Section>

                  <Section id="edit" title="Modifica" open={section === 'edit'} onToggle={toggleSection('edit')}>
                    <Item icon="➕" label="Aggiungi un fumetto" onClick={pick(onAddComic)} />
                    <Item
                      icon="✏️"
                      label="Modifica un fumetto"
                      disabled={selection.selectedCount !== 1}
                      onClick={pick(() => sendCommand('edit'))}
                    />
                    <Item
                      icon="📄"
                      label="Duplica un fumetto"
                      disabled={selection.selectedCount !== 1}
                      onClick={pick(() => sendCommand('duplicate'))}
                    />
                    <Item
                      icon="🗑️"
                      label={
                        selection.selectedCount > 1
                          ? `Rimuovi ${selection.selectedCount} fumetti`
                          : 'Rimuovi un fumetto'
                      }
                      disabled={selection.selectedCount < 1}
                      onClick={pick(() => sendCommand('remove'))}
                    />
                    <Item icon="🗂️" label="Gestisci Liste" onClick={pick(() => setDialog('lists'))} />
                    <Item
                      icon="☑️"
                      label="Seleziona Tutti"
                      disabled={selection.rowCount < 1}
                      onClick={pick(() => sendCommand('selectAll'))}
                    />
                  </Section>

                  <Section id="search" title="Cerca" open={section === 'search'} onToggle={toggleSection('search')}>
                    <Item icon="🔎" label="Imposta Filtro…" onClick={pick(() => setDialog('filter'))} />
                    <Item
                      icon={filterState.enabled ? '✅' : '⬜'}
                      label="Filtro On/Off"
                      onClick={pick(toggleFilter)}
                    />
                  </Section>

                  <Section id="view" title="Visualizza" open={section === 'view'} onToggle={toggleSection('view')}>
                    <Group id="listmode" icon="📋" label="Vista lista">
                      {LIST_MODES.filter((mode) => mode.id === 'cards' || mode.id === 'covers').map((mode) => (
                        <Item
                          key={mode.id}
                          label={mode.label}
                          checked={mode.id === 'covers' ? view.listMode === 'covers' : view.listMode !== 'covers'}
                          onClick={pick(() => setViewState({ listMode: mode.id }))}
                        />
                      ))}
                    </Group>
                    <Group id="theme" icon="🎨" label="Tema">
                      {THEME_OPTIONS.map((theme) => (
                        <Item
                          key={theme.id}
                          label={theme.label}
                          checked={view.theme === theme.id}
                          onClick={pick(() => setViewState({ theme: theme.id }))}
                        />
                      ))}
                    </Group>
                  </Section>

                  <Section id="loans" title="Prestiti" open={section === 'loans'} onToggle={toggleSection('loans')}>
                    <Item
                      icon="📤"
                      label="Presta Fumetto…"
                      disabled={!selection.canLend}
                      onClick={pick(() => sendCommand('lend'))}
                    />
                    <Item
                      icon="📥"
                      label="Restituzione Fumetto…"
                      disabled={!selection.canReturn}
                      onClick={pick(() => sendCommand('return'))}
                    />
                    <Item icon="📋" label="Gestione Prestiti…" onClick={pick(() => setDialog('loans'))} />
                  </Section>

                  <Section id="tools" title="Strumenti" open={section === 'tools'} onToggle={toggleSection('tools')}>
                    <Item icon="🔎" label="Fumetti mancanti…" onClick={pick(() => setDialog('missing'))} />
                    <Item icon="📊" label="Statistiche…" onClick={pick(() => setDialog('stats'))} />
                    <Item icon="⚙️" label="Impostazioni…" onClick={pick(() => setDialog('settings'))} />
                    <Item icon="👤" label="Gestione Account…" onClick={pick(() => setDialog('account'))} />
                    <Group id="lang" icon="🌐" label="Lingua">
                      {languages.map((l) => (
                        <Item
                          key={l.code}
                          label={l.name}
                          checked={l.code === lang}
                          onClick={pick(() => setLanguage(l.code))}
                        />
                      ))}
                    </Group>
                  </Section>

                  <Section id="help" title="Aiuto" open={section === 'help'} onToggle={toggleSection('help')}>
                    <Item icon="❓" label="Guida di Fumettario…" onClick={pick(() => setDialog('help'))} />
                    <Item icon="ℹ️" label="A proposito di…" onClick={pick(() => setDialog('about'))} />
                  </Section>
                </div>

                <div className="mm-foot">
                  <span className="mm-user" translate="no">
                    {username}
                  </span>
                  <button type="button" className="mm-logout" onClick={pick(onLogout)}>
                    Esci
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className={'mm-toast' + (message ? ' show' : '')} role="status">
            {message}
          </div>

          {dialog === 'new' && <NewDatabaseDialog onClose={closeDialog} />}
          {dialog === 'open' && <OpenDatabaseDialog onClose={closeDialog} />}
          {dialog === 'delete' && <DeleteDatabaseDialog onClose={closeDialog} />}
          {dialog === 'filter' && <FilterDialog onClose={closeDialog} />}
          {dialog === 'lists' && <ListManagerDialog onClose={closeDialog} />}
          {dialog === 'loans' && <LoansDialog onClose={closeDialog} />}
          {dialog === 'help' && <HelpDialog onClose={closeDialog} />}
          {dialog === 'about' && <AboutDialog onClose={closeDialog} />}
          {dialog === 'missing' && <MissingDialog onClose={closeDialog} />}
          {dialog === 'stats' && <StatsDialog onClose={closeDialog} />}
          {dialog === 'settings' && <SettingsDialog onClose={closeDialog} />}
          {dialog === 'account' && (
            <AccountDialog
              onClose={closeDialog}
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
        </>,
        document.body,
      )}
    </>
  )
}