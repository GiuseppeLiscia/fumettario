from auth import get_current_user
from covers import (
    fetch_image,
    MAX_UPLOAD_BYTES,
    remove_cover_file,
    resolve_cover,
    store_cover,
)
from db import get_session
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from models import CoverUrlIn, Issue, Series
from sqlmodel import Session


router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])


@router.get("/covers/{path:path}")
def get_cover(path: str):
    file = resolve_cover(path)
    if file is None or not file.is_file():
        raise HTTPException(status_code=404, detail="Copertina non trovata")
    return FileResponse(
        file, headers={"Cache-Control": "private, max-age=31536000, immutable"}
    )


@router.post("/issues/{issue_id}/cover", response_model=Issue)
async def upload_cover(
    issue_id: int,
    request: Request,
    side: str = "front",
    session: Session = Depends(get_session),
):
    if side not in ("front", "back"):
        raise HTTPException(status_code=400, detail="Lato non valido")
    issue = session.get(Issue, issue_id)
    if not issue:
        raise HTTPException(status_code=404, detail="Albo non trovato")
    data = await request.body()
    if not data or len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413, detail="Immagine mancante o troppo grande (massimo 8 MB)"
        )
    series = session.get(Series, issue.series_id)
    field = "cover_url" if side == "front" else "back_cover_url"
    url = store_cover(
        data, series.title, issue.number, issue.id, getattr(issue, field), side
    )
    if not url:
        raise HTTPException(
            status_code=400, detail="Formato non supportato (usa JPEG, PNG o WebP)"
        )
    setattr(issue, field, url)
    session.add(issue)
    session.commit()
    session.refresh(issue)
    return issue


@router.delete("/issues/{issue_id}/cover", response_model=Issue)
def delete_issue_cover(
    issue_id: int, side: str = "front", session: Session = Depends(get_session)
):
    if side not in ("front", "back"):
        raise HTTPException(status_code=400, detail="Lato non valido")
    issue = session.get(Issue, issue_id)
    if not issue:
        raise HTTPException(status_code=404, detail="Albo non trovato")
    field = "cover_url" if side == "front" else "back_cover_url"
    remove_cover_file(getattr(issue, field))
    setattr(issue, field, None)
    session.add(issue)
    session.commit()
    session.refresh(issue)
    return issue


@router.post("/issues/{issue_id}/cover-url", response_model=Issue)
def set_cover_from_url(
    issue_id: int, data: CoverUrlIn, session: Session = Depends(get_session)
):
    issue = session.get(Issue, issue_id)
    if not issue:
        raise HTTPException(status_code=404, detail="Albo non trovato")
    image = fetch_image(data.url)
    series = session.get(Series, issue.series_id)
    field = "cover_url" if data.side == "front" else "back_cover_url"
    url = (
        store_cover(
            image, series.title, issue.number, issue.id, getattr(issue, field), data.side
        )
        if image
        else None
    )
    if not url:
        raise HTTPException(
            status_code=400,
            detail="Impossibile scaricare l'immagine (sito non ammesso o file non valido)",
        )
    setattr(issue, field, url)
    session.add(issue)
    session.commit()
    session.refresh(issue)
    return issue
