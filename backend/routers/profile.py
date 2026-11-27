from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from sqlmodel import Session, SQLModel, select

import account_rules as rules
from account_session import get_profile
from auth import COOKIE_NAME, get_current_user, hash_token, password_hasher
from db import DATA_DIR, get_auth_session, libraries_dir, library_dir, library_names, user_dir
from models import AuthSession, User

router = APIRouter(prefix="/api/account", dependencies=[Depends(get_current_user)])

AVATARS_DIR = DATA_DIR / "avatars"
limiter = rules.AttemptLimiter()  # tentativi sbagliati della password attuale


class ProfileIn(SQLModel):
    username: str
    email: Optional[str] = None
    display_name: Optional[str] = None
    require_password: bool = True
    stay_logged_in: bool = True


class PasswordIn(SQLModel):
    current_password: str
    new_password: str


def _fail(exc: rules.AccountError):
    raise HTTPException(status_code=exc.status, detail=str(exc)) from exc


def _avatar_path(profile) -> Optional[Path]:
    path = AVATARS_DIR / profile.avatar if profile.avatar else None
    return path if path and path.is_file() else None


def _describe(user: User, profile) -> dict:
    avatar = _avatar_path(profile)
    return {
        "username": user.username,
        "email": profile.email,
        "display_name": profile.display_name,
        "role": profile.role,
        "avatar_url": f"/api/account/avatar?v={int(avatar.stat().st_mtime)}" if avatar else None,
        "require_password": profile.require_password,
        "stay_logged_in": profile.stay_logged_in,
    }


@router.get("")
def get_account(user: User = Depends(get_current_user), session: Session = Depends(get_auth_session)):
    return _describe(user, get_profile(session, user.id))


@router.put("")
def save_account(
    data: ProfileIn,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_auth_session),
):
    try:
        username = rules.clean_username(data.username)
        email = rules.clean_email(data.email)
        display_name = rules.clean_display_name(data.display_name)
    except rules.AccountError as exc:
        _fail(exc)

    others = session.exec(select(User).where(User.id != user.id)).all()
    if any(o.username.casefold() == username.casefold() for o in others):
        raise HTTPException(status_code=409, detail="Esiste già un utente con questo nome")

    profile = get_profile(session, user.id)
    user.username = username
    profile.email = email
    profile.display_name = display_name
    profile.require_password = data.require_password
    profile.stay_logged_in = data.stay_logged_in
    session.add(user)
    session.add(profile)
    session.commit()
    session.refresh(user)
    session.refresh(profile)
    return _describe(user, profile)


@router.post("/password")
def change_password(
    data: PasswordIn,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_auth_session),
    token: Optional[str] = Cookie(default=None, alias=COOKIE_NAME),
):
    try:
        limiter.check(user.id)
    except rules.AccountError as exc:
        _fail(exc)
    # 400 e non 401: un 401 farebbe credere all'app di essere stata disconnessa
    if not password_hasher.verify(data.current_password, user.password_hash):
        limiter.fail(user.id)
        raise HTTPException(status_code=400, detail="La password attuale non è corretta")
    try:
        rules.check_new_password(data.current_password, data.new_password)
    except rules.AccountError as exc:
        _fail(exc)

    user.password_hash = password_hasher.hash(data.new_password)
    session.add(user)
    # gli altri dispositivi devono accedere di nuovo con la nuova password
    keep = hash_token(token) if token else None
    for other in session.exec(select(AuthSession).where(AuthSession.user_id == user.id)).all():
        if other.token_hash != keep:
            session.delete(other)
    session.commit()
    limiter.reset(user.id)
    return {"ok": True}


# ---------- Immagine del profilo ----------

@router.post("/avatar")
async def upload_avatar(
    request: Request,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_auth_session),
):
    data = await request.body()
    if len(data) > rules.AVATAR_MAX_BYTES:
        raise HTTPException(status_code=413, detail="L'immagine è troppo grande (massimo 2 MB)")
    extension = rules.image_extension(data)
    if not extension:
        raise HTTPException(status_code=400, detail="Immagine non valida: servono JPEG, PNG, WebP o GIF")

    profile = get_profile(session, user.id)
    AVATARS_DIR.mkdir(parents=True, exist_ok=True)
    for old in AVATARS_DIR.glob(f"{user.id}.*"):
        old.unlink(missing_ok=True)
    name = f"{user.id}{extension}"
    (AVATARS_DIR / name).write_bytes(data)
    profile.avatar = name
    session.add(profile)
    session.commit()
    session.refresh(profile)
    return _describe(user, profile)


@router.delete("/avatar")
def delete_avatar(user: User = Depends(get_current_user), session: Session = Depends(get_auth_session)):
    profile = get_profile(session, user.id)
    for old in AVATARS_DIR.glob(f"{user.id}.*"):
        old.unlink(missing_ok=True)
    profile.avatar = None
    session.add(profile)
    session.commit()
    session.refresh(profile)
    return _describe(user, profile)


@router.get("/avatar")
def get_avatar(user: User = Depends(get_current_user), session: Session = Depends(get_auth_session)):
    path = _avatar_path(get_profile(session, user.id))
    if not path:
        raise HTTPException(status_code=404, detail="Nessuna immagine del profilo")
    return FileResponse(path, headers={"Cache-Control": "no-cache"})


# ---------- Spazio occupato ----------

@router.get("/storage")
def storage():
    folder = library_dir()
    sizes = {
        "database": rules.database_size(folder / "comics.db"),
        "covers": rules.folder_size(folder / "covers"),
        "story_images": rules.folder_size(folder / "story_images"),
        "backups": rules.folder_size(user_dir() / "backups" / folder.name),
    }
    return {
        "database": folder.name,
        "sizes": sizes,
        "total": sum(sizes.values()),
        "all_libraries": sum(rules.folder_size(libraries_dir() / name) for name in library_names()),
        "data_dir": str(user_dir()),
    }