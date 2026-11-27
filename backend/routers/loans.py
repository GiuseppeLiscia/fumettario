from datetime import date
from typing import Optional
from list_manager import names_of
from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, SQLModel, col, select

from auth import get_current_user
from db import get_session
from loan_rules import (
    LoanError,
    check_can_lend,
    check_can_return,
    clean_borrower,
    clean_notes,
    split_overview,
)
from models import Copy, Issue, Loan, Series

router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])


class LoanIn(SQLModel):
    copy_id: int
    borrower: str
    loan_date: date
    notes: Optional[str] = None


def open_loan_of(session: Session, copy: Copy) -> Optional[Loan]:
    return session.exec(
        select(Loan).where(
            Loan.copy_id == copy.id,
            Loan.issue_id == copy.issue_id,
            col(Loan.returned_date).is_(None),
        )
    ).first()


@router.get("/loans/borrowers")
def list_borrowers(session: Session = Depends(get_session)):
    return names_of(session.connection(), "borrower")


@router.get("/loans")
def list_loans(
    copy_id: Optional[int] = None,
    open_only: bool = False,
    session: Session = Depends(get_session),
):
    query = (
        select(Loan, Copy)
        .join(Copy, Loan.copy_id == Copy.id)
        .where(Loan.issue_id == Copy.issue_id)
    )
    if copy_id is not None:
        query = query.where(Loan.copy_id == copy_id)
    if open_only:
        query = query.where(col(Loan.returned_date).is_(None))
    rows = session.exec(query.order_by(col(Loan.loan_date).desc(), col(Loan.id).desc())).all()
    return [loan for loan, _ in rows]


@router.post("/loans")
def create_loan(data: LoanIn, session: Session = Depends(get_session)):
    copy = session.get(Copy, data.copy_id)
    if not copy:
        raise HTTPException(status_code=404, detail="Copia non trovata")

    known = names_of(session.connection(), "borrower")
    current = open_loan_of(session, copy)
    try:
        borrower = clean_borrower(data.borrower, known)
        notes = clean_notes(data.notes)
        check_can_lend(
            copy.status,
            data.loan_date,
            date.today(),
            current.borrower if current else None,
            current.loan_date if current else None,
        )
    except LoanError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc)) from exc

    loan = Loan(
        copy_id=copy.id,
        issue_id=copy.issue_id,
        borrower=borrower,
        loan_date=data.loan_date,
        notes=notes,
    )
    session.add(loan)
    session.commit()
    session.refresh(loan)
    return loan

class ReturnIn(SQLModel):
    returned_date: date
    return_notes: Optional[str] = None
    notes: Optional[str] = None


@router.post("/loans/{loan_id}/return")
def return_loan(loan_id: int, data: ReturnIn, session: Session = Depends(get_session)):
    loan = session.get(Loan, loan_id)
    copy = session.get(Copy, loan.copy_id) if loan else None
    if not loan or not copy or copy.issue_id != loan.issue_id:
        raise HTTPException(status_code=404, detail="Prestito non trovato")
    try:
        notes = clean_notes(data.notes)
        return_notes = clean_notes(data.return_notes)
        check_can_return(data.returned_date, loan.loan_date, date.today(), loan.returned_date)
    except LoanError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc)) from exc

    loan.returned_date = data.returned_date
    loan.notes = notes
    loan.return_notes = return_notes
    session.add(loan)
    session.commit()
    session.refresh(loan)
    return loan

@router.get("/loans/overview")
def loans_overview(session: Session = Depends(get_session)):
    rows = session.exec(
        select(Loan, Copy, Issue, Series)
        .join(Copy, Loan.copy_id == Copy.id)
        .join(Issue, Copy.issue_id == Issue.id)
        .join(Series, Issue.series_id == Series.id)
        .where(Loan.issue_id == Copy.issue_id)
    ).all()
    items = [
        {
            "id": loan.id,
            "copy_id": loan.copy_id,
            "borrower": loan.borrower,
            "loan_date": loan.loan_date,
            "notes": loan.notes,
            "returned_date": loan.returned_date,
            "return_notes": loan.return_notes,
            "series": series.title,
            "number": issue.number,
            "variant": issue.variant,
            "title": issue.title,
        }
        for loan, copy, issue, series in rows
    ]
    return split_overview(items)