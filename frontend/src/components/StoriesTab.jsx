import { useState } from 'react'
import { useFilePreview } from '../hooks'
import { newStory } from '../lib/stories'
import { StoryDialog } from './StoryDialog'

function StoryThumb({ story }) {
  const preview = useFilePreview(story.imageFile)
  const src = story.imageFile ? preview : story.image
  return src ? <img className="story-thumb" src={src} alt="" /> : null
}

export function StoriesTab({ f, setF, lists, onAddList }) {
  const [selectedKey, setSelectedKey] = useState(null)
  const [dialog, setDialog] = useState(null)

  const stories = f.stories
  const index = stories.findIndex((s) => s.key === selectedKey)

  const setStories = (fn) => setF((prev) => ({ ...prev, stories: fn(prev.stories) }))

  const openAdd = () => setDialog({ isNew: true, story: newStory() })
  const openEdit = (story) => setDialog({ isNew: false, story })

  const move = (delta) => {
    const target = index + delta
    if (index < 0 || target < 0 || target >= stories.length) return
    setStories((list) => {
      const next = [...list]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  const remove = () => {
    if (index < 0) return
    const name = stories[index].title || 'senza titolo'
    if (!confirm(`Eliminare la storia «${name}»?`)) return
    setStories((list) => list.filter((s) => s.key !== selectedKey))
    setSelectedKey(null)
  }

  const onOk = (story) => {
    setStories((list) => {
      const i = list.findIndex((s) => s.key === story.key)
      if (i < 0) return [...list, story]
      const next = [...list]
      next[i] = story
      return next
    })
    setSelectedKey(story.key)
    setDialog(null)
  }

  const hasSelection = index >= 0

  return (
    <div className="covers">
      <div className="story-toolbar">
        <button type="button" title="Aggiungi storia" onClick={openAdd}>＋</button>
        <button
          type="button"
          title="Modifica storia"
          disabled={!hasSelection}
          onClick={() => openEdit(stories[index])}
        >
          ✎
        </button>
        <button type="button" title="Elimina storia" disabled={!hasSelection} onClick={remove}>
          🗑
        </button>
        <button type="button" title="Sposta su" disabled={index <= 0} onClick={() => move(-1)}>
          ↑
        </button>
        <button
          type="button"
          title="Sposta giù"
          disabled={!hasSelection || index >= stories.length - 1}
          onClick={() => move(1)}
        >
          ↓
        </button>
      </div>

      <div className="story-scroll">
        <table className="story-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Uscita</th>
              <th>Titolo</th>
              <th>Creators</th>
              <th>Personaggio</th>
              <th>Cover</th>
            </tr>
          </thead>
          <tbody>
            {stories.map((s, i) => (
              <tr
                key={s.key}
                className={s.key === selectedKey ? 'selected' : ''}
                onClick={() => setSelectedKey(s.key)}
                onDoubleClick={() => openEdit(s)}
              >
                <td>{i + 1}</td>
                <td>{s.issueNumber}</td>
                <td>{s.title}</td>
                <td>{s.creators.map((c) => c.name).filter(Boolean).join(', ')}</td>
                <td>{s.characters.map((c) => c.name).filter(Boolean).join(', ')}</td>
                <td><StoryThumb story={s} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {stories.length === 0 && (
          <p className="credits-empty">Nessuna storia: usa ＋ per aggiungerne una.</p>
        )}
      </div>

      {dialog && (
        <StoryDialog
          key={dialog.story.key}
          initial={dialog.story}
          isNew={dialog.isNew}
          isTpb={f.tpb}
          lists={lists}
          onAddList={onAddList}
          searchContext={[f.series, f.number].filter(Boolean).join(' ')}
          onOk={onOk}
          onCancel={() => setDialog(null)}
        />
      )}
    </div>
  )
}