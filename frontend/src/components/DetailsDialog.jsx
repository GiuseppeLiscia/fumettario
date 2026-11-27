import { useIssueResource } from '../hooks'
import { Detail } from './Detail'
import { FormDialog } from './FormDialog'

// «Vista dettagli» (doppio clic): la scheda completa dell'albo in una finestra
export function DetailsDialog({ row, version, onClose, onEdit, onMarkOwned, onDelete, onCoverFile }) {
  const credits = useIssueResource(row.issue.id, 'credits', version)
  const stories = useIssueResource(row.issue.id, 'stories', version)
  return (
    <FormDialog
      title="Dettagli"
      subtitle={`${row.series.title} #${row.issue.number}`}
      closeOnEscape
      closeLabel="Chiudi"
      onClose={onClose}
    >
      <Detail
        row={row}
        credits={credits}
        stories={stories}
        onEdit={() => {
          onClose()
          onEdit()
        }}
        onMarkOwned={onMarkOwned}
        onDelete={() => {
          onClose()
          onDelete()
        }}
        onCoverFile={onCoverFile}
      />
    </FormDialog>
  )
}