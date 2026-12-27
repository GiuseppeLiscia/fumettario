from auth import get_current_user
from covers import download_cover, organize_cover
from db import get_session
from fastapi import APIRouter, Depends, HTTPException
from gcd_index import gcd_details, gcd_lookup
from lookup import clean_code, lookup_barcode, split_periodical, suggest_number
from models import Issue, IssueCreate, IssueUpdate, Series
from sqlmodel import select, Session
from typing import Optional
from routers.helpers import number_key


router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])


@router.post("/issues", response_model=Issue)
def create_issue(data: IssueCreate, session: Session = Depends(get_session)):
    series = session.get(Series, data.series_id)
    if not series:
        raise HTTPException(status_code=404, detail="Serie non trovata")
    issue = Issue.model_validate(data)
    session.add(issue)
    session.commit()
    session.refresh(issue)
    if issue.cover_url:
        local = download_cover(issue.cover_url, series.title, issue.number, issue.id)
        if local:
            issue.cover_url = local
            session.add(issue)
            session.commit()
            session.refresh(issue)
    return issue


@router.patch("/issues/{issue_id}", response_model=Issue)
def update_issue(
    issue_id: int, data: IssueUpdate, session: Session = Depends(get_session)
):
    issue = session.get(Issue, issue_id)
    if not issue:
        raise HTTPException(status_code=404, detail="Albo non trovato")
    issue.sqlmodel_update(data.model_dump(exclude_unset=True))
    series = session.get(Series, issue.series_id)
    if series:
        if issue.cover_url:
            issue.cover_url = organize_cover(
                issue.cover_url, series.title, issue.number, issue.id, "front"
            )
        if issue.back_cover_url:
            issue.back_cover_url = organize_cover(
                issue.back_cover_url, series.title, issue.number, issue.id, "back"
            )
    session.add(issue)
    session.commit()
    session.refresh(issue)
    return issue


@router.get("/issues", response_model=list[Issue])
def search_issues(
    barcode: Optional[str] = None, session: Session = Depends(get_session)
):
    query = select(Issue)
    if barcode:
        query = query.where(Issue.barcode == barcode)
    return session.exec(query).all()


@router.get("/series/{series_id}/issues", response_model=list[Issue])
def list_issues(series_id: int, session: Session = Depends(get_session)):
    query = select(Issue).where(Issue.series_id == series_id)
    issues = session.exec(query).all()
    return sorted(issues, key=lambda i: (number_key(i.number), i.id))


def lookup_sources(raw: str, session: Session) -> dict:
    code = clean_code(raw)
    periodical = split_periodical(code)

    # Libri con ISBN: Google Books / Open Library (hanno anche le copertine)
    if not periodical:
        book = lookup_barcode(code)
        if book:
            return {"found": True, "data": book}

    # Nome della testata già usato nel tuo catalogo, a parità di codice base
    own_title = None
    if periodical:
        known = session.exec(
            select(Issue)
            .where(Issue.barcode.startswith(periodical[0]))
            .order_by(Issue.id.desc())
        ).first()
        if known:
            own = session.get(Series, known.series_id)
            own_title = own.title if own else None

    gcd = gcd_lookup(code)
    if gcd and gcd["exact"]:
        return {
            "found": True,
            "data": {
                "series_title": own_title or gcd["series_title"],
                "number": gcd["number"],
                "title": gcd["title"],
                "authors": None,
                "cover_url": None,
                "source": "Grand Comics Database",
                "details": gcd_details(gcd["issue_id"]),
                "url": f"https://www.comics.org/issue/{gcd['issue_id']}/",
            },
        }

    if periodical or gcd:
        series_title = own_title or (gcd["series_title"] if gcd else None)
        number, verified = None, False
        if gcd and gcd.get("suggested_number"):
            number, verified = gcd["suggested_number"], True
        elif periodical:
            number = suggest_number(periodical[1])
        return {
            "found": False,
            "periodical": {
                "series_title": series_title,
                "suggested_number": number,
                "verified": verified,
            },
        }

    return {"found": False, "data": None}


@router.get("/lookup")
def lookup(barcode: str, session: Session = Depends(get_session)):
    return lookup_sources(barcode, session)


@router.post("/issues/{issue_id}/refresh", response_model=Issue)
def refresh_issue(issue_id: int, session: Session = Depends(get_session)):
    issue = session.get(Issue, issue_id)
    if not issue:
        raise HTTPException(status_code=404, detail="Albo non trovato")
    if not issue.barcode:
        raise HTTPException(status_code=400, detail="Questo albo non ha un codice a barre")

    result = lookup_sources(issue.barcode, session)
    data = result.get("data") if result.get("found") else None
    if not data:
        raise HTTPException(status_code=404, detail="Nessun dato trovato per questo codice")

    series = session.get(Series, issue.series_id)
    if not issue.title and data.get("title"):
        issue.title = data["title"]
    if not issue.authors and data.get("authors"):
        issue.authors = data["authors"]
    if not issue.cover_url and data.get("cover_url"):
        local = download_cover(data["cover_url"], series.title, issue.number, issue.id)
        issue.cover_url = local or data["cover_url"]

    session.add(issue)
    session.commit()
    session.refresh(issue)
    return issue
