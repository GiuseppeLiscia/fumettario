from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, select

from auth import get_current_user
from covers import LOCAL_PREFIX, store_cover, url_to_path
from db import get_session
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
from story_gallery import copy_gallery
from story_images import save_story_image, story_image_file

router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])


def copy_cover(url, series_title, number, issue_id, side):
    """Duplica il file di una copertina locale per il nuovo albo."""
    path = url_to_path(url)
    if path and path.is_file():
        return store_cover(path.read_bytes(), series_title, number, issue_id, None, side)
    if url and not url.startswith(LOCAL_PREFIX):
        return url
    return None


@router.post("/copies/{copy_id}/duplicate")
def duplicate_copy(copy_id: int, session: Session = Depends(get_session)):
    source = session.get(Copy, copy_id)
    if not source:
        raise HTTPException(status_code=404, detail="Copia non trovata")
    issue = session.get(Issue, source.issue_id)
    series = session.get(Series, issue.series_id)

    # Nuovo albo (variante): stessi dati, senza codice a barre e copertine
    new_issue = Issue(**issue.model_dump(exclude={"id", "cover_url", "back_cover_url"}))
    session.add(new_issue)
    session.flush()

    new_issue.cover_url = copy_cover(
        issue.cover_url, series.title, new_issue.number, new_issue.id, "front"
    )
    new_issue.back_cover_url = copy_cover(
        issue.back_cover_url, series.title, new_issue.number, new_issue.id, "back"
    )

    for model in (Creator, Character):
        for row in session.exec(select(model).where(model.issue_id == issue.id)).all():
            session.add(
                model(**row.model_dump(exclude={"id", "issue_id"}), issue_id=new_issue.id)
            )

    now = datetime.now().replace(microsecond=0).isoformat()
    stories = session.exec(
        select(Story).where(Story.issue_id == issue.id).order_by(Story.position, Story.id)
    ).all()
    for story in stories:
        new_story = Story(
            **story.model_dump(exclude={"id", "issue_id", "image_url"}),
            issue_id=new_issue.id,
        )
        new_story.updated_at = now
        session.add(new_story)
        session.flush()
        for model in (StoryCreator, StoryCharacter):
            for row in session.exec(select(model).where(model.story_id == story.id)).all():
                session.add(
                    model(**row.model_dump(exclude={"id", "story_id"}), story_id=new_story.id)
                )
        image = story_image_file(story.image_url)
        if image:
            new_story.image_url = save_story_image(new_story.id, image.read_bytes(), None)
        copy_gallery(session, story.id, new_story.id)

    new_copy = Copy(**source.model_dump(exclude={"id", "issue_id"}), issue_id=new_issue.id)
    session.add(new_copy)
    session.commit()
    session.refresh(new_copy)
    session.refresh(new_issue)
    return {"copy": new_copy, "issue": new_issue, "series": series}