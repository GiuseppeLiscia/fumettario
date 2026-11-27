import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { HELP_GROUPS } from '../lib/helpContent'
import { findTopic, flatTopics, parseInline, searchTopics } from '../lib/helpText'

const TOPICS = flatTopics(HELP_GROUPS)

// Testo con grassetto, tasti e link interni
function Inline({ text, onLink }) {
  return parseInline(text).map((token, i) => {
    if (token.type === 'bold') return <strong key={i}>{token.text}</strong>
    if (token.type === 'key') return <kbd key={i}>{token.text}</kbd>
    if (token.type === 'link') {
      const target = findTopic(HELP_GROUPS, token.target)
      return (
        <button type="button" key={i} className="help-link" onClick={() => onLink(token.target)}>
          {token.label ?? target?.title ?? token.target}
        </button>
      )
    }
    return <span key={i}>{token.text}</span>
  })
}

function Block({ block, onLink }) {
  if (block.h) return <h4><Inline text={block.h} onLink={onLink} /></h4>
  if (block.p) return <p><Inline text={block.p} onLink={onLink} /></p>
  if (block.ul) {
    return (
      <ul>
        {block.ul.map((item, i) => <li key={i}><Inline text={item} onLink={onLink} /></li>)}
      </ul>
    )
  }
  if (block.ol) {
    return (
      <ol>
        {block.ol.map((item, i) => <li key={i}><Inline text={item} onLink={onLink} /></li>)}
      </ol>
    )
  }
  if (block.note) {
    return <div className="help-note"><Inline text={block.note} onLink={onLink} /></div>
  }
  if (block.keys) {
    return (
      <table className="help-keys">
        <tbody>
          {block.keys.map(([keys, what]) => (
            <tr key={keys}>
              <td><kbd>{keys}</kbd></td>
              <td>{what}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )
  }
  return null
}

export function HelpDialog({ onClose }) {
  const [topicId, setTopicId] = useState('benvenuto')
  const [query, setQuery] = useState('')
  const [menuOpen, setMenuOpen] = useState(false) // indice a tendina (solo telefono)
  const listRef = useRef(null)

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const index = Math.max(0, TOPICS.findIndex((t) => t.id === topicId))
  const topic = TOPICS[index]
  const prev = index > 0 ? TOPICS[index - 1] : null
  const next = index < TOPICS.length - 1 ? TOPICS[index + 1] : null
  const searching = query.trim() !== ''
  const list = searching ? searchTopics(HELP_GROUPS, query) : TOPICS

  // L'argomento aperto resta visibile nell'elenco anche quando si cambia con i pulsanti o con i link
  useEffect(() => {
    listRef.current?.querySelector('.help-topic.active')?.scrollIntoView({ block: 'nearest' })
  }, [topic.id, searching, menuOpen])

  const go = (id, { clearSearch = false } = {}) => {
    if (!findTopic(HELP_GROUPS, id)) return
    setTopicId(id)
    if (clearSearch) setQuery('')
  }

  return createPortal(
    <div className="modal-backdrop" role="presentation">
      <div className="modal help" role="dialog" aria-modal="true" aria-label="Guida di Fumettario">
        <h2>Guida di Fumettario</h2>

        <div className="help-layout">
          <button
            type="button"
            className="help-picker"
            aria-expanded={menuOpen}
            aria-controls="help-side"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span>{topic.title}</span>
            <span aria-hidden="true">▾</span>
          </button>
          <aside id="help-side" className={'help-side' + (menuOpen ? ' open' : '')}>
            <input
              type="search"
              placeholder="Cerca nella guida…"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <nav className="help-list" aria-label="Argomenti" ref={listRef}>
              {list.length ? (
                list.map((t) => (
                  <button
                    type="button"
                    key={t.id}
                    className={'help-topic' + (t.id === topic.id ? ' active' : '')}
                    onClick={() => {
                      go(t.id)
                      setMenuOpen(false)
                    }}
                  >
                    {t.title}
                  </button>
                ))
              ) : (
                <p className="muted">Nessun argomento trovato.</p>
              )}
            </nav>
          </aside>

          <main className="help-main" key={topic.id} onClick={() => setMenuOpen(false)}>
            <div className="help-crumb">{topic.group} › {topic.title}</div>
            <h3>{topic.title}</h3>
            <div className="help-body">
              {topic.blocks.map((block, i) => (
                <Block key={i} block={block} onLink={(id) => go(id, { clearSearch: true })} />
              ))}
            </div>
            <div className="help-pager">
              {prev ? <button type="button" onClick={() => go(prev.id)}>← {prev.title}</button> : <span />}
              {next ? <button type="button" onClick={() => go(next.id)}>{next.title} →</button> : <span />}
            </div>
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