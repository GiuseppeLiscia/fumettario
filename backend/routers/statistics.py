from fastapi import APIRouter, Depends
from sqlmodel import Session, select

from auth import get_current_user
from db import get_session
from models import Character, Copy, Creator, Issue, Series, Story, StoryCharacter, StoryCreator
from stats_rules import build_statistics

router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])


@router.get("/statistics")
def statistics(session: Session = Depends(get_session)):
    rows = [
        {
            "issue_id": issue.id,
            "status": copy.status,
            "series": series.title,
            "publisher": issue.publisher,
            "year": issue.pub_year,
            "purchase_price": copy.purchase_price,
            "purchase_currency": copy.purchase_currency,
        }
        for copy, issue, series in session.exec(
            select(Copy, Issue, Series)
            .join(Issue, Copy.issue_id == Issue.id)
            .join(Series, Issue.series_id == Series.id)
        ).all()
    ]

    story_issue = {sid: iid for sid, iid in session.exec(select(Story.id, Story.issue_id)).all()}

    credits: dict = {}
    for c in session.exec(select(Creator)).all():
        credits.setdefault(c.issue_id, set()).add(c.name)
    for c in session.exec(select(StoryCreator)).all():
        iid = story_issue.get(c.story_id)
        if iid is not None:
            credits.setdefault(iid, set()).add(c.name)

    characters: dict = {}
    for c in session.exec(select(Character)).all():
        characters.setdefault(c.issue_id, set()).add(c.name)
    for c in session.exec(select(StoryCharacter)).all():
        iid = story_issue.get(c.story_id)
        if iid is not None:
            characters.setdefault(iid, set()).add(c.name)

    return build_statistics(rows, credits, characters)