from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from sqlalchemy import text
from sqlmodel import Session, select

from auth import get_current_user
from covers import MAX_UPLOAD_BYTES
from db import get_session
from models import Issue, StoriesIn, Story, StoryCharacter, StoryCreator
from story_images import save_extra_image, remove_story_image, save_story_image, story_image_path

router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])


def delete_story_rows(session: Session, story: Story) -> None:
    for model in (StoryCreator, StoryCharacter):
        for row in session.exec(select(model).where(model.story_id == story.id)).all():
            session.delete(row)
    remove_story_image(story.image_url)
    session.delete(story)


def load_stories(issue_id: int, session: Session) -> list[dict]:
    stories = session.exec(
        select(Story).where(Story.issue_id == issue_id).order_by(Story.position, Story.id)
    ).all()
    ids = [s.id for s in stories]
    creators: dict[int, list] = {}
    characters: dict[int, list] = {}
    if ids:
        for c in session.exec(
            select(StoryCreator).where(StoryCreator.story_id.in_(ids)).order_by(StoryCreator.id)
        ).all():
            creators.setdefault(c.story_id, []).append(c.model_dump())
        for c in session.exec(
            select(StoryCharacter).where(StoryCharacter.story_id.in_(ids)).order_by(StoryCharacter.id)
        ).all():
            characters.setdefault(c.story_id, []).append(c.model_dump())
    return [
        {**s.model_dump(), "creators": creators.get(s.id, []), "characters": characters.get(s.id, [])}
        for s in stories
    ]


@router.get("/issues/{issue_id}/stories")
def get_stories(issue_id: int, session: Session = Depends(get_session)):
    if not session.get(Issue, issue_id):
        raise HTTPException(status_code=404, detail="Albo non trovato")
    return load_stories(issue_id, session)


def _same_people(session, story_id: int, item) -> bool:
    creators = session.exec(select(StoryCreator).where(StoryCreator.story_id == story_id).order_by(StoryCreator.id)).all()
    characters = session.exec(select(StoryCharacter).where(StoryCharacter.story_id == story_id).order_by(StoryCharacter.id)).all()
    return [(c.role, c.name, c.sort_name) for c in creators] == [
        (c.role.strip() or "Creatore", c.name.strip(), (c.sort_name or "").strip() or None) for c in item.creators if c.name.strip()
    ] and [(c.name, c.sort_name, c.real_name) for c in characters] == [
        (c.name.strip(), (c.sort_name or "").strip() or None, (c.real_name or "").strip() or None) for c in item.characters if c.name.strip()
    ]


@router.put("/issues/{issue_id}/stories")
def set_stories(
    issue_id: int, data: StoriesIn, session: Session = Depends(get_session)
):
    if not session.get(Issue, issue_id):
        raise HTTPException(status_code=404, detail="Albo non trovato")
    if len(data.stories) > 300:
        raise HTTPException(status_code=400, detail="Troppe storie")

    existing = {
        s.id: s for s in session.exec(select(Story).where(Story.issue_id == issue_id)).all()
    }
    keep = {item.id for item in data.stories if item.id in existing}
    for story_id, story in existing.items():
        if story_id not in keep:
            delete_story_rows(session, story)
    session.flush()

    now = datetime.now().replace(microsecond=0).isoformat()
    for position, item in enumerate(data.stories):
        story = existing.get(item.id) if item.id in existing else Story(issue_id=issue_id)
        values = {
            "position": position,
            "title": (item.title or "").strip() or None,
            "issue_number": (item.issue_number or "").strip() or None,
            "start_page": item.start_page,
            "pages": item.pages,
            "color": item.color or None,
            "rating": item.rating or None,
            "plot": item.plot or None,
            "notes": item.notes or None,
        }
        # si riscrive solo ciò che è cambiato
        same = story.id is not None and _same_people(session, story.id, item)
        if not same or any(getattr(story, k) != v for k, v in values.items()):
            for k, v in values.items():
                setattr(story, k, v)
            story.updated_at = now
            session.add(story)
            session.flush()
        if same:
            continue

        for model in (StoryCreator, StoryCharacter):
            for row in session.exec(select(model).where(model.story_id == story.id)).all():
                session.delete(row)
        session.flush()

        for c in item.creators:
            name = c.name.strip()
            if name:
                session.add(
                    StoryCreator(
                        story_id=story.id,
                        role=c.role.strip() or "Creatore",
                        name=name,
                        sort_name=(c.sort_name or "").strip() or None,
                    )
                )
        for c in item.characters:
            name = c.name.strip()
            if name:
                session.add(
                    StoryCharacter(
                        story_id=story.id,
                        name=name,
                        sort_name=(c.sort_name or "").strip() or None,
                        real_name=(c.real_name or "").strip() or None,
                    )
                )
    session.commit()
    return load_stories(issue_id, session)


