import { useEffect, useState } from 'react'
import { api } from '../api'
import Scanner from '../Scanner'
import { ComicFields } from './ComicFields'
import { applyDetails } from '../lib/gcdDetails'
import { useLists } from '../hooks'
import { EMPTY, copyPayload, formProblem, issuePayload, issueToForm, listPairs } from '../lib/comicForm'
import { creditsPayload } from '../lib/credits'
import { syncStories } from '../lib/stories'
import { getSettings, withDefaultCurrency } from '../lib/settings'
import { playBeep } from '../lib/sound'

export function AddForm({ onDone }) {
  const [f, setF] = useState(() => withDefaultCurrency(EMPTY))
  const [tab, setTab] = useState('principale')
  const [series, setSeries] = useState([])
  const [error, setError] = useState('')
  const [hint, setHint] = useState('')
  const [hintUrl, setHintUrl] = useState('')
  const [scanning, setScanning] = useState(false)
  const { lists, add: addListItem, ensure } = useLists()

  useEffect(() => { api.series().then(setSeries) }, [])

  const fillFromBarcode = async (code) => {
    const clean = code.trim()
    if (!clean) return
    setHint('Ricerca in corso…')
    setHintUrl('')

    const found = await api.issuesByBarcode(clean).catch(() => [])
    const issue = found[0]
    if (issue) {
      const s = series.find((x) => x.id === issue.series_id)
      setF((prev) => ({ ...prev, ...issueToForm(issue, s?.title ?? prev.series) }))
      setHint('Albo già presente nel tuo catalogo.')
      // i campi rimasti vuoti si completano dall'indice completo, se c'è
      const extra = await api.lookup(clean).catch(() => null)
      if (extra?.data?.details) {
        setF((prev) => applyDetails(prev, extra.data.details))
        setHint('Albo già presente nel tuo catalogo. Campi vuoti completati dal Grand Comics Database.')
      }
      return
    }

    let res = null
    let failed = false
    try {
      res = await api.lookup(clean)
    } catch {
      failed = true
    }

    if (res?.found) {
      const d = res.data
      setF((prev) => ({
        ...prev,
        barcode: clean,
        series: d.series_title ?? prev.series,
        number: d.number ?? prev.number,
        title: d.title ?? prev.title,
        authors: d.authors ?? '',
        cover: d.cover_url ?? '',
        publisher: d.publisher ?? prev.publisher,
      }))
      setF((prev) => applyDetails(prev, d.details))
      setHintUrl(d.url ?? '')
      setHint(`Dati trovati su ${d.source}. Controlla e completa i campi.`)
      return
    }

    if (res?.periodical) {
      const p = res.periodical
      setF((prev) => ({
        ...prev,
        barcode: clean,
        series: p.series_title ?? prev.series,
        number: p.suggested_number ?? prev.number,
      }))
      const parts = []
      if (p.series_title) parts.push(`Testata riconosciuta: ${p.series_title}.`)
      if (p.suggested_number) {
        parts.push(
          p.verified
            ? `Numero ${p.suggested_number} ricavato dal codice (regola verificata su altri albi della testata).`
            : `Numero ipotizzato dal codice: ${p.suggested_number} (controllalo).`,
        )
      }
      setHint(
        parts.length
          ? parts.join(' ')
          : 'Codice di un periodico non presente nelle fonti: compila a mano.',
      )
      return
    }

    setF((prev) => ({ ...prev, barcode: clean }))
    setHint(
      failed
        ? 'La ricerca online non ha risposto: riprova o compila a mano.'
        : 'Nessun dato trovato: compila a mano.',
    )
  }

  const onScan = (code) => {
    setScanning(false)
    const { scanBeep, scanAutoLookup } = getSettings()
    if (scanBeep) playBeep()
    if (scanAutoLookup) {
      fillFromBarcode(code)
    } else {
      setF((prev) => ({ ...prev, barcode: code.trim() }))
      setHint('Codice acquisito: usa il pulsante di ricerca accanto al codice per scaricare i dati da internet.')
    }
  }

  const submit = async (e) => {
    e.preventDefault()
    const problem = formProblem(f, false)
    if (problem) {
      setTab(problem.tab)
      setError(problem.message)
      return
    }
    const name = f.series.trim()
    const number = f.number.trim()
    try {
      await ensure(listPairs(f))
      let s = series.find((x) => x.title.toLowerCase() === name.toLowerCase())
      if (!s) s = await api.createSeries({ title: name })

      const variant = f.variant.trim()
      const existing = await api.issues(s.id)
      let issue = existing.find(
        (i) => i.number === number && (i.variant ?? '') === variant,
      )
      const createdNow = !issue
      if (!issue) {
        issue = await api.createIssue({
          series_id: s.id,
          number,
          cover_url: (f.coverFile || f.coverRemove) ? null : (f.cover || null),
          ...issuePayload(f),
        })
      }
      if (f.creators.length || f.characters.length) {
        let allowed = createdNow
        if (!allowed) {
          const current = await api.credits(issue.id)
          allowed = !current.creators.length && !current.characters.length
        }
        if (allowed) await api.saveCredits(issue.id, creditsPayload(f))
      }
      if (f.stories.length) {
        let allowedStories = createdNow
        if (!allowedStories) {
          allowedStories = (await api.stories(issue.id)).length === 0
        }
        if (allowedStories) await syncStories(issue.id, f.stories)
      }
      const quantity = Math.max(1, Math.min(99, Number(f.quantity) || 1))
      const all = await api.copies()
      const same = all.filter(
        (r) => r.issue.id === issue.id && r.copy.status === f.status,
      )
      if (
        same.length &&
        !confirm(`Hai già ${same.length} copia/e di questo albo. Aggiungerne altre ${quantity}?`)
      ) {
        return
      }

      if (f.coverFile) await api.uploadCover(issue.id, f.coverFile, 'front')
      if (f.backFile) await api.uploadCover(issue.id, f.backFile, 'back')
      for (let i = 0; i < quantity; i++) {
        await api.createCopy({ issue_id: issue.id, ...copyPayload(f) })
      }
      onDone()
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <>
      <form className="cf-form" onSubmit={submit} noValidate>
        <ComicFields
          f={f}
          setF={setF}
          tab={tab}
          setTab={setTab}
          lists={lists}
          onAddList={addListItem}
          series={series}
          lookup={{ search: () => fillFromBarcode(f.barcode), scan: () => setScanning(true) }}
          hint={hint}
          hintUrl={hintUrl}
        >
          {error && <p className="error">{error}</p>}
          <div className="row">
            <button type="submit">Salva</button>
            <button type="button" onClick={onDone}>Annulla</button>
          </div>
        </ComicFields>
      </form>
      {scanning && <Scanner onResult={onScan} onClose={() => setScanning(false)} />}
    </>
  )
}
