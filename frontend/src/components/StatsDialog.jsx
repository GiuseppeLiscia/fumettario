import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'
import { money } from '../lib/format'
import { barLayout, donutSegments, fmtPct } from '../lib/statsChart'

const SECTIONS = [
  { id: 'series', label: 'Serie' },
  { id: 'status', label: 'Albi' },
  { id: 'publishers', label: 'Casa Editrice' },
  { id: 'years', label: 'Anno di Uscita' },
  { id: 'credits', label: 'Riconoscimenti' },
  { id: 'characters', label: 'Personaggi' },
  { id: 'spending', label: 'Spesa Totale' },
]

const CURRENCY_NAMES = { EUR: 'Euro', USD: 'Dollari USA', ITL: 'Lire italiane' }
const FIT_BARS = 16
const albi = (n) => `${n} ${n === 1 ? 'albo' : 'albi'}`

// Grafico a barre: nomi sull'asse X, numero di albi sull'asse Y
function BarChart({ items, yLabel, ariaLabel }) {
  const g = barLayout(items)
  const baseline = g.plot.y + g.plot.h
  const fit = items.length <= FIT_BARS // poche barre: il grafico si adatta al riquadro; molte: resta largo e scorre
  return (
    <div className="stats-scroll">
      <svg
        className={'stats-chart' + (fit ? ' fit' : '')}
        width={fit ? '100%' : g.width}
        height={fit ? undefined : g.height}
        viewBox={`0 0 ${g.width} ${g.height}`}
        role="img"
        aria-label={ariaLabel}
      >
        {g.ticks.map((t) => (
          <g key={t.value}>
            <line x1={g.plot.x} x2={g.plot.x + g.plot.w} y1={t.y} y2={t.y} className="grid" />
            <text x={g.plot.x - 8} y={t.y} textAnchor="end" dominantBaseline="middle" className="tick">
              {t.value}
            </text>
          </g>
        ))}
        <text
          transform={`translate(14 ${g.plot.y + g.plot.h / 2}) rotate(-90)`}
          textAnchor="middle"
          className="axis-title"
        >
          {yLabel}
        </text>
        {g.bars.map((bar, i) => (
          <g key={i} className="bar">
            <title>{`${bar.name}: ${bar.count}`}</title>
            <rect x={bar.x} y={bar.y} width={bar.w} height={bar.h} rx="3" />
            {bar.count > 0 && (
              <text x={bar.cx} y={bar.y - 5} textAnchor="middle" className="value">{bar.count}</text>
            )}
            <text
              transform={`translate(${bar.cx} ${baseline + 12}) rotate(-40)`}
              textAnchor="end"
              className="label"
            >
              {bar.label}
            </text>
          </g>
        ))}
        <line x1={g.plot.x} x2={g.plot.x + g.plot.w} y1={baseline} y2={baseline} className="axis" />
      </svg>
    </div>
  )
}

function BarSection({ title, data, noun, yLabel, empty, notes = [], includeWishlist, onToggleWishlist }) {
  const scope = includeWishlist
    ? 'Albi della collezione e della lista desideri.'
    : 'Albi della collezione (la lista desideri non è inclusa).'
  const all = [scope, ...notes]
  if (data.total_items > data.items.length) {
    all.push(`Prime ${data.items.length} di ${data.total_items} ${noun}.`)
  }
  return (
    <>
      <div className="stats-head">
        <h3>{title}</h3>
        <label className="stats-check">
          <input
            type="checkbox"
            checked={includeWishlist}
            onChange={(e) => onToggleWishlist(e.target.checked)}
          />
          Includi la lista desideri
        </label>
      </div>
      {all.map((n) => <p className="stats-note" key={n}>{n}</p>)}
      {data.items.length ? (
        <BarChart items={data.items} yLabel={yLabel} ariaLabel={title} />
      ) : (
        <p className="muted">{empty}</p>
      )}
    </>
  )
}

