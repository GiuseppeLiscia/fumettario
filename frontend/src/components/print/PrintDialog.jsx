import { Fragment, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../../api'
import { fmtDate, fmtPub, money } from '../../lib/format'
import { tr } from '../../lib/i18n'
import { buildDocument } from '../../lib/print/document'
import { COLUMN_BY_KEY, FONTS, layoutReport, normalizeSettings, normalizeSetup, sortRows } from '../../lib/print/model'
import { printHtml } from '../../lib/print/runtime'
import { ColumnsDialog, MessageDialog, NameDialog, PageSetupDialog, PrintPreview, SortDialog } from './PrintDialogs'

const PREF_KEY = 'fumettario.print'
const SETUP_KEY = 'fumettario.print.setup' // carta e margini: uguali per ogni stampa
const FMT = {
  date: (v) => (v ? fmtDate(v) : ''),
  pub: (issue) => (issue ? fmtPub(issue) ?? '' : ''),
  money: (v, c) => (v === null || v === undefined || v === '' ? '' : money(v, c)),
}
const pad = (n) => String(n).padStart(2, '0')
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

const readPref = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null') || null
  } catch {
    return null
  }
}
// Ogni contesto (collezione, fumetti mancanti…) ricorda le sue impostazioni; la pagina (carta, margini) è di tutti
function loadPrefs(prefKey, defaults) {
  const own = readPref(prefKey)
  return { settings: normalizeSettings(own?.settings ?? defaults), setup: normalizeSetup(readPref(SETUP_KEY) ?? own?.setup ?? readPref(PREF_KEY)?.setup) }
}
// cosa stampare non fa parte del modello
const stripScope = (settings) => {
  const copy = { ...settings }
  delete copy.scope
  return copy
}

// «Ordinato per Serie; Uscita n.»: ogni nome in un suo pezzo, così si traduce
function SortedBy({ labels }) {
  return (
    <small className="pd-sorted">
      <span>Ordinato per</span>{' '}
      {labels.map((label, i) => (
        <Fragment key={i}>
          {i > 0 && '; '}
          <span>{label}</span>
        </Fragment>
      ))}
    </small>
  )
}

function ReportDetails({ report, onChange }) {
  return (
    <fieldset className="pd-group">
      <legend>Dettagli report</legend>
      <div className="pd-row">
        <div className="acc-row grow">
          <label htmlFor="pd-title">Titolo report</label>
          <input id="pd-title" value={report.title} maxLength={80} onChange={(e) => onChange({ title: e.target.value })} />
        </div>
        <label className="pd-check">
          <input type="checkbox" checked={report.date} onChange={(e) => onChange({ date: e.target.checked })} />
          <span>Includi data di creazione report</span>
        </label>
      </div>
      <div className="pd-row">
        <div className="acc-row grow">
          <label htmlFor="pd-font">Carattere</label>
          <select id="pd-font" value={report.font} onChange={(e) => onChange({ font: e.target.value })}>
            {FONTS.map((f) => <option key={f} value={f} style={{ fontFamily: f }}>{f}</option>)}
          </select>
        </div>
        <div className="acc-row">
          <label htmlFor="pd-size">Dim.</label>
          <input id="pd-size" type="number" min="5" max="30" value={report.size} onChange={(e) => onChange({ size: e.target.value === '' ? '' : Number(e.target.value) })} />
        </div>
        <div className="acc-row">
          <label htmlFor="pd-color">Colore</label>
          <input id="pd-color" type="color" className="pd-swatch" value={report.color} onChange={(e) => onChange({ color: e.target.value })} />
        </div>
      </div>
    </fieldset>
  )
}

function HfGroup({ id, title, conf, onChange }) {
  return (
    <fieldset className="pd-group">
      <legend>{title}</legend>
      <label className="pd-check">
        <input type="checkbox" checked={conf.on} onChange={(e) => onChange({ on: e.target.checked })} />
        <span>{id === 'header' ? "Stampa l'intestazione" : 'Stampa il piè di pagina'}</span>
      </label>
      <div className="pd-three">
        {[['left', 'A sinistra'], ['center', 'Al centro'], ['right', 'A destra']].map(([pos, label]) => (
          <div className="acc-row" key={pos}>
            <label htmlFor={`pd-${id}-${pos}`}>{label}</label>
            <input id={`pd-${id}-${pos}`} value={conf[pos]} maxLength={100} disabled={!conf.on} onChange={(e) => onChange({ [pos]: e.target.value })} />
          </div>
        ))}
      </div>
    </fieldset>
  )
}

