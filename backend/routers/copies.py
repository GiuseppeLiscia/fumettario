from auth import get_current_user
from db import get_session
from fastapi import APIRouter, Depends, HTTPException
from models import Copy, CopyCreate, CopyUpdate, Issue, Series
from sqlmodel import func, or_, select, Session
from typing import Optional
from routers.helpers import number_key


router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])


@router.post("/copies", response_model=Copy)
def create_copy(data: CopyCreate, session: Session = Depends(get_session)):
    if not session.get(Issue, data.issue_id):
        raise HTTPException(status_code=404, detail="Albo non trovato")
    copy = Copy.model_validate(data)
    session.add(copy)
    session.commit()
    session.refresh(copy)
    return copy


@router.get("/copies")
def list_copies(
    status: Optional[str] = None,
    q: Optional[str] = None,
    series_id: Optional[int] = None,
    session: Session = Depends(get_session),
):
    query = (
        select(Copy, Issue, Series)
        .join(Issue, Copy.issue_id == Issue.id)
        .join(Series, Issue.series_id == Series.id)
    )
    if status:
        query = query.where(Copy.status == status)
    if series_id is not None:
        query = query.where(Issue.series_id == series_id)
    if q:
        like = f"%{q.strip()}%"
        query = query.where(or_(Series.title.ilike(like), Issue.title.ilike(like)))
    rows = list(session.exec(query).all())
    rows.sort(
        key=lambda r: (r[2].title.lower(), number_key(r[1].number), r[1].id, r[0].id)
    )
    return [{"copy": c, "issue": i, "series": s} for c, i, s in rows]


@router.patch("/copies/{copy_id}", response_model=Copy)
def update_copy(
    copy_id: int, data: CopyUpdate, session: Session = Depends(get_session)
):
    copy = session.get(Copy, copy_id)
    if not copy:
        raise HTTPException(status_code=404, detail="Copia non trovata")
    copy.sqlmodel_update(data.model_dump(exclude_unset=True))
    session.add(copy)
    session.commit()
    session.refresh(copy)
    return copy


@router.delete("/copies/{copy_id}")
def delete_copy(copy_id: int, session: Session = Depends(get_session)):
    copy = session.get(Copy, copy_id)
    if not copy:
        raise HTTPException(status_code=404, detail="Copia non trovata")
    session.delete(copy)
    session.commit()
    return {"ok": True}


@router.get("/stats")
def stats(session: Session = Depends(get_session)):
    def count_copies(status: str) -> int:
        query = select(func.count(Copy.id)).where(Copy.status == status)
        return session.exec(query).one()

    def totals(price, currency) -> dict:
        rows = session.exec(
            select(currency, func.coalesce(func.sum(price), 0))
            .where(Copy.status == "owned")
            .group_by(currency)
        ).all()
        result: dict[str, float] = {}
        for code, total in rows:
            if total:
                key = code or "EUR"
                result[key] = result.get(key, 0) + total
        return result

    return {
        "series": session.exec(select(func.count(Series.id))).one(),
        "owned": count_copies("owned"),
        "wishlist": count_copies("wishlist"),
        "total_spent": totals(Copy.purchase_price, Copy.purchase_currency),
        "estimated_value": totals(Copy.estimated_value, Copy.estimated_currency),
    }