@router.post("/stories/{story_id}/image")
async def upload_story_image(
    story_id: int, request: Request, session: Session = Depends(get_session)
):
    story = session.get(Story, story_id)
    if not story:
        raise HTTPException(status_code=404, detail="Storia non trovata")
    data = await request.body()
    if not data or len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413, detail="Immagine mancante o troppo grande (massimo 8 MB)"
        )
    url = save_story_image(story.id, data, story.image_url)
    if not url:
        raise HTTPException(
            status_code=400, detail="Formato non supportato (usa JPEG, PNG o WebP)"
        )
    story.image_url = url
    session.add(story)
    session.commit()
    return {"image_url": url}


@router.delete("/stories/{story_id}/image")
def delete_story_image(story_id: int, session: Session = Depends(get_session)):
    story = session.get(Story, story_id)
    if not story:
        raise HTTPException(status_code=404, detail="Storia non trovata")
    remove_story_image(story.image_url)
    story.image_url = None
    session.add(story)
    session.commit()
    return {"ok": True}


@router.get("/stories/{story_id}/images")
def list_extra_images(story_id: int, session: Session = Depends(get_session)):
    rows = session.execute(text("SELECT id, image_url FROM story_extra_images WHERE story_id = :s ORDER BY id"), {"s": story_id})
    return [{"id": r[0], "image_url": r[1]} for r in rows]


@router.post("/stories/{story_id}/images")
async def add_extra_image(story_id: int, request: Request, session: Session = Depends(get_session)):
    if not session.get(Story, story_id):
        raise HTTPException(status_code=404, detail="Storia non trovata")
    data = await request.body()
    if not data or len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Immagine mancante o troppo grande (massimo 8 MB)")
    url = save_extra_image(story_id, data)
    if not url:
        raise HTTPException(status_code=400, detail="Formato non supportato (usa JPEG, PNG o WebP)")
    result = session.execute(text("INSERT INTO story_extra_images (story_id, image_url) VALUES (:s, :u)"), {"s": story_id, "u": url})
    session.commit()
    return {"id": result.lastrowid, "image_url": url}


@router.delete("/stories/{story_id}/images/{image_id}")
def delete_extra_image(story_id: int, image_id: int, session: Session = Depends(get_session)):
    values = {"i": image_id, "s": story_id}
    row = session.execute(text("SELECT image_url FROM story_extra_images WHERE id = :i AND story_id = :s"), values).first()
    if not row:
        raise HTTPException(status_code=404, detail="Immagine non trovata")
    remove_story_image(row[0])
    session.execute(text("DELETE FROM story_extra_images WHERE id = :i AND story_id = :s"), values)
    session.commit()
    return {"ok": True}


@router.get("/story-images/{name}")
def get_story_image(name: str):
    path = story_image_path(name)
    if path is None or not path.is_file():
        raise HTTPException(status_code=404, detail="Immagine non trovata")
    return FileResponse(
        path, headers={"Cache-Control": "private, max-age=31536000, immutable"}
    )