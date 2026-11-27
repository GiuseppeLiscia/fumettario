import { AddForm } from './AddForm'
import { FormDialog } from './FormDialog'

export function AddDialog({ onDone }) {
  return (
    <FormDialog title="Aggiungi un fumetto" onClose={onDone}>
      <AddForm onDone={onDone} />
    </FormDialog>
  )
}