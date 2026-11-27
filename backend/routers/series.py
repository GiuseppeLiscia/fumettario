from auth import get_current_user
from covers import organize_cover
from db import get_session
from fastapi import APIRouter, Depends, HTTPException
from models import Character, Copy, Creator, Issue, Series, SeriesCreate, SeriesUpdate, Story
from sqlmodel import func, select, Session
from routers.stories import delete_story_rows

router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])


@router.post("/series", response_model=Series)
def create_series(data: SeriesCreate, session: Session = Depends(get_session)):
    series = Series.model_validate(data)
    session.add(series)
    session.commit()
    session.refresh(series)
    return series


@router.get("/series", response_model=list[Series])
def list_series(session: Session = Depends(get_session)):
    return session.exec(select(Series).order_by(Series.title)).all()


@router.get("/series-overview")
def series_overview(session: Session = Depends(get_session)):
    issue_counts = dict(
        session.exec(
            select(Issue.series_id, func.count(Issue.id)).group_by(Issue.series_id)
        ).all()
    )
    copy_counts = dict(
        session.exec(
            select(Issue.series_id, func.count(Copy.id))
            .join(Copy, Copy.issue_id == Issue.id)
            .group_by(Issue.series_id)
        ).all()
    )
    series = session.exec(select(Series).order_by(Series.title)).all()
    return [
        {
            "series": s,
            "issues": issue_counts.get(s.id, 0),
            "copies": copy_counts.get(s.id, 0),
        }
        for s in series
    ]


@router.patch("/series/{series_id}", response_model=Series)
def update_series(
    series_id: int, data: SeriesUpdate, session: Session = Depends(get_session)
):
    series = session.get(Series, series_id)
    if not series:
        raise HTTPException(status_code=404, detail="Serie non trovata")
    values = data.model_dump(exclude_unset=True)
    if values.get("title") is not None:
        values["title"] = values["title"].strip()
        clash = session.exec(
            select(Series).where(
                func.lower(Series.title) == values["title"].lower(),
                Series.id != series_id,
            )
        ).first()
        if clash:
            raise HTTPException(
                status_code=409, detail="Esiste già una serie con questo nome"
            )
    series.sqlmodel_update(values)
    session.add(series)
    if "title" in values:
        issues = session.exec(select(Issue).where(Issue.series_id == series_id)).all()
        for issue in issues:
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
    session.refresh(series)
    return series


@router.delete("/series/{series_id}")
def delete_series(series_id: int, session: Session = Depends(get_session)):
    series = session.get(Series, series_id)
    if not series:
        raise HTTPException(status_code=404, detail="Serie non trovata")
    issues = session.exec(select(Issue).where(Issue.series_id == series_id)).all()
    issue_ids = [i.id for i in issues]
    if issue_ids:
        for model in (Copy, Creator, Character):
            rows = session.exec(select(model).where(model.issue_id.in_(issue_ids))).all()
            for row in rows:
                session.delete(row)
        for story in session.exec(select(Story).where(Story.issue_id.in_(issue_ids))).all():
            delete_story_rows(session, story)
        session.flush()
        for issue in issues:
            session.delete(issue)
        session.flush()
    session.delete(series)
    session.commit()
    return {"ok": True}
