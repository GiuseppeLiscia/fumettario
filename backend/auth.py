import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import Cookie, Depends, HTTPException
from pwdlib import PasswordHash
from sqlmodel import Session
from starlette.concurrency import run_in_threadpool

from db import ensure_user, get_auth_session, set_current_user
from models import AuthSession, User

COOKIE_NAME = "session"
SESSION_DAYS = 30

password_hasher = PasswordHash.recommended()


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_session(session: Session, user: User) -> str:
    token = secrets.token_urlsafe(32)
    session.add(
        AuthSession(
            token_hash=hash_token(token),
            user_id=user.id,
            expires_at=utcnow() + timedelta(days=SESSION_DAYS),
        )
    )
    session.commit()
    return token


def user_from_token(session: Session, token: Optional[str]) -> Optional[User]:
    if not token:
        return None
    auth = session.get(AuthSession, hash_token(token))
    if not auth or auth.expires_at < utcnow():
        return None
    return session.get(User, auth.user_id)


# È «async» di proposito: così l'utente resta associato a tutta la richiesta
# (db.get_session, covers.py e gli altri leggono da lì il database dell'account).
async def get_current_user(
    token: Optional[str] = Cookie(default=None, alias=COOKIE_NAME),
    session: Session = Depends(get_auth_session),
) -> User:
    user = user_from_token(session, token)
    if not user:
        raise HTTPException(status_code=401, detail="Non autenticato")
    set_current_user(user.id)
    await run_in_threadpool(ensure_user, user.id)  # cartella e primo database, se mancano
    return user