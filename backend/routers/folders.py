from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, select

from auth import get_current_user
from db import get_session
from filter_engine import (
    NONE_KEY,
    build_record,
    folder_fields,
    folder_sort_key,
    folder_values,
    valid_folder,
)
from models import Copy, Issue, Series
from routers.filters import load_extras

router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])


@router.get("/folders")
def get_folders(by: str, session: Session = Depends(get_session)):
    if not valid_folder(by):
        raise HTTPException(status_code=400, detail="Cartella sconosciuta")

    rows = session.exec(
        select(Copy, Issue, Series)
        .join(Issue, Copy.issue_id == Issue.id)
        .join(Series, Issue.series_id == Series.id)
    ).all()
    extras = load_extras(session, folder_fields(by))

    counts: dict = {}
    none = 0
    for copy, issue, series in rows:
        values = folder_values(build_record(copy, issue, series, extras), by)
        if not values:
            none += 1
        for value in values:
            counts[value] = counts.get(value, 0) + 1

    folders = [
        {"key": name, "name": name, "count": counts[name]}
        for name in sorted(counts, key=folder_sort_key(by))
    ]
    if none:
        folders.insert(0, {"key": NONE_KEY, "name": "[Nessuno]", "count": none})
    return {"by": by, "total": len(rows), "folders": folders}