// prefKey: dove ricordare le impostazioni; defaults: impostazioni di partenza (parziali) la prima volta
export function PrintDialog({ rows, selectedRows = [], mainSort = 'Serie; Uscita n.', prefKey = PREF_KEY, defaults = null, onClose }) {
  const initial = useMemo(() => loadPrefs(prefKey, defaults), [prefKey, defaults])
  const [settings, setSettings] = useState({ ...initial.settings, scope: 'all' })
  const [setup, setSetup] = useState(initial.setup)
  const [view, setView] = useState(initial.settings.kind) // 'list' | 'thumbs' | 'templates'
  const [tab, setTab] = useState('general')
  const [sub, setSub] = useState(null)
  const [templates, setTemplates] = useState([])
  const [tplError, setTplError] = useState('')
  const [selTpl, setSelTpl] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    let cancelled = false
    api.printTemplates().then((l) => !cancelled && setTemplates(l)).catch((e) => !cancelled && setTplError(e.message || 'Modelli non disponibili.'))
    return () => {
      cancelled = true
    }
  }, [])
  useEffect(() => {
    try {
      localStorage.setItem(prefKey, JSON.stringify({ settings: normalizeSettings(settings) }))
      localStorage.setItem(SETUP_KEY, JSON.stringify(setup))
    } catch {
      // le preferenze restano valide per questa finestra
    }
  }, [prefKey, settings, setup])
 
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape' || sub) return
      e.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose, sub])

  const selectedCount = selectedRows.length
  const tpl = templates.find((t) => t.id === selTpl) ?? null
  const effective = useMemo(() => (view === 'templates' ? (tpl ? { ...normalizeSettings(tpl.settings), scope: settings.scope } : null) : settings), [view, tpl, settings])
  const scopeRows = settings.scope === 'selected' && selectedCount ? selectedRows : rows
  const items = useMemo(() => (!effective ? [] : effective.sortMode === 'custom' ? sortRows(scopeRows, normalizeSettings(effective).sort, FMT) : scopeRows), [effective, scopeRows])
  const info = useMemo(() => (effective ? layoutReport(items, effective, setup) : null), [effective, items, setup])
  const canPrint = Boolean(effective) && items.length > 0 && !busy

  const patch = (section, p) => setSettings((s) => ({ ...s, [section]: { ...s[section], ...p } }))
  const patchReport = (p) => setSettings((s) => ({ ...s, [s.kind]: { ...s[s.kind], report: { ...s[s.kind].report, ...p } } }))
  const pickView = (v) => {
    setView(v)
    if (v !== 'templates') setSettings((s) => ({ ...s, kind: v }))
  }

  const makeDoc = (mode, maxPages) => {
    const now = new Date()
    const ctx = { date: FMT.date(isoDate(now)), time: `${pad(now.getHours())}:${pad(now.getMinutes())}` }
    return buildDocument({ items, settings: effective, setup, ctx, mode, maxPages, t: tr, fmt: FMT })
  }
  const doPrint = async () => {
    if (!canPrint) return
    setBusy(true)
    setError('')
    try {
      await printHtml(makeDoc('print').html)
      setSub(null)
      onClose()
    } catch (e) {
      setError(e.message || 'Stampa non riuscita.')
    } finally {
      setBusy(false)
    }
  }
  const doPreview = () => canPrint && setSub({ preview: makeDoc('preview', 2) })

  const saveTemplate = async (name) => {
    try {
      const list = await api.savePrintTemplate({ name, settings: stripScope(normalizeSettings(settings)) })
      setTemplates(list)
      setSub(null)
      setError('')
      setMessage(`Modello «${name}» salvato.`)
    } catch (e) {
      setSub(null)
      setError(e.message)
    }
  }
  const applyTemplate = (t) => {
    const s = normalizeSettings(t.settings)
    setSettings((cur) => ({ ...s, scope: cur.scope }))
    setView(s.kind)
    setError('')
    setMessage(`Modello «${t.name}» applicato.`)
  }
  const deleteTemplate = async (t) => {
    if (!window.confirm(`Eliminare il modello «${t.name}»?`)) return
    try {
      setTemplates(await api.deletePrintTemplate(t.id))
      if (selTpl === t.id) setSelTpl(null)
      setMessage('')
    } catch (e) {
      setError(e.message)
    }
  }

  const sortLabels = (settings.sort ?? []).map((k) => COLUMN_BY_KEY[k.key]?.label).filter(Boolean)
  const mainLabels = mainSort.split(';').map((s) => s.trim()).filter(Boolean)
  const list = settings.list
  const thumbs = settings.thumbs

  const savedOn = (t) => (t.saved_at ? FMT.date(t.saved_at.slice(0, 10)) : '')

  const listPanel = (
    <fieldset className="pd-group pd-box" key="list">
      <legend>Elenco</legend>
      <div className="pd-row">
        <button type="button" onClick={() => setSub('columns')}>Colonne…</button>
        <label className="pd-check">
          <input type="checkbox" checked={list.cover} onChange={(e) => patch('list', { cover: e.target.checked })} />
          <span>Includi Copertina frontale come colonna</span>
        </label>
      </div>
      <fieldset className="pd-group">
        <legend>Tipo di elenco</legend>
        <label className="pd-check">
          <input type="radio" name="pd-listmode" checked={list.mode === 'single'} onChange={() => patch('list', { mode: 'single' })} />
          <span>Elenco singola colonna</span>
        </label>
        <div className="pd-row pd-between">
          <label className="pd-check">
            <input type="radio" name="pd-listmode" checked={list.mode === 'paged'} onChange={() => patch('list', { mode: 'paged' })} />
            <span>Lista impaginata</span>
          </label>
          <label htmlFor="pd-perpage" className="pd-dim">Articoli per Pagina</label>
        </div>
        <div className="pd-row pd-between">
          <label className="pd-check">
            <input type="checkbox" checked={list.zebra} onChange={(e) => patch('list', { zebra: e.target.checked })} />
            <span>Abilita ombra righe</span>
          </label>
          <input id="pd-perpage" type="number" min="1" max="200" className="pd-num" value={list.perPage} disabled={list.mode !== 'paged'}
            onChange={(e) => patch('list', { perPage: e.target.value === '' ? '' : Number(e.target.value) })} />
        </div>
      </fieldset>
      <ReportDetails report={list.report} onChange={patchReport} />
      <div className="pd-right"><button type="button" onClick={() => setSub('save')}>Salva come modello</button></div>
    </fieldset>
  )

  const thumbsPanel = (
    <fieldset className="pd-group pd-box" key="thumbs">
      <legend>Miniature</legend>
      <div className="pd-row">
        <div className="acc-row">
          <label htmlFor="pd-cols">Colonne</label>
          <input id="pd-cols" type="number" min="1" max="12" className="pd-num" value={thumbs.cols} onChange={(e) => patch('thumbs', { cols: e.target.value === '' ? '' : Number(e.target.value) })} />
        </div>
        <div className="acc-row">
          <label htmlFor="pd-rows">Righe</label>
          <input id="pd-rows" type="number" min="1" max="12" className="pd-num" value={thumbs.rows} onChange={(e) => patch('thumbs', { rows: e.target.value === '' ? '' : Number(e.target.value) })} />
        </div>
      </div>
      <label className="pd-check">
        <input type="checkbox" checked={thumbs.caption} onChange={(e) => patch('thumbs', { caption: e.target.checked })} />
        <span>Mostra descrizione sotto alle miniature</span>
      </label>
      <div className="pd-row pd-center">
        <label htmlFor="pd-bg">Colore di sfondo miniature</label>
        <input id="pd-bg" type="color" className="pd-swatch" value={thumbs.bg} onChange={(e) => patch('thumbs', { bg: e.target.value })} />
      </div>
      <ReportDetails report={thumbs.report} onChange={patchReport} />
      <div className="pd-right"><button type="button" onClick={() => setSub('save')}>Salva come modello</button></div>
    </fieldset>
  )

  const templatesPanel = (
    <fieldset className="pd-group pd-box" key="templates">
      <legend>Modelli salvati</legend>
      {tplError && <p className="error">{tplError}</p>}
      {!templates.length && !tplError && (
        <p className="acc-hint" id="pd-no-templates">Nessun modello salvato. Imposta «Elenco» o «Miniature» e usa «Salva come modello» per crearne uno.</p>
      )}
      {templates.length > 0 && (
        <ul className="pd-tpls" role="listbox" aria-label="Modelli salvati">
          {templates.map((t) => (
            <li key={t.id} role="option" aria-selected={t.id === selTpl}>
              <button type="button" className={t.id === selTpl ? 'on' : ''} onClick={() => setSelTpl(t.id)} onDoubleClick={() => applyTemplate(t)}>
                <span className="n">{t.name}</span>
                <span className="k">{t.settings?.kind === 'thumbs' ? 'Miniature' : 'Elenco'}</span>
                <span className="d">{savedOn(t)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="pd-row">
        <button type="button" disabled={!tpl} onClick={() => tpl && applyTemplate(tpl)}>Applica</button>
        <button type="button" disabled={!tpl} onClick={() => tpl && deleteTemplate(tpl)}>Elimina</button>
      </div>
      <p className="acc-hint">«Stampa» e «Anteprima» usano il modello selezionato; «Applica» lo carica nelle impostazioni di «Elenco» o «Miniature».</p>
    </fieldset>
  )

  const general = (
    <>
      <div className="pd-top">
        <fieldset className="pd-group">
          <legend>Fumetti da stampare</legend>
          <label className="pd-check">
            <input type="radio" name="pd-scope" checked={settings.scope === 'all'} onChange={() => setSettings((s) => ({ ...s, scope: 'all' }))} />
            <span>{`Tutti i Fumetti (${rows.length})`}</span>
          </label>
          <label className="pd-check">
            <input type="radio" name="pd-scope" checked={settings.scope === 'selected'} disabled={!selectedCount} onChange={() => setSettings((s) => ({ ...s, scope: 'selected' }))} />
            <span>{`Fumetto Selezionato (${selectedCount})`}</span>
          </label>
        </fieldset>
        <fieldset className="pd-group">
          <legend>Ordinamento</legend>
          <div className="pd-row pd-between">
            <label className="pd-check pd-stack">
              <input type="radio" name="pd-sort" checked={settings.sortMode === 'custom'} onChange={() => setSettings((s) => ({ ...s, sortMode: 'custom' }))} />
              <span>
                Impostazioni personali per la stampa
                <SortedBy labels={sortLabels} />
              </span>
            </label>
            <button type="button" disabled={settings.sortMode !== 'custom'} onClick={() => setSub('sort')}>Ordina campi…</button>
          </div>
          <label className="pd-check pd-stack">
            <input type="radio" name="pd-sort" checked={settings.sortMode === 'main'} onChange={() => setSettings((s) => ({ ...s, sortMode: 'main' }))} />
            <span>
              Utilizza le preferenze della pagina principale
              <SortedBy labels={mainLabels} />
            </span>
          </label>
        </fieldset>
      </div>
      <div className="pd-mid">
        <fieldset className="pd-group pd-pages">
          <legend>Impaginazione</legend>
          {[['list', 'Elenco'], ['thumbs', 'Miniature'], ['templates', 'Modelli salvati']].map(([v, label]) => (
            <label className="pd-check" key={v}>
              <input type="radio" name="pd-view" checked={view === v} onChange={() => pickView(v)} />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
        {view === 'list' ? listPanel : view === 'thumbs' ? thumbsPanel : templatesPanel}
      </div>
    </>
  )

  const headerFooter = (
    <>
      <HfGroup id="header" title="Intestazione" conf={settings.hf.header} onChange={(p) => setSettings((s) => ({ ...s, hf: { ...s.hf, header: { ...s.hf.header, ...p } } }))} />
      <HfGroup id="footer" title="Piè di pagina" conf={settings.hf.footer} onChange={(p) => setSettings((s) => ({ ...s, hf: { ...s.hf, footer: { ...s.hf.footer, ...p } } }))} />
      <fieldset className="pd-group">
        <legend>Aspetto</legend>
        <div className="pd-row pd-center">
          <label htmlFor="pd-hfsize">Dimensione carattere (pt)</label>
          <input id="pd-hfsize" type="number" min="5" max="16" className="pd-num" value={settings.hf.size} onChange={(e) => setSettings((s) => ({ ...s, hf: { ...s.hf, size: e.target.value === '' ? '' : Number(e.target.value) } }))} />
          <label className="pd-check">
            <input type="checkbox" checked={settings.hf.line} onChange={(e) => setSettings((s) => ({ ...s, hf: { ...s.hf, line: e.target.checked } }))} />
            <span>Linea di separazione</span>
          </label>
        </div>
      </fieldset>
      <fieldset className="pd-group">
        <legend>Segnaposto</legend>
        <p className="acc-hint">Nei testi puoi usare questi segnaposto, che vengono sostituiti a ogni pagina:</p>
        <dl className="pd-tokens">
          {[['{titolo}', 'Titolo del report'], ['{data}', 'Data di stampa'], ['{ora}', 'Ora di stampa'], ['{pagina}', 'Numero della pagina'], ['{pagine}', 'Numero totale delle pagine'], ['{totale}', 'Numero di fumetti stampati']].map(([token, text]) => (
            <Fragment key={token}>
              <dt><code>{token}</code></dt>
              <dd>{text}</dd>
            </Fragment>
          ))}
        </dl>
      </fieldset>
    </>
  )

  return createPortal(
    <div className="modal-backdrop" role="presentation">
      <div className="modal pd" role="dialog" aria-modal="true" aria-label="Stampa">
        <h2>Stampa</h2>
        <div className="pd-layout">
          <div className="pd-left">
            <div className="pd-tabs" role="tablist">
              {[['general', 'Generale'], ['hf', 'Intestazione e piè di pagina']].map(([id, label]) => (
                <button type="button" role="tab" key={id} aria-selected={tab === id} className={'pd-tab' + (tab === id ? ' active' : '')} onClick={() => setTab(id)}>{label}</button>
              ))}
            </div>
            <div className="pd-panel" role="tabpanel">{tab === 'general' ? general : headerFooter}</div>
            <p className="pd-note">Nota: L'anteprima di stampa mostra come verranno stampate un paio di pagine. Potrebbe non mostrare l'intero documento.</p>
            <p className="pd-info" role="status">
              {!effective && 'Scegli un modello salvato da stampare.'}
              {effective && !items.length && 'Nessun fumetto da stampare.'}
              {effective && items.length > 0 && info && (
                <>
                  <span>{`Pagine previste: ${info.pageCount}`}</span>
                  {effective.kind === 'list' && normalizeSettings(effective).list.columns.length > 10 && setup.orientation === 'portrait' && (
                    <span className="pd-warn" id="pd-wide-hint">{' · Con tante colonne conviene stampare in orizzontale: usa «Imposta pagina».'}</span>
                  )}
                  {info.clamped && <span className="pd-warn">{` · Con questi margini e carattere in una pagina entrano al massimo ${info.fit} articoli.`}</span>}
                </>
              )}
              {message && <span className="acc-ok" id="pd-message">{message}</span>}
              {error && <span className="error" id="pd-error">{error}</span>}
            </p>
          </div>
          <div className="pd-side">
            <div className="pd-btns">
              <button type="button" className="primary" disabled={!canPrint} onClick={doPrint}>Stampa</button>
              <button type="button" disabled={!canPrint} onClick={doPreview}>Anteprima</button>
              <button type="button" onClick={onClose}>Annulla</button>
            </div>
            <div className="pd-btns">
              <button type="button" onClick={() => setSub('page')}>Imposta pagina</button>
              <button type="button" onClick={() => setSub('printer')}>Imp. Stampante</button>
            </div>
          </div>
        </div>

        {sub === 'columns' && <ColumnsDialog columns={settings.list.columns} onClose={() => setSub(null)} onOk={(columns) => { patch('list', { columns }); setSub(null) }} />}
        {sub === 'sort' && <SortDialog sort={settings.sort} onClose={() => setSub(null)} onOk={(sort) => { setSettings((s) => ({ ...s, sort })); setSub(null) }} />}
        {sub === 'page' && <PageSetupDialog setup={setup} onClose={() => setSub(null)} onOk={(s) => { setSetup(s); setSub(null) }} />}
        {sub === 'save' && <NameDialog initial={settings[settings.kind].report.title} existing={templates.map((t) => t.name)} onClose={() => setSub(null)} onOk={saveTemplate} />}
        {sub === 'printer' && (
          <MessageDialog title="Impostazioni stampante" onClose={() => setSub(null)}>
            <p>La scelta della stampante, il numero di copie, il colore e il fronte/retro si impostano nella finestra di stampa del browser, che si apre con «Stampa».</p>
            <p>Qui puoi scegliere il formato della carta, l'orientamento e i margini con «Imposta pagina».</p>
          </MessageDialog>
        )}
        {sub && sub.preview && <PrintPreview doc={sub.preview} busy={busy} onClose={() => setSub(null)} onPrint={doPrint} />}
      </div>
    </div>,
    document.body,
  )
}