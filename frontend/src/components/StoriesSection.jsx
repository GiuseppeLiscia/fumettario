import { CREATOR_ROLES } from '../lib/credits'
import { TranslateButton } from './TranslateButton'

const roleRank = (role) => {
  const i = CREATOR_ROLES.indexOf(role)
  return i === -1 ? CREATOR_ROLES.length : i
}

export function StoriesSection({ stories }) {
  if (!stories.length) return null

  return (
    <section className="stories">
      <h3>Storie</h3>
      {stories.map((s) => {
        const names = [...s.creators]
          .sort((a, b) => roleRank(a.role) - roleRank(b.role))
          .map((c) => c.name)
          .join(', ')

        return (
          <article key={s.id} className="story-item">
            <div className="story-top">
              <strong>{s.title || 'Senza titolo'}</strong>
              {(s.start_page > 0 || s.pages) && (
                <span className="story-pages">
                  {s.start_page > 0 && <b>pag. {s.start_page}</b>}
                  {s.pages ? <span>{s.pages} pagine</span> : null}
                </span>
              )}
            </div>
            {s.plot && (
              <>
                <p className="story-plot" translate="no">{s.plot}</p>
                <TranslateButton text={s.plot} />
              </>
            )}
            {names && <p className="story-creators">{names}</p>}
          </article>
        )
      })}
    </section>
  )
}