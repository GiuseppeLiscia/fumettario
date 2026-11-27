"""Regole dei prestiti: pulizia dei dati e controlli prima di registrare un prestito."""
from datetime import date
from typing import Optional

MAX_BORROWER = 120
MAX_NOTES = 2000


class LoanError(ValueError):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def clean_borrower(raw, known_names=()) -> str:
    """Nome del destinatario senza spazi doppi; se esiste già (anche con maiuscole diverse) si riusa quello salvato."""
    name = " ".join(str(raw or "").split())
    if not name:
        raise LoanError("Indica a chi presti il fumetto")
    if len(name) > MAX_BORROWER:
        raise LoanError(f"Il nome è troppo lungo (massimo {MAX_BORROWER} caratteri)")
    for known in known_names:
        if known.casefold() == name.casefold():
            return known
    return name


def clean_notes(raw) -> Optional[str]:
    text = str(raw or "").strip()
    if len(text) > MAX_NOTES:
        raise LoanError(f"Le note sono troppo lunghe (massimo {MAX_NOTES} caratteri)")
    return text or None


def check_can_lend(
    copy_status,
    loan_date: date,
    today: date,
    open_borrower: Optional[str] = None,
    open_since: Optional[date] = None,
) -> None:
    if copy_status != "owned":
        raise LoanError("Si può prestare solo un fumetto della collezione, non della lista desideri")
    if loan_date > today:
        raise LoanError("La data del prestito non può essere nel futuro")
    if open_borrower:
        since = f" dal {open_since:%d/%m/%Y}" if open_since else ""
        raise LoanError(f"Questo fumetto è già in prestito a {open_borrower}{since}", status=409)

def check_can_return(
    returned_date: date,
    loan_date: date,
    today: date,
    already_returned: Optional[date] = None,
) -> None:
    if already_returned:
        raise LoanError(f"Questo prestito è già stato chiuso il {already_returned:%d/%m/%Y}", status=409)
    if returned_date > today:
        raise LoanError("La data di restituzione non può essere nel futuro")
    if returned_date < loan_date:
        raise LoanError(f"La data di restituzione non può essere precedente al prestito ({loan_date:%d/%m/%Y})")

def split_overview(items):
    """Divide i prestiti in corso (più recenti prima) e storico (restituiti per ultimi prima)."""
    current = sorted(
        (i for i in items if not i["returned_date"]),
        key=lambda i: (i["loan_date"], i["id"]),
        reverse=True,
    )
    history = sorted(
        (i for i in items if i["returned_date"]),
        key=lambda i: (i["returned_date"], i["id"]),
        reverse=True,
    )
    return {"current": current, "history": history}