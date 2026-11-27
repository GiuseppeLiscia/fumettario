import json
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, SQLModel, col, or_, select

from auth import get_current_user
from db import get_session
from filter_engine import (
    NONE_KEY,
    FilterError,
    build_record,
    compile_filter,
    fields_used,
    folder_fields,
    folder_values,
    matches,
    valid_folder,
)
from models import (
    Character,
    Copy,
    Creator,
    Issue,
    Loan,
    SavedFilter,
    Series,
    Story,
    StoryCharacter,
    StoryCreator,
)
from routers.helpers import number_key

router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])

MAX_DEFINITION = 60_000


class FilterIn(SQLModel):
    name: str
    definition: dict


class FilterPatch(SQLModel):
    name: Optional[str] = None
    definition: Optional[dict] = None


class QueryIn(SQLModel):
    status: Optional[str] = None
    q: Optional[str] = None
    series_id: Optional[int] = None
    filter: Optional[dict] = None
    folder_by: Optional[str] = None
    folder_value: Optional[str] = None

def clean_name(raw) -> str:
    name = " ".join((raw or "").split())[:80]
    if not name:
        raise HTTPException(status_code=400, detail="Il nome non può essere vuoto")
    return name


def dump_definition(definition: dict) -> str:
    try:
        compile_filter(definition)
    except FilterError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    text = json.dumps(definition, ensure_ascii=False)
    if len(text) > MAX_DEFINITION:
        raise HTTPException(status_code=413, detail="Il filtro è troppo grande")
    return text


def to_dict(row: SavedFilter) -> dict:
    return {"id": row.id, "name": row.name, "definition": json.loads(row.definition)}


# ---------- Filtri salvati ----------

@router.get("/filters")
def list_filters(session: Session = Depends(get_session)):
    rows = session.exec(select(SavedFilter)).all()
    return [to_dict(r) for r in sorted(rows, key=lambda r: (r.name.lower(), r.id))]


@router.post("/filters")
def create_filter(data: FilterIn, session: Session = Depends(get_session)):
    row = SavedFilter(name=clean_name(data.name), definition=dump_definition(data.definition))
    session.add(row)
    session.commit()
    session.refresh(row)
    return to_dict(row)


@router.patch("/filters/{filter_id}")
def update_filter(filter_id: int, data: FilterPatch, session: Session = Depends(get_session)):
    row = session.get(SavedFilter, filter_id)
    if not row:
        raise HTTPException(status_code=404, detail="Filtro non trovato")
    if data.name is not None:
        row.name = clean_name(data.name)
    if data.definition is not None:
        row.definition = dump_definition(data.definition)
    session.add(row)
    session.commit()
    session.refresh(row)
    return to_dict(row)


@router.delete("/filters/{filter_id}")
def delete_filter(filter_id: int, session: Session = Depends(get_session)):
    row = session.get(SavedFilter, filter_id)
    if not row:
        raise HTTPException(status_code=404, detail="Filtro non trovato")
    session.delete(row)
    session.commit()
    return {"ok": True}


@router.get("/filter-fields")
def filter_fields(session: Session = Depends(get_session)):
    roles = set(session.exec(select(Creator.role).distinct()).all())
    roles |= set(session.exec(select(StoryCreator.role).distinct()).all())
    return {"roles": sorted((r for r in roles if r), key=str.lower)}


# ---------- Albi filtrati ----------

def load_extras(session: Session, used: set) -> dict:
    everything = "any" in used
    need_creators = everything or "creator" in used or any(f.startswith("role:") for f in used)
    need_characters = everything or "character" in used
    need_stories = everything or "story_title" in used

    extras: dict = {"creators": {}, "characters": {}, "stories": {}, "loans": {}}
    story_issue = {}
    if need_creators or need_characters:
        story_issue = {sid: iid for sid, iid in session.exec(select(Story.id, Story.issue_id)).all()}

    if need_creators:
        for c in session.exec(select(Creator)).all():
            extras["creators"].setdefault(c.issue_id, []).append((c.role, c.name))
        for c in session.exec(select(StoryCreator)).all():
            iid = story_issue.get(c.story_id)
            if iid is not None:
                extras["creators"].setdefault(iid, []).append((c.role, c.name))
    if need_characters:
        for c in session.exec(select(Character)).all():
            extras["characters"].setdefault(c.issue_id, []).append(c.name)
        for c in session.exec(select(StoryCharacter)).all():
            iid = story_issue.get(c.story_id)
            if iid is not None:
                extras["characters"].setdefault(iid, []).append(c.name)
    if need_stories:
        for s in session.exec(select(Story).order_by(Story.position, Story.id)).all():
            if s.title:
                extras["stories"].setdefault(s.issue_id, []).append(s.title)
    if "loan" in used:
        rows = session.exec(
            select(Loan, Copy)
            .join(Copy, Loan.copy_id == Copy.id)
            .where(Loan.issue_id == Copy.issue_id, col(Loan.returned_date).is_(None))
        ).all()
        for loan, _ in rows:
            extras["loans"][loan.copy_id] = loan.borrower    
    return extras
@router.post("/copies/query")
def query_copies(data: QueryIn, session: Session = Depends(get_session)):
    flt = None
    if data.filter:
        try:
            flt = compile_filter(data.filter)
        except FilterError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    folder_by = data.folder_by
    if folder_by and not valid_folder(folder_by):
        raise HTTPException(status_code=400, detail="Cartella sconosciuta")

    query = (
        select(Copy, Issue, Series)
        .join(Issue, Copy.issue_id == Issue.id)
        .join(Series, Issue.series_id == Series.id)
    )
    if data.status:
        query = query.where(Copy.status == data.status)
    if data.series_id is not None:
        query = query.where(Issue.series_id == data.series_id)
    if data.q:
        like = f"%{data.q.strip()}%"
        query = query.where(or_(Series.title.ilike(like), Issue.title.ilike(like)))
    rows = list(session.exec(query).all())

    if flt or folder_by:
        used = fields_used(flt["root"]) if flt else set()
        if folder_by:
            used = used | folder_fields(folder_by)
        extras = load_extras(session, used)
        kept = []
        for r in rows:
            rec = build_record(r[0], r[1], r[2], extras)
            if folder_by and data.folder_value is not None:
                values = folder_values(rec, folder_by)
                if data.folder_value == NONE_KEY:
                    in_folder = not values
                else:
                    in_folder = data.folder_value in values
                if not in_folder:
                    continue
            if flt and not matches(flt, rec):
                continue
            kept.append(r)
        rows = kept

    rows.sort(key=lambda r: (r[2].title.lower(), number_key(r[1].number), r[1].id, r[0].id))
    return [{"copy": c, "issue": i, "series": s} for c, i, s in rows]