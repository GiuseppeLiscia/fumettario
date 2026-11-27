from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from sqlmodel import SQLModel

import locales_store as store
from auth import get_current_user
from db import RESOURCE_DIR, user_dir

# <progetto>/locales, accanto a backend/ e data/: basta aggiungere un file per avere una lingua in più
LOCALES_DIR = RESOURCE_DIR / "locales"
NO_CACHE = {"Cache-Control": "no-cache"}

# Elenco e contenuto delle lingue e lingua scelta sono pubblici (servono anche alla schermata d'accesso):
# contengono solo i testi dell'interfaccia. Cambiare lingua richiede di aver fatto l'accesso.
router = APIRouter(prefix="/api")


class LanguageIn(SQLModel):
    language: str


@router.get("/locales")
def list_locales():
    return JSONResponse(store.list_languages(LOCALES_DIR), headers=NO_CACHE)


@router.get("/locales/{code}")
def get_locale(code: str):
    data = store.load_language(LOCALES_DIR, code)
    if data is None:
        raise HTTPException(status_code=404, detail="Lingua non disponibile")
    return JSONResponse(data, headers=NO_CACHE)


@router.get("/language")
def get_language():
    language = store.load_config(user_dir())["language"]
    if not any(item["code"] == language for item in store.list_languages(LOCALES_DIR)):
        language = store.DEFAULT_LANGUAGE  # il file di quella lingua è stato tolto
    return {"language": language}


@router.put("/language", dependencies=[Depends(get_current_user)])
def set_language(data: LanguageIn):
    code = store.normalize_code(data.language)
    if not code or not any(item["code"] == code for item in store.list_languages(LOCALES_DIR)):
        raise HTTPException(status_code=400, detail="Lingua non disponibile")
    return store.save_config(user_dir(), code)