from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import SQLModel

import translation as tr
from auth import get_current_user
from db import user_dir

router = APIRouter(prefix="/api/translate", dependencies=[Depends(get_current_user)])


class TranslateIn(SQLModel):
    text: str
    source: str = "auto"
    target: str


class SettingsIn(SQLModel):
    # un campo non inviato (None) resta com'è; una chiave inviata vuota viene cancellata
    provider: Optional[str] = None
    deepl_key: Optional[str] = None
    libretranslate_url: Optional[str] = None
    libretranslate_key: Optional[str] = None
    mymemory_email: Optional[str] = None


def _fail(exc: tr.TranslationError):
    raise HTTPException(status_code=exc.status, detail=str(exc)) from exc


def _dump(model) -> dict:
    return model.model_dump() if hasattr(model, "model_dump") else model.dict()


@router.get("/languages")
def languages():
    return {"languages": [{"code": code, "name": name} for code, name in tr.LANGUAGES]}


@router.get("/settings")
def get_settings():
    return tr.public_view(tr.load_config(user_dir()))


@router.put("/settings")
def save_settings(data: SettingsIn):
    try:
        cfg = tr.apply_update(tr.load_config(user_dir()), _dump(data))
    except tr.TranslationError as exc:
        _fail(exc)
    tr.save_config(user_dir(), cfg)
    return tr.public_view(cfg)


@router.post("")
def translate(data: TranslateIn):
    try:
        return tr.translate_text(tr.load_config(user_dir()), data.text, data.source, data.target)
    except tr.TranslationError as exc:
        _fail(exc)


@router.post("/test")
def test_connection():
    """Prova il servizio con una frase breve, usando le impostazioni salvate."""
    try:
        result = tr.translate_text(tr.load_config(user_dir()), "Ciao, come stai?", "it", "en")
    except tr.TranslationError as exc:
        _fail(exc)
    return {"ok": True, "text": result["text"], "provider": result["provider"]}