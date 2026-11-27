from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from sqlmodel import Session, select

from auth import get_current_user
from covers import url_to_path
from db import active_name, get_session
from exporter import build_txt, build_xml
from models import (
    Character,
    Copy,
    Creator,
    Issue,
    Series,
    Story,
    StoryCharacter,
    StoryCreator,
)
from routers.helpers import number_key

router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])


def group(rows, key):
    out = {}
    for row in rows:
        out.setdefault(getattr(row, key), []).append(row)
    return out


@router.get("/export")
def export_collection(
    kind: str, scope: str = "all", session: Session = Depends(get_session)
):
    if kind not in ("xml", "txt") or scope not in ("all", "owned", "wishlist"):
        raise HTTPException(status_code=400, detail="Richiesta non valida")

    query = select(Copy)
    if scope != "all":
        query = query.where(Copy.status == scope)
    copies = session.exec(query).all()

    issues = {i.id: i for i in session.exec(select(Issue)).all()}
    series = {s.id: s for s in session.exec(select(Series)).all()}
    creators = group(session.exec(select(Creator).order_by(Creator.id)).all(), "issue_id")
    characters = group(session.exec(select(Character).order_by(Character.id)).all(), "issue_id")
    stories = group(
        session.exec(select(Story).order_by(Story.position, Story.id)).all(), "issue_id"
    )
    story_creators = group(
        session.exec(select(StoryCreator).order_by(StoryCreator.id)).all(), "story_id"
    )
    story_characters = group(
        session.exec(select(StoryCharacter).order_by(StoryCharacter.id)).all(), "story_id"
    )

    items = []
    for copy in copies:
        issue = issues.get(copy.issue_id)
        owner_series = series.get(issue.series_id) if issue else None
        if not issue or not owner_series:
            continue
        cover = url_to_path(issue.cover_url)
        items.append(
            {
                "series": owner_series,
                "issue": issue,
                "copy": copy,
                "creators": creators.get(issue.id, []),
                "characters": characters.get(issue.id, []),
                "stories": [
                    (s, story_creators.get(s.id, []), story_characters.get(s.id, []))
                    for s in stories.get(issue.id, [])
                ],
                "cover_path": str(cover) if cover and cover.is_file() else None,
            }
        )
    items.sort(
        key=lambda it: (
            it["series"].title.lower(),
            number_key(it["issue"].number),
            it["issue"].id,
            it["copy"].id,
        )
    )

    name = active_name() or "Fumettario"
    if kind == "xml":
        body, media, ext = build_xml(items, name), "application/xml", "xml"
    else:
        body, media, ext = build_txt(items, name), "text/plain", "txt"

    return Response(
        content=body,
        media_type=f"{media}; charset=utf-8",
        headers={
            "Content-Disposition": (
                f'attachment; filename="export.{ext}"; '
                f"filename*=UTF-8''{quote(f'{name}.{ext}')}"
            )
        },
    )