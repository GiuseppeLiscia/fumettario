"""Sincronizzazione con il cloud: collegamento a Google Drive o a una cartella sincronizzata, avvio e stato."""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import SQLModel

import cloud_google as cg
import sync_engine as se
import sync_service as svc
from auth import get_current_user
from db import DATA_DIR, active_name, library_dir, user_dir
from models import User

router = APIRouter(prefix="/api/sync", dependencies=[Depends(get_current_user)])


class ProviderIn(SQLModel):
    provider: str
    folder: Optional[str] = None


class ClientIn(SQLModel):
    client_id: str
    client_secret: Optional[str] = None


class RunIn(SQLModel):
    mode: str = "auto"  # auto | new | adopt
    library_id: Optional[str] = None


def _database():
    name = active_name()
    if not name:
        raise HTTPException(status_code=409, detail="Nessun database aperto")
    return name, library_dir(name) / "comics.db"


def _cloud_error(exc: Exception):
    # mai 401/403: il frontend li prenderebbe per una sessione scaduta
    status = 409 if isinstance(exc, (cg.CloudAuthError, se.SyncError)) else 502
    raise HTTPException(status_code=status, detail=str(exc)) from exc


def _status(user: User) -> dict:
    udir = user_dir()
    settings = svc.load_settings(udir)
    auth = svc.google_auth(udir)
    name, path = _database()
    login = svc.login_state(user.id)
    job = svc.job_for(user.id)
    return {
        "provider": settings["provider"],
        "folder": settings["folder"],
        "google": {
            "builtin": svc.builtin_client() is not None,
            "custom": bool(auth.data.get("custom_client")),
            "client_id": auth.data.get("client_id", "") if auth.data.get("custom_client") else "",
            "configured": auth.configured,
            "connected": auth.connected,
            "login": login["state"],
            "login_error": login["error"],
        },
        "library": {"name": name, **svc.library_state(path)},
        "job": job.public() if job else {"state": "idle", "message": "", "stats": None, "error": "",
                                         "library": "", "started": 0, "finished": 0},
    }


@router.get("/status")
def sync_status(user: User = Depends(get_current_user)):
    return _status(user)


@router.put("/provider")
def set_provider(data: ProviderIn, user: User = Depends(get_current_user)):
    if data.provider not in svc.PROVIDERS:
        raise HTTPException(status_code=400, detail="Servizio non valido")
    folder = ""
    if data.provider == "folder":
        try:
            folder = str(svc.validate_folder(data.folder or "", DATA_DIR))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    svc.save_settings(user_dir(), data.provider, folder)
    return _status(user)


@router.put("/google/client")
def set_google_client(data: ClientIn, user: User = Depends(get_current_user)):
    try:
        svc.set_custom_client(user_dir(), data.client_id, data.client_secret)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return _status(user)


@router.delete("/google/client")
def clear_google_client(user: User = Depends(get_current_user)):
    svc.clear_custom_client(user_dir())
    return _status(user)


@router.post("/google/connect")
def google_connect(user: User = Depends(get_current_user)):
    auth = svc.google_auth(user_dir())
    if not auth.configured:
        raise HTTPException(status_code=400, detail="Manca l'ID client di Google: inseriscilo in Avanzate.")
    return {"url": svc.start_login(user.id, auth)}


@router.post("/google/disconnect")
def google_disconnect(user: User = Depends(get_current_user)):
    svc.google_auth(user_dir()).disconnect()
    return _status(user)


@router.get("/libraries")
def cloud_libraries():
    try:
        return svc.list_cloud_libraries(svc.make_storage(user_dir()))
    except (cg.CloudError, se.SyncError) as exc:
        _cloud_error(exc)


@router.post("/run")
def run_sync(data: RunIn, user: User = Depends(get_current_user)):
    name, path = _database()
    try:
        svc.start_job(user.id, user_dir(), DATA_DIR, path, name, data.mode, data.library_id)
    except svc.Busy as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return _status(user)


@router.get("/missing")
def missing_images():
    _name, path = _database()
    return svc.missing_details(path)


@router.post("/missing/clear")
def clear_missing_images():
    _name, path = _database()
    try:
        return {"cleared": svc.clear_missing(path)}
    except svc.Busy as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/cancel")
def cancel_sync(user: User = Depends(get_current_user)):
    svc.cancel_job(user.id)
    return _status(user)
