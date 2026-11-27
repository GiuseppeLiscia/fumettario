import re
from auth import get_current_user
from db import get_session, LIST_KINDS
from fastapi import APIRouter, Depends, HTTPException
from models import ListItemCreate, ListValue
from sqlmodel import func, select, Session


router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])


@router.get("/lists")
def get_lists(session: Session = Depends(get_session)):
    result = {kind: [] for kind in LIST_KINDS}
    for item in session.exec(select(ListValue)).all():
        result.setdefault(item.kind, []).append(item.name)
    for names in result.values():
        names.sort(key=str.lower)
    return result


@router.post("/lists/{kind}")
def add_list_item(
    kind: str, data: ListItemCreate, session: Session = Depends(get_session)
):
    if kind not in LIST_KINDS:
        raise HTTPException(status_code=404, detail="Elenco sconosciuto")
    name = re.sub(r"\s+", " ", data.name.replace(",", " ")).strip()
    if not name or len(name) > 80:
        raise HTTPException(status_code=400, detail="Nome non valido")
    existing = session.exec(
        select(ListValue).where(
            ListValue.kind == kind, func.lower(ListValue.name) == name.lower()
        )
    ).first()
    if existing:
        return {"name": existing.name}
    session.add(ListValue(kind=kind, name=name))
    session.commit()
    return {"name": name}
