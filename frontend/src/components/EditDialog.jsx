import { EditForm } from './EditForm'
import { FormDialog } from './FormDialog'

// «Modifica un fumetto» e «Duplica un fumetto»: il modulo di modifica in una finestra a parte
export function EditDialog({ row, duplicated, onClose, onSaved }) {
  const { series, issue } = row
  return (
    <FormDialog
      title={duplicated ? 'Duplica un fumetto' : 'Modifica un fumetto'}
      subtitle={`${series.title} #${issue.number}`}
      note={
        duplicated
          ? "È stata creata una copia dell'albo: modifica i dati e premi Salva. Con Annulla la copia resta con gli stessi dati (si elimina con Rimuovi un fumetto)."
          : undefined
      }
      onClose={onClose}
    >
      <EditForm key={row.copy.id} row={row} onCancel={onClose} onSaved={onSaved} />
    </FormDialog>
  )
}