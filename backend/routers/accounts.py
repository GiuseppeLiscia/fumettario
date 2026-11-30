import os
from auth import (
    COOKIE_NAME,
    hash_token,
    password_hasher,
    user_from_token,
)
from db import adopt_legacy_data, get_auth_session
from fastapi import APIRouter, Cookie, Depends, HTTPException, Response, Request
from models import AuthSession, Credentials, User
from sqlmodel import select, Session
from typing import Optional
from account_rules import is_local_request, should_autologin
from account_session import NO_AUTOLOGIN_COOKIE, get_profile, mark_logged_out, start_session
from login_guard import check_attempts, client_address, record_failure, record_success

router = APIRouter(prefix="/api/auth")

# password finta, per fare gli stessi calcoli anche quando il nome utente non esiste
DUMMY_HASH = password_hasher.hash("password-fittizia-per-i-tempi")

# Metti COOKIE_SECURE=1 quando pubblicherai l'app su HTTPS
COOKIE_SECURE = os.getenv("COOKIE_SECURE") == "1"





@router.get("/status")
def auth_status(
    request: Request,
    response: Response,
    token: Optional[str] = Cookie(default=None, alias=COOKIE_NAME),
    no_autologin: Optional[str] = Cookie(default=None, alias=NO_AUTOLOGIN_COOKIE),
    session: Session = Depends(get_auth_session),
):
    users = session.exec(select(User)).all()
    user = user_from_token(session, token)
    if len(users) == 1 and user is None:
        host = request.client.host if request.client else None
        if should_autologin(
            user_count=len(users),
            authenticated=False,
            require_password=get_profile(session, users[0].id).require_password,
            local=is_local_request(host, request.headers),
            blocked=bool(no_autologin),
        ):
            user = users[0]
            start_session(response, session, user)
    return {"setup_needed": not users, "username": user.username if user else None}


@router.post("/setup")
def setup(
    data: Credentials, response: Response, session: Session = Depends(get_auth_session)
):
    if session.exec(select(User)).first():
        raise HTTPException(status_code=403, detail="Account già configurato")
    username = data.username.strip()
    if not username or len(data.password) < 8:
        raise HTTPException(
            status_code=400,
            detail="Servono un nome utente e una password di almeno 8 caratteri",
        )
    user = User(username=username, password_hash=password_hasher.hash(data.password))
    session.add(user)
    session.commit()
    session.refresh(user)
    adopt_legacy_data(user.id)
    start_session(response, session, user)
    return {"username": user.username}


@router.post("/login")
def login(
    data: Credentials,
    request: Request,
    response: Response,
    session: Session = Depends(get_auth_session),
):
    address = client_address(request.client.host if request.client else None, request.headers)
    check_attempts(address, data.username)
    user = session.exec(select(User).where(User.username == data.username.strip())).first()
    # si controlla sempre una password, anche se l'utente non esiste: i tempi di risposta
    # non rivelano quali nomi utente esistono
    valid = password_hasher.verify(data.password, user.password_hash if user else DUMMY_HASH)
    if not user or not valid:
        record_failure(address, data.username)
        raise HTTPException(status_code=401, detail="Credenziali non valide")
    record_success(address, data.username)
    start_session(response, session, user)
    return {"username": user.username}


@router.post("/logout")
def logout(
    response: Response,
    token: Optional[str] = Cookie(default=None, alias=COOKIE_NAME),
    session: Session = Depends(get_auth_session),
):
    if token:
        auth = session.get(AuthSession, hash_token(token))
        if auth:
            session.delete(auth)
            session.commit()
    response.delete_cookie(COOKIE_NAME, path="/")
    mark_logged_out(response)
    return {"ok": True}
