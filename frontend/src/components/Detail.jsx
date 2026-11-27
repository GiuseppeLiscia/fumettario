import { useState } from 'react'
import { CREATOR_ROLES } from '../lib/credits'
import { fmtDate, fmtPub, money } from '../lib/format'
import { useSettings } from '../lib/settings'
import { Lightbox } from './Lightbox'
import { Fact } from './ui'
import { StoriesSection } from './StoriesSection'
import { TranslateButton } from './TranslateButton'

export function Detail({
  row, credits, stories = [], onEdit, onDelete, onMarkOwned, onCoverFile,
}) {
  const { copy, issue, series } = row
  const [viewer, setViewer] = useState(null)
  const { hiddenDetail } = useSettings()
  const show = (name) => !hiddenDetail.includes(name) // Impostazioni → Campi Personalizzati
  const owned = copy.status === 'owned'
  const rating = copy.rating
    ? '★'.repeat(copy.rating) + '☆'.repeat(10 - copy.rating)
    : null

  const images = [
    issue.cover_url && { src: issue.cover_url, label: 'Copertina' },
    issue.back_cover_url && { src: issue.back_cover_url, label: 'Retro' },
  ].filter(Boolean)

  const byRole = {}
  credits.creators.forEach((c) => {
    ;(byRole[c.role] ??= []).push(c.name)
  })
  const roles = [
    ...CREATOR_ROLES.filter((r) => byRole[r]),
    ...Object.keys(byRole).filter((r) => !CREATOR_ROLES.includes(r)),
  ]

  return (
    <div className="detail">
      <div
        className="detail-cover"
        title="Trascina qui un'immagine per cambiare la copertina"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          const file = e.dataTransfer.files?.[0]
          if (file && file.type.startsWith('image/')) onCoverFile(file)
        }}
      >
        {issue.cover_url ? (
          <img
            className="zoomable"
            src={issue.cover_url}
            alt={`Copertina ${series.title} #${issue.number}`}
            onClick={() => setViewer(0)}
          />
        ) : (
          <div className="nocover big" />
        )}
        {issue.back_cover_url && (
          <img
            className="back-cover zoomable"
            src={issue.back_cover_url}
            alt="Retro"
            onClick={() => setViewer(issue.cover_url ? 1 : 0)}
          />
        )}
      </div>

      <div className="detail-body">
        <div className="detail-head">
          <div>
            <h2>{series.title} #{issue.number}</h2>
            {issue.title && <p className="subtitle">{issue.title}</p>}
            {issue.subtitle && <p className="subtitle">{issue.subtitle}</p>}
          </div>
          <div className="actions">
            {!owned && <button onClick={onMarkOwned}>Preso!</button>}
            <button onClick={onEdit}>Modifica</button>
            <button onClick={onDelete}>Elimina</button>
          </div>
        </div>

        {issue.plot && show('Trama') && (
          <>
            <h3>Trama</h3>
            <p className="plot" translate="no">{issue.plot}</p>
            <TranslateButton text={issue.plot} />
          </>
        )}

        {((show('Personaggi') && credits.characters.length > 0) ||
          (show('Riconoscimenti') && roles.length > 0)) && (
          <div className="detail-cols">
            {show('Personaggi') && (
              <div>
                <h3>Personaggi</h3>
                <dl className="facts">
                  {credits.characters.map((c) => (
                    <Fact key={c.id} label={c.name} value={c.real_name || '\u00a0'} />
                  ))}
                </dl>
              </div>
            )}
            {show('Riconoscimenti') && (
              <div>
                <h3>Riconoscimenti</h3>
                <dl className="facts">
                  {roles.map((r) => (
                    <Fact key={r} label={r} value={byRole[r].join(', ')} />
                  ))}
                </dl>
              </div>
            )}
          </div>
        )}

        <div className="detail-cols">
          {show('Albo') && (
          <div>
            <h3>Albo</h3>
            <dl className="facts">
              <Fact label="Serie" value={series.title} />
              <Fact
                label="Numero"
                value={issue.number + (issue.variant ? ` (${issue.variant})` : '')}
              />
              <Fact label="Autori" value={issue.authors} />
              <Fact label="Data" value={fmtPub(issue)} />
              <Fact label="Casa editrice" value={issue.publisher} />
              <Fact label="Formato" value={issue.format} />
              <Fact label="Misure" value={issue.dimensions} />
              <Fact label="TPB" value={issue.tpb ? 'Sì' : null} />
              <Fact label="Genere" value={issue.genres} />
              <Fact label="Pagine" value={issue.pages} />
              <Fact label="Linguaggio" value={issue.language} />
              <Fact label="Colore" value={issue.color} />
              <Fact label="Prezzo copertina" value={money(issue.cover_price, issue.cover_currency)} />
              <Fact label="Codice a barre" value={issue.barcode} />
            </dl>
          </div>
          )}

          {show('Dettagli personali') && (
          <div>
            <h3>Dettagli personali</h3>
            <dl className="facts">
              <Fact label="Stato" value={owned ? 'Nella collezione' : 'Lista desideri'} />
              <Fact label="Proprietario" value={copy.owner} />
              <Fact label="Letto" value={copy.is_read ? 'Sì' : null} />
              <Fact label="Volte letto" value={copy.times_read || null} />
              <Fact label="Data lettura" value={fmtDate(copy.read_date)} />
              <Fact label="Voto" value={rating} />
              <Fact label="Storage Box" value={copy.storage_box} />
              <Fact label="Condizione" value={copy.condition} />
              <Fact label="Note" value={copy.notes} />
            </dl>
          </div>
          )}

          {show('Valore') && (
          <div>
            <h3>Valore</h3>
            <dl className="facts">
              <Fact label="Prezzo pagato" value={money(copy.purchase_price, copy.purchase_currency)} />
              <Fact label="Valore stimato" value={money(copy.estimated_value, copy.estimated_currency)} />
              <Fact label="Data acquisto" value={fmtDate(copy.purchase_date)} />
            </dl>
          </div>
          )}
        </div>

        {show('Storie') && <StoriesSection stories={stories} />}
      </div>

      {viewer !== null && images.length > 0 && (
        <Lightbox images={images} start={viewer} onClose={() => setViewer(null)} />
      )}
    </div>
  )
}