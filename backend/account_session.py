"""Sessione di accesso: cookie, durata (resta collegato oppure no) e profilo dell'utente."""
import os
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import Response
from sqlmodel import Session

from account_rules import SHORT_SESSION_HOURS
from auth import COOKIE_NAME, SESSION_DAYS, create_session, hash_token
from models import AuthSession, UserProfile

COOKIE_SECURE = os.getenv("COOKIE_SECURE") == "1"
NO_AUTOLOGIN_COOKIE = "no_autologin"


def get_profile(session: Session, user_id: int) -> UserProfile:
    profile = session.get(UserProfile, user_id)
    if profile is None:
        profile = UserProfile(user_id=user_id)
        session.add(profile)
        session.commit()
        session.refresh(profile)
    return profile


def set_session_cookie(response: Response, token: str, persistent: bool = True) -> None:
    """Cookie di accesso: duraturo se si resta collegati, altrimenti scade alla chiusura del browser."""
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=SESSION_DAYS * 86400 if persistent else None,
        httponly=True,
        samesite="lax",
        secure=COOKIE_SECURE,
        path="/",
    )
    response.delete_cookie(NO_AUTOLOGIN_COOKIE, path="/")


def start_session(response: Response, session: Session, user) -> None:
    profile = get_profile(session, user.id)
    token = create_session(session, user)
    if not profile.stay_logged_in:
        auth: Optional[AuthSession] = session.get(AuthSession, hash_token(token))
        if auth is not None:
            shorter = datetime.now(timezone.utc) + timedelta(hours=SHORT_SESSION_HOURS)
            auth.expires_at = shorter if auth.expires_at.tzinfo else shorter.replace(tzinfo=None)
            session.add(auth)
            session.commit()
    set_session_cookie(response, token, persistent=profile.stay_logged_in)


def mark_logged_out(response: Response) -> None:
    """Dopo una disconnessione esplicita non si rientra da soli, anche se la password non è richiesta."""
    response.set_cookie(NO_AUTOLOGIN_COOKIE, "1", httponly=True, samesite="lax", secure=COOKIE_SECURE, path="/")