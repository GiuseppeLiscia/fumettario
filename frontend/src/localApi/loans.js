// Prestiti sul telefono: registrazione, restituzione, riepilogo e nomi (come routers/loans.py e loan_rules.py).
import { HttpError } from './router.js'
import { selectObjects } from './serialize.js'

const fail = (message, status = 400) => { throw new HttpError(status, message) }
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const italian = (iso) => iso.split('-').reverse().join('/')
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '') || fail('Data non valida', 422)

function notesOf(raw) {
  const text = String(raw ?? '').trim()
  if (text.length > 2000) fail('Le note sono troppo lunghe (massimo 2000 caratteri)')
  return text || null
}

async function borrowers(run) {
  const rows = await run("SELECT name FROM list_values WHERE kind = 'borrower' UNION SELECT borrower FROM loans")
  const unique = new Map(rows.filter(([n]) => n).map(([n]) => [n.toLowerCase(), n]))
  return [...unique.values()].sort((a, b) => a.localeCompare(b, 'it'))
}

const one = async (run, id) => (await selectObjects(run, 'loans', 'WHERE l.id = ?', [id]))[0]

export function registerLoanHandlers(router) {
  router.add('GET', '/api/loans/borrowers', async ({ run }) => borrowers(run))

  router.add('POST', '/api/loans', async ({ run, body }) => {
    const [copy] = await run('SELECT issue_id, status FROM copies WHERE id = ?', [Number(body.copy_id)])
    if (!copy) fail('Copia non trovata', 404)
    const [issueId, status] = copy
    let name = String(body.borrower ?? '').split(/\s+/).filter(Boolean).join(' ')
    if (!name) fail('Indica a chi presti il fumetto')
    if (name.length > 120) fail('Il nome è troppo lungo (massimo 120 caratteri)')
    name = (await borrowers(run)).find((n) => n.toLowerCase() === name.toLowerCase()) ?? name
    const notes = notesOf(body.notes)
    isDate(body.loan_date)
    if (status !== 'owned') fail('Si può prestare solo un fumetto della collezione, non della lista desideri')
    if (body.loan_date > today()) fail('La data del prestito non può essere nel futuro')
    const [open] = await run('SELECT borrower, loan_date FROM loans WHERE copy_id = ? AND issue_id = ? AND returned_date IS NULL', [Number(body.copy_id), issueId])
    if (open) fail(`Questo fumetto è già in prestito a ${open[0]} dal ${italian(open[1])}`, 409)
    await run('INSERT INTO loans (copy_id, issue_id, borrower, loan_date, notes) VALUES (?, ?, ?, ?, ?)',
      [Number(body.copy_id), issueId, name, body.loan_date, notes])
    return one(run, (await run('SELECT max(id) FROM loans'))[0][0])
  })

  router.add('POST', '/api/loans/:id/return', async ({ run, params, body }) => {
    const id = Number(params.id)
    const [loan] = await run('SELECT l.loan_date, l.returned_date FROM loans l JOIN copies c ON c.id = l.copy_id AND c.issue_id = l.issue_id WHERE l.id = ?', [id])
    if (!loan) fail('Prestito non trovato', 404)
    const [since, already] = loan
    const notes = notesOf(body.notes)
    const returnNotes = notesOf(body.return_notes)
    isDate(body.returned_date)
    if (already) fail(`Questo prestito è già stato chiuso il ${italian(already)}`, 409)
    if (body.returned_date > today()) fail('La data di restituzione non può essere nel futuro')
    if (body.returned_date < since) fail(`La data di restituzione non può essere precedente al prestito (${italian(since)})`)
    await run('UPDATE loans SET returned_date = ?, notes = ?, return_notes = ? WHERE id = ?', [body.returned_date, notes, returnNotes, id])
    return one(run, id)
  })

  router.add('GET', '/api/loans/overview', async ({ run }) => {
    const keys = ['id', 'copy_id', 'borrower', 'loan_date', 'notes', 'returned_date', 'return_notes', 'series', 'number', 'variant', 'title']
    const rows = await run(
      `SELECT l.id AS id, l.copy_id AS copy_id, l.borrower AS borrower, l.loan_date AS loan_date, l.notes AS notes,
              l.returned_date AS returned_date, l.return_notes AS return_notes, s.title AS series, i.number AS number,
              i.variant AS variant, i.title AS title
       FROM loans l JOIN copies c ON c.id = l.copy_id AND c.issue_id = l.issue_id
       JOIN issue i ON i.id = c.issue_id JOIN series s ON s.id = i.series_id`)
    const items = rows.map((row) => Object.fromEntries(keys.map((k, n) => [k, row[n]])))
    const newest = (field) => (a, b) => b[field].localeCompare(a[field]) || b.id - a.id
    return {
      current: items.filter((i) => !i.returned_date).sort(newest('loan_date')),
      history: items.filter((i) => i.returned_date).sort(newest('returned_date')),
    }
  })
}
