"""Indice dei codici a barre del Grand Comics Database: stato, controllo aggiornamenti e download."""
from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session

import gcd_download
from gcd_index import FULL_PATH
from account_session import get_profile
from auth import get_current_user
from db import get_auth_session
from models import User
from routers.users import require_owner

router = APIRouter(prefix="/api/gcd", dependencies=[Depends(get_current_user)])


@router.get("/status")
def gcd_status(user: User = Depends(get_current_user), session: Session = Depends(get_auth_session)):
    full = FULL_PATH.stat().st_size if FULL_PATH.exists() else 0
    return {**gcd_download.status(), "full_size": full, "can_manage": get_profile(session, user.id).role == "owner"}


# L'indice è comune a tutti gli account: lo gestisce solo il Proprietario
@router.post("/check", dependencies=[Depends(require_owner)])
def gcd_check():
    return {**gcd_download.check_update(), "can_manage": True}


@router.post("/download", dependencies=[Depends(require_owner)])
def gcd_start():
    if not gcd_download.start_download():
        raise HTTPException(status_code=409, detail="Un download è già in corso")
    return {**gcd_download.status(), "can_manage": True}