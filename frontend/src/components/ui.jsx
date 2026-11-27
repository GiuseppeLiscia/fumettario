import { useState } from 'react'
import { CURRENCIES, MONTHS } from '../lib/format'
import { isDetailHidden } from '../lib/settings'

export function Fact({ label, value }) {
  if (isDetailHidden(label)) return null // voce nascosta in Impostazioni → Campi Personalizzati
  if (value === null || value === undefined || value === '') return null
  return (
    <>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </>
  )
}

export function Field({ label, span = 12, composite = false, children }) {
  const Tag = composite ? 'div' : 'label'
  return (
    <Tag className="cf-item" style={{ '--span': span }}>
      <span className="cf-label">{label}</span>
      {children}
    </Tag>
  )
}

export function ListSelect({ kind, label, value, lists, onAdd, onChange }) {
  const options = lists[kind] ?? []
  const all = value && !options.includes(value) ? [value, ...options] : options

  const add = async () => {
    const name = prompt(`Nuovo valore per «${label}»`)
    if (!name || !name.trim()) return
    try {
      onChange(await onAdd(kind, name.trim()))
    } catch (err) {
      alert(err.message)
    }
  }

  return (
    <div className="listselect">
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="" />
        {all.map((v) => (
          <option key={v} value={v}>{v}</option>
        ))}
      </select>
      <button type="button" className="plus" title="Aggiungi all'elenco" onClick={add}>+</button>
    </div>
  )
}

export function StarRating({ value, onChange }) {
  return (
    <div className="rating">
      <div className="stars" role="group" aria-label="Voto">
        {Array.from({ length: 10 }, (_, i) => (
          <button
            type="button"
            key={i}
            className={i < value ? 'on' : ''}
            title={String(i + 1)}
            onClick={() => onChange(value === i + 1 ? 0 : i + 1)}
          >
            ★
          </button>
        ))}
      </div>
      <input
        type="range"
        min="0"
        max="10"
        step="1"
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  )
}

export function PriceInput({ amount, currency, onAmount, onCurrency }) {
  return (
    <div className="price-input">
      <input
        type="number"
        min="0"
        step={currency === 'ITL' ? '1' : '0.01'}
        value={amount}
        onChange={(e) => onAmount(e.target.value)}
      />
      <select value={currency} onChange={(e) => onCurrency(e.target.value)} aria-label="Valuta">
        {CURRENCIES.map(([code, label]) => (
          <option key={code} value={code}>{label}</option>
        ))}
      </select>
    </div>
  )
}

// ---------- Date: menu a tendina oppure digitazione ----------

const DAY_OPTIONS = Array.from({ length: 31 }, (_, i) => ({
  value: String(i + 1),
  label: String(i + 1),
}))
const MONTH_OPTIONS = MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))

const parseDay = (raw) => {
  const n = Number(String(raw).trim())
  return Number.isInteger(n) && n >= 1 && n <= 31 ? String(n) : ''
}

const parseMonth = (raw) => {
  const text = String(raw).trim().toLowerCase()
  if (!text) return ''
  if (/^\d+$/.test(text)) {
    const n = Number(text)
    return n >= 1 && n <= 12 ? String(n) : ''
  }
  if (text.length < 3) return ''
  const index = MONTHS.findIndex((m) => m.toLowerCase().startsWith(text))
  return index >= 0 ? String(index + 1) : ''
}

function ComboInput({ value, options, parse, onChange, placeholder, listId }) {
  const [text, setText] = useState(null)
  const label = options.find((o) => o.value === String(value))?.label ?? ''

  return (
    <>
      <input
        list={listId}
        placeholder={placeholder}
        value={text ?? label}
        onChange={(e) => {
          setText(e.target.value)
          const parsed = parse(e.target.value)
          if (parsed) onChange(parsed)
        }}
        onBlur={(e) => {
          onChange(parse(e.target.value))
          setText(null)
        }}
      />
      <datalist id={listId}>
        {options.map((o) => (
          <option key={o.value} value={o.label} />
        ))}
      </datalist>
    </>
  )
}

export function DateTriple({ f, setF, prefix }) {
  const set = (part) => (v) => setF((prev) => ({ ...prev, [`${prefix}${part}`]: v }))
  return (
    <div className="date3">
      <ComboInput
        value={f[`${prefix}Day`]}
        options={DAY_OPTIONS}
        parse={parseDay}
        onChange={set('Day')}
        placeholder="Giorno"
        listId={`${prefix}-days`}
      />
      <ComboInput
        value={f[`${prefix}Month`]}
        options={MONTH_OPTIONS}
        parse={parseMonth}
        onChange={set('Month')}
        placeholder="Mese"
        listId={`${prefix}-months`}
      />
      <input
        type="number"
        min="1800"
        max="2100"
        placeholder="Anno *"
        value={f[`${prefix}Year`]}
        onChange={(e) => set('Year')(e.target.value)}
      />
    </div>
  )
}