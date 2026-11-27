from auth import get_current_user
from db import get_session
from fastapi import APIRouter, Depends, HTTPException
from models import Character, Creator, CreditsIn, Issue
from sqlmodel import select, Session


router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])


@router.get("/issues/{issue_id}/credits")
def get_credits(issue_id: int, session: Session = Depends(get_session)):
    if not session.get(Issue, issue_id):
        raise HTTPException(status_code=404, detail="Albo non trovato")
    creators = session.exec(
        select(Creator).where(Creator.issue_id == issue_id).order_by(Creator.id)
    ).all()
    characters = session.exec(
        select(Character).where(Character.issue_id == issue_id).order_by(Character.id)
    ).all()
    return {"creators": creators, "characters": characters}


@router.put("/issues/{issue_id}/credits")
def set_credits(
    issue_id: int, data: CreditsIn, session: Session = Depends(get_session)
):
    if not session.get(Issue, issue_id):
        raise HTTPException(status_code=404, detail="Albo non trovato")
    if len(data.creators) > 200 or len(data.characters) > 200:
        raise HTTPException(status_code=400, detail="Troppe voci")

    for model in (Creator, Character):
        for row in session.exec(select(model).where(model.issue_id == issue_id)).all():
            session.delete(row)
    session.flush()

    for c in data.creators:
        name = c.name.strip()
        if name:
            session.add(
                Creator(
                    issue_id=issue_id,
                    role=c.role.strip() or "Creatore",
                    name=name,
                    sort_name=(c.sort_name or "").strip() or None,
                )
            )
    for c in data.characters:
        name = c.name.strip()
        if name:
            session.add(
                Character(
                    issue_id=issue_id,
                    name=name,
                    sort_name=(c.sort_name or "").strip() or None,
                    real_name=(c.real_name or "").strip() or None,
                )
            )
    session.commit()
    return get_credits(issue_id, session)


@router.get("/credit-suggestions")
def credit_suggestions(session: Session = Depends(get_session)):
    creators = session.exec(select(Creator.name, Creator.sort_name).distinct()).all()
    characters = session.exec(
        select(Character.name, Character.sort_name, Character.real_name).distinct()
    ).all()
    return {
        "creators": [{"name": n, "sort_name": s} for n, s in creators],
        "characters": [
            {"name": n, "sort_name": s, "real_name": r} for n, s, r in characters
        ],
    }
