import { CoversTab } from './CoversTab'
import { CreditsTab } from './CreditsTab'
import { StoriesTab } from './StoriesTab'
import { DateTriple, Field, ListSelect, PriceInput, StarRating } from './ui'
import { TranslateButton } from './TranslateButton'

export function ComicFields({
  f, setF, tab, setTab, lists, onAddList, series = [],
  isEdit = false, indexValue, lookup, hint, hintUrl, children,
}) {
  const set = (k) => (e) => setF((prev) => ({ ...prev, [k]: e.target.value }))
  const setVal = (k) => (v) => setF((prev) => ({ ...prev, [k]: v }))

  const genreOptions = [...new Set([...(lists.genre ?? []), ...f.genres])].sort((a, b) =>
    a.localeCompare(b, 'it'),
  )

  const toggleGenre = (g) =>
    setF((prev) => ({
      ...prev,
      genres: prev.genres.includes(g)
        ? prev.genres.filter((x) => x !== g)
        : [...prev.genres, g],
    }))

  const addGenre = async () => {
    const name = prompt('Nuovo genere')
    if (!name || !name.trim()) return
    try {
      const saved = await onAddList('genre', name.trim())
      setF((prev) => ({
        ...prev,
        genres: prev.genres.includes(saved) ? prev.genres : [...prev.genres, saved],
      }))
    } catch (err) {
      alert(err.message)
    }
  }

  const pick = (kind, label, key) => (
    <ListSelect
      kind={kind}
      label={label}
      value={f[key]}
      lists={lists}
      onAdd={onAddList}
      onChange={setVal(key)}
    />
  )

  const tabs = [
    ['principale', 'Principale'],
    ['personale', 'Personale'],
    ['creatori', 'Creatori & Personaggi'],
    ['copertine', 'Copertine'],
    ['contenuto', 'Dettagli/contenuto'],
    ]

  return (
    <div className="cf">
      <div className="cf-tabs" role="tablist">
        {tabs.map(([id, label]) => (
          <button
            type="button"
            key={id}
            role="tab"
            className={tab === id ? 'active' : ''}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {isEdit && (
        <p className="hint">
          I dati dell'albo (schede Principale, Creatori, Copertine e Dettagli/contenuto, più
          il prezzo copertina) valgono per tutte le sue copie; il resto riguarda solo questa copia.
        </p>
      )}

      {tab === 'principale' && (
        <div className="cf-grid">
          <Field label="Serie" span={5}>
            <input
              list="series-list"
              value={f.series}
              onChange={set('series')}
              disabled={isEdit}
            />
            <datalist id="series-list">
              {series.map((s) => <option key={s.id} value={s.title} />)}
            </datalist>
          </Field>

          <Field label="TPB" span={2} composite>
            <div className="radios">
              <label>
                <input type="radio" name="tpb" checked={f.tpb} onChange={() => setVal('tpb')(true)} />
                Sì
              </label>
              <label>
                <input type="radio" name="tpb" checked={!f.tpb} onChange={() => setVal('tpb')(false)} />
                No
              </label>
            </div>
          </Field>

          <Field label="Data di pubblicazione" span={5} composite>
            <DateTriple f={f} setF={setF} prefix="pub" />
          </Field>

          <Field label="Uscita n." span={2}>
            <input value={f.number} onChange={set('number')} />
          </Field>

          <Field label="Variant" span={2}>
            <input value={f.variant} onChange={set('variant')} />
          </Field>

          <Field label="Codice a barre" span={5} composite>
            <div className="row">
              <input value={f.barcode} onChange={set('barcode')} />
              {lookup && (
                <>
                  <button type="button" title="Cerca dati online" onClick={lookup.search}>🔎</button>
                  <button type="button" title="Scansiona con la fotocamera" onClick={lookup.scan}>📷</button>
                </>
              )}
            </div>
          </Field>

          <Field label="Formato" span={3} composite>
            {pick('format', 'Formato', 'format')}
          </Field>

          {hint && (
            <p className="hint cf-item" style={{ '--span': 12 }}>
              {hint}{' '}
              {hintUrl && (
                <a href={hintUrl} target="_blank" rel="noreferrer">
                  Vedi la scheda su comics.org
                </a>
              )}
            </p>
          )}

          <Field label="Titolo" span={5}>
            <input value={f.title} onChange={set('title')} />
          </Field>

          <Field label="Casa editrice" span={4} composite>
            {pick('publisher', 'Casa editrice', 'publisher')}
          </Field>

          <Field label="Misure" span={3}>
            <input
              placeholder="16 x 21 cm"
              value={f.dimensions}
              onChange={set('dimensions')}
            />
          </Field>

          <div className="cf-item" style={{ '--span': 6 }}>
            <Field label="Sottotitolo">
              <input value={f.subtitle} onChange={set('subtitle')} />
            </Field>
            <div className="stack">
              <div className="cf-label">
                Genere{' '}
                <button type="button" className="plus" title="Aggiungi un genere" onClick={addGenre}>+</button>
              </div>
              <div className="genres">
                {genreOptions.map((g) => (
                  <label key={g}>
                    <input
                      type="checkbox"
                      checked={f.genres.includes(g)}
                      onChange={() => toggleGenre(g)}
                    />
                    {g}
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div className="cf-item" style={{ '--span': 6 }}>
            <Field label="Trama">
              <textarea value={f.plot} onChange={set('plot')} rows={8} />
              <TranslateButton text={f.plot} onApply={setVal('plot')} />
            </Field>
            <div className="two">
              <Field label="Num. pagine">
                <input type="number" min="0" value={f.pages} onChange={set('pages')} />
              </Field>
              <Field label="Linguaggio" composite>
                {pick('language', 'Linguaggio', 'language')}
              </Field>
            </div>
            <Field label="Colore" composite>
              {pick('color', 'Colore', 'color')}
            </Field>
          </div>
        </div>
      )}

      {tab === 'personale' && (
        <div className="cf-grid">
          <Field label="Proprietario" span={12} composite>
            {pick('owner', 'Proprietario', 'owner')}
          </Field>

          <Field label="Letto" span={3} composite>
            <div className="radios boxed">
              <label>
                <input type="radio" name="isRead" checked={f.isRead} onChange={() => setVal('isRead')(true)} />
                Sì
              </label>
              <label>
                <input type="radio" name="isRead" checked={!f.isRead} onChange={() => setVal('isRead')(false)} />
                No
              </label>
            </div>
          </Field>

          <Field label="Volte letto" span={2}>
            <input type="number" min="0" max="9999" value={f.timesRead} onChange={set('timesRead')} />
          </Field>

          <Field label="Data lettura" span={7} composite>
            <DateTriple f={f} setF={setF} prefix="read" />
          </Field>

          <Field label="Prezzo d'acquisto" span={5} composite>
            <PriceInput
              amount={f.price}
              currency={f.priceCurrency}
              onAmount={setVal('price')}
              onCurrency={setVal('priceCurrency')}
            />
          </Field>

          <Field label="Data d'acquisto" span={7} composite>
            <DateTriple f={f} setF={setF} prefix="buy" />
          </Field>

          <Field label="Prezzo copertina" span={6} composite>
            <PriceInput
              amount={f.coverPrice}
              currency={f.coverCurrency}
              onAmount={setVal('coverPrice')}
              onCurrency={setVal('coverCurrency')}
            />
          </Field>

          <Field label="Valore stimato" span={6} composite>
            <PriceInput
              amount={f.value}
              currency={f.valueCurrency}
              onAmount={setVal('value')}
              onCurrency={setVal('valueCurrency')}
            />
          </Field>

          <Field label="Condizione" span={6}>
            <input value={f.condition} onChange={set('condition')} />
          </Field>

          <Field label="Note" span={6}>
            <input value={f.notes} onChange={set('notes')} />
          </Field>
        </div>
      )}

      {tab === 'creatori' && <CreditsTab f={f} setF={setF} />}

      {tab === 'copertine' && <CoversTab f={f} setF={setF} />}

      {tab === 'contenuto' && (
        <StoriesTab f={f} setF={setF} lists={lists} onAddList={onAddList} />
      )}

      <div className="cf-footer">
        <div className="cf-grid">
          <Field label="Stato della collezione" span={4}>
            <select value={f.status} onChange={set('status')}>
              <option value="owned">Nella collezione</option>
              <option value="wishlist">Lista desideri</option>
            </select>
          </Field>

          <Field label="Storage Box" span={4} composite>
            {pick('storage_box', 'Storage Box', 'storageBox')}
          </Field>

          <Field label="Indice" span={2}>
            <input value={isEdit ? indexValue : 'Auto'} readOnly />
          </Field>

          <Field label="Quantità" span={2}>
            <input
              type="number"
              min="1"
              max="99"
              value={f.quantity}
              onChange={set('quantity')}
              disabled={isEdit}
            />
          </Field>

          <Field label="Voto" span={12} composite>
            <StarRating value={Number(f.rating) || 0} onChange={setVal('rating')} />
          </Field>
        </div>
        {children}
      </div>
    </div>
  )
}