// Albi posseduti e albi nella lista desideri (mancanti)
function StatusSection({ status }) {
  const r = 80
  const slices = [
    { name: 'Posseduti', count: status.owned, color: '#4f46e5' },
    { name: 'Lista desideri (mancanti)', count: status.wishlist, color: '#f59e0b' },
  ]
  const donut = donutSegments(slices, r)
  return (
    <>
      <h3>Albi posseduti e mancanti</h3>
      <p className="stats-note">Proporzione tra gli albi della collezione e quelli nella lista desideri.</p>
      {donut.total === 0 ? (
        <p className="muted">Nessun albo nella collezione.</p>
      ) : (
        <div className="stats-donut">
          <svg width="260" height="260" viewBox="0 0 260 260" role="img" aria-label="Albi posseduti e mancanti">
            <circle cx="130" cy="130" r={r} fill="none" stroke="#8883" strokeWidth="36" />
            {donut.segments.map((s) => (
              <circle
                key={s.name}
                cx="130"
                cy="130"
                r={r}
                fill="none"
                stroke={s.color}
                strokeWidth="36"
                strokeDasharray={`${s.dash} ${s.gap}`}
                strokeDashoffset={s.offset}
                transform="rotate(-90 130 130)"
              >
                <title>{`${s.name}: ${s.count}`}</title>
              </circle>
            ))}
            <text x="130" y="128" textAnchor="middle" className="donut-total">{donut.total}</text>
            <text x="130" y="152" textAnchor="middle" className="tick">albi in tutto</text>
          </svg>
          <div className="stats-legend">
            {slices.map((s) => (
              <div className="legend-row" key={s.name}>
                <span className="swatch" style={{ background: s.color }} />
                <span><strong>{s.name}</strong> {s.count} ({fmtPct((s.count / donut.total) * 100)})</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  )
}

// Importo speso per l'acquisto degli albi posseduti, per valuta
function SpendingSection({ spending }) {
  const { currencies, unpriced, owned } = spending
  return (
    <>
      <h3>Spesa totale</h3>
      <p className="stats-note">Prezzi d'acquisto degli albi della collezione, divisi per valuta.</p>
      {currencies.length === 0 ? (
        <p className="muted">Nessun prezzo d'acquisto registrato.</p>
      ) : (
        <div className="stats-cards">
          {currencies.map((c) => (
            <div className="stats-card" key={c.currency}>
              <div className="card-title">{CURRENCY_NAMES[c.currency] ?? c.currency} ({c.currency})</div>
              <div className="card-value">{money(c.total, c.currency)}</div>
              <div className="card-sub">
                {albi(c.albums)} con prezzo · media {money(c.average, c.currency)}
              </div>
            </div>
          ))}
        </div>
      )}
      {owned > 0 && (
        <p className="stats-note">
          {unpriced > 0
            ? `${albi(unpriced)} posseduti senza prezzo d'acquisto (su ${owned}).`
            : `Tutti i ${owned} albi posseduti hanno un prezzo d'acquisto.`}
        </p>
      )}
    </>
  )
}

function Content({ id, stats, includeWishlist, onToggleWishlist }) {
  // grafici a barre: con la casella si usano i dati che comprendono la lista desideri
  const pick = (key) => (includeWishlist ? stats.with_wishlist?.[key] : undefined) ?? stats[key]
  const wish = { includeWishlist, onToggleWishlist }
  switch (id) {
    case 'series':
      return (
        <BarSection title="Albi per serie" data={pick('series')} noun="serie" yLabel="Numero di albi"
          empty="Nessun albo posseduto." {...wish} />
      )
    case 'status':
      return <StatusSection status={stats.status} />
    case 'publishers': {
      const data = pick('publishers')
      const n = data.missing
      return (
        <BarSection title="Albi per casa editrice" data={data} noun="case editrici"
          yLabel="Numero di albi" empty="Nessun albo con la casa editrice indicata."
          notes={n > 0 ? [n === 1 ? '1 albo senza casa editrice non è incluso.' : `${n} albi senza casa editrice non sono inclusi.`] : []}
          {...wish} />
      )
    }
    case 'years': {
      const data = pick('years')
      const n = data.missing
      return (
        <BarSection title="Albi per anno di uscita" data={data} noun="anni"
          yLabel="Numero di albi" empty="Nessun albo con l'anno di uscita indicato."
          notes={n > 0 ? [n === 1 ? '1 albo senza anno non è incluso.' : `${n} albi senza anno non sono inclusi.`] : []}
          {...wish} />
      )
    }
    case 'credits':
      return (
        <BarSection title="Albi per creatore" data={pick('credits')} noun="persone"
          yLabel="Numero di albi" empty="Nessun albo ha creatori registrati."
          notes={['Numero di albi in cui ciascuno è accreditato, con qualsiasi ruolo.']} {...wish} />
      )
    case 'characters':
      return (
        <BarSection title="Apparizioni dei personaggi" data={pick('characters')} noun="personaggi"
          yLabel="Numero di albi" empty="Nessun albo ha personaggi registrati."
          notes={['Numero di albi in cui compare ciascun personaggio.']} {...wish} />
      )
    default:
      return <SpendingSection spending={stats.spending} />
  }
}

export function StatsDialog({ onClose }) {
  const [stats, setStats] = useState(null)
  const [error, setError] = useState('')
  const [section, setSection] = useState('series')
  const [includeWishlist, setIncludeWishlist] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false) // indice a tendina (solo telefono)

  useEffect(() => {
    let cancelled = false
    api
      .statistics()
      .then((data) => {
        if (!cancelled) setStats(data)
      })
      .catch((e) => {
        if (!cancelled) setError(e.message)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return createPortal(
    <div className="modal-backdrop" role="presentation">
      <div className="modal stats" role="dialog" aria-modal="true" aria-label="Statistiche">
        <h2>Statistiche</h2>

        <div className="stats-layout">
          <button
            type="button"
            className="stats-picker"
            aria-expanded={menuOpen}
            aria-controls="stats-list"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span>{SECTIONS.find((s) => s.id === section)?.label}</span>
            <span aria-hidden="true">▾</span>
          </button>
          <nav id="stats-list" className={'stats-list' + (menuOpen ? ' open' : '')} aria-label="Statistiche">
            {SECTIONS.map((s) => (
              <button
                type="button"
                key={s.id}
                className={'stats-item' + (s.id === section ? ' active' : '')}
                aria-current={s.id === section ? 'true' : undefined}
                onClick={() => {
                  setSection(s.id)
                  setMenuOpen(false)
                }}
              >
                {s.label}
              </button>
            ))}
          </nav>

          <main className="stats-main" onClick={() => setMenuOpen(false)}>
            {error ? (
              <p className="error">{error}</p>
            ) : stats ? (
              <Content
                id={section}
                stats={stats}
                includeWishlist={includeWishlist}
                onToggleWishlist={setIncludeWishlist}
              />
            ) : (
              <p className="muted">Caricamento…</p>
            )}
          </main>
        </div>

        <div className="modal-foot">
          <span />
          <div className="row">
            <button type="button" onClick={onClose}>Chiudi</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}