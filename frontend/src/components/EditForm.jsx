import { useEffect, useState } from 'react'
import { api } from '../api'
import { useLists } from '../hooks'
import { formProblem, issuePayload, copyPayload, listPairs, rowToForm } from '../lib/comicForm'
import { creditsPayload } from '../lib/credits'
import { storyFromApi, syncStories } from '../lib/stories'
import { ComicFields } from './ComicFields'
import { applyDetails } from '../lib/gcdDetails'
import Scanner from '../Scanner'
import { getSettings } from '../lib/settings'
import { playBeep } from '../lib/sound'

export function EditForm({ row, onSaved, onCancel }) {
  const { copy, issue } = row
  const [f, setF] = useState(() => rowToForm(row))
  const [tab, setTab] = useState('principale')
  const [creditsLoaded, setCreditsLoaded] = useState(false)
  const [storiesLoaded, setStoriesLoaded] = useState(false)
  const [error, setError] = useState('')
  const [hint, setHint] = useState('')
  const [hintUrl, setHintUrl] = useState('')
  const [scanning, setScanning] = useState(false)
  const { lists, add: addListItem, ensure } = useLists()

  // in modifica i dati trovati riempiono solo i campi vuoti
  const search = async (code) => {
    const clean = code.trim()
    if (!clean) return
    setHint('Ricerca in corso…')
    setHintUrl('')
    let res
    try {
      res = await api.lookup(clean)
    } catch {
      setHint('La ricerca online non ha risposto: riprova.')
      return
    }
    const d = res.found ? res.data : null
    const number = d?.number ?? res.periodical?.suggested_number
    setF((prev) => ({
      ...prev,
      number: prev.number || (number ?? ''),
      title: prev.title || (d?.title ?? ''),
      authors: prev.authors || (d?.authors ?? ''),
      publisher: prev.publisher || (d?.publisher ?? ''),
      cover: prev.cover || (d?.cover_url ?? ''),
    }))
    setF((prev) => applyDetails(prev, d?.details))
    setHintUrl(d?.url ?? '')
    if (d) setHint(`Dati trovati su ${d.source}: completati solo i campi vuoti.`)
    else if (number) setHint(`Numero ricavato dal codice: ${number}.`)
    else setHint('Nessun dato trovato.')
  }

  const onScan = (code) => {
    setScanning(false)
    const { scanBeep, scanAutoLookup } = getSettings()
    if (scanBeep) playBeep()
    setF((prev) => ({ ...prev, barcode: code }))
    if (scanAutoLookup) search(code)
  }

  useEffect(() => {
    api
      .credits(issue.id)
      .then((c) => {
        setF((prev) => ({
          ...prev,
          creators: c.creators.map((x) => ({
            role: x.role,
            name: x.name,
            sortName: x.sort_name ?? '',
          })),
          characters: c.characters.map((x) => ({
            name: x.name,
            sortName: x.sort_name ?? '',
            realName: x.real_name ?? '',
          })),
        }))
        setCreditsLoaded(true)
      })
      .catch(() => {})
  }, [issue.id])

  useEffect(() => {
    api
      .stories(issue.id)
      .then((list) => {
        setF((prev) => ({ ...prev, stories: list.map(storyFromApi) }))
        setStoriesLoaded(true)
      })
      .catch(() => {})
  }, [issue.id])

  const submit = async (e) => {
    e.preventDefault()
    const problem = formProblem(f, true)
    if (problem) {
      setTab(problem.tab)
      setError(problem.message)
      return
    }
    try {
      await ensure(listPairs(f))
      await api.updateIssue(issue.id, { number: f.number.trim(), ...issuePayload(f) })
      await api.updateCopy(copy.id, copyPayload(f))
      if (creditsLoaded) await api.saveCredits(issue.id, creditsPayload(f))
      if (storiesLoaded) await syncStories(issue.id, f.stories)

      if (f.coverRemove && issue.cover_url) await api.deleteCover(issue.id, 'front')
      if (f.backRemove && issue.back_cover_url) await api.deleteCover(issue.id, 'back')
      if (f.coverFile) {
        await api.uploadCover(issue.id, f.coverFile, 'front')
      } else if (
        !f.coverRemove &&
        f.cover &&
        f.cover.startsWith('http') &&
        f.cover !== issue.cover_url
      ) {
        await api.setCoverFromUrl(issue.id, f.cover, 'front')
      }
      if (f.backFile) await api.uploadCover(issue.id, f.backFile, 'back')

      onSaved()
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <form className="cf-form" onSubmit={submit} noValidate>
      <ComicFields
        f={f}
        setF={setF}
        tab={tab}
        setTab={setTab}
        lists={lists}
        onAddList={addListItem}
        isEdit
        indexValue={copy.id}
        lookup={{ search: () => search(f.barcode), scan: () => setScanning(true) }}
        hint={hint}
        hintUrl={hintUrl}
      >
        {error && <p className="error">{error}</p>}
        <div className="row">
          <button type="submit">Salva</button>
          <button type="button" onClick={onCancel}>Annulla</button>
        </div>
      </ComicFields>
      {scanning && <Scanner onResult={onScan} onClose={() => setScanning(false)} />}
    </form>
  )
}
