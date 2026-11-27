from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, SQLModel

from auth import get_current_user
from db import get_session
from list_manager import (
    LABELS,
    PEOPLE,
    ListError,
    add_item,
    delete_values,
    list_items,
    merge_items,
    rename_item,
    series_id,
)
from routers.series import delete_series

router = APIRouter(prefix="/api/manage-lists", dependencies=[Depends(get_current_user)])


class NameIn(SQLModel):
    name: str


class RenameIn(SQLModel):
    old: str
    new: str


class DeleteIn(SQLModel):
    names: list[str]
    force: bool = False


class MergeIn(SQLModel):
    names: list[str]
    target: str


def fail(exc: ListError):
    raise HTTPException(status_code=exc.status, detail=exc.message)


@router.get("/{kind}")
def get_list(kind: str, session: Session = Depends(get_session)):
    if kind not in LABELS:
        raise HTTPException(status_code=404, detail="Elenco sconosciuto")
    try:
        items = list_items(session.connection(), kind)
    except ListError as exc:
        fail(exc)
    return {
        "kind": kind,
        "label": LABELS[kind],
        "items": items,
        "can_add": kind not in PEOPLE,
        "can_unused": kind not in PEOPLE,
    }


@router.post("/{kind}")
def add(kind: str, data: NameIn, session: Session = Depends(get_session)):
    try:
        name = add_item(session.connection(), kind, data.name)
    except ListError as exc:
        fail(exc)
    session.commit()
    return {"name": name}


@router.patch("/{kind}")
def rename(kind: str, data: RenameIn, session: Session = Depends(get_session)):
    try:
        name = rename_item(session.connection(), kind, data.old, data.new)
    except ListError as exc:
        fail(exc)
    session.commit()
    return {"name": name}


@router.post("/{kind}/delete")
def delete_many(kind: str, data: DeleteIn, session: Session = Depends(get_session)):
    conn = session.connection()
    try:
        used = {i["name"]: i["used"] for i in list_items(conn, kind)}
    except ListError as exc:
        fail(exc)
    if any(n not in used for n in data.names):
        raise HTTPException(status_code=404, detail="Elemento non trovato")
    in_use = [n for n in data.names if used[n]]
    if in_use and not data.force:
        raise HTTPException(
            status_code=409,
            detail="Alcuni elementi sono in uso: conferma per toglierli da tutti i fumetti",
        )

    try:
        if kind == "series":
            for name in data.names:
                if used[name]:
                    delete_series(series_id(conn, name), session)  # elimina anche albi e copie
                else:
                    delete_values(conn, kind, [name])
        else:
            delete_values(conn, kind, data.names)
    except ListError as exc:
        fail(exc)
    session.commit()
    return {"deleted": len(data.names)}


@router.post("/{kind}/merge")
def merge(kind: str, data: MergeIn, session: Session = Depends(get_session)):
    try:
        merge_items(session.connection(), kind, data.names, data.target)
    except ListError as exc:
        fail(exc)
    session.commit()
    return {"ok": True}