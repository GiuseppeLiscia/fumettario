import sqlite3
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, SQLModel

import backup
from auth import get_current_user
from db import get_session

router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])


class ServerSettingsIn(SQLModel):
    backup_auto: bool
    backup_keep: int


def _where(session: Session):
    """File del database aperto, cartella dati, cartella dei backup e nome dell'archivio."""
    database = session.get_bind().url.database
    if not database or database == ":memory:":
        raise HTTPException(status_code=500, detail="Il database non è un file: backup non disponibile")
    db_path = Path(database)
    data_dir, name = backup.locate(db_path)
    return db_path, data_dir, backup.backups_dir(data_dir, name), name


def _state(session: Session) -> dict:
    _, data_dir, folder, name = _where(session)
    existing = backup.list_backups(folder)
    return {
        **backup.load_settings(data_dir),
        "data_dir": str(data_dir),
        "backups_dir": str(folder),
        "database": name,
        "last_backup": existing[0] if existing else None,
    }


@router.get("/settings")
def get_settings(session: Session = Depends(get_session)):
    return _state(session)


@router.put("/settings")
def put_settings(data: ServerSettingsIn, session: Session = Depends(get_session)):
    if not backup.MIN_KEEP <= data.backup_keep <= backup.MAX_KEEP:
        raise HTTPException(
            status_code=400,
            detail=f"I backup da conservare devono essere da {backup.MIN_KEEP} a {backup.MAX_KEEP}",
        )
    _, data_dir, folder, _ = _where(session)
    values = backup.save_settings(data_dir, {"backup_auto": data.backup_auto, "backup_keep": data.backup_keep})
    if folder.is_dir():
        backup.prune(folder, values["backup_keep"])  # se abbassi il numero, i backup in più vengono tolti subito
    return _state(session)


def _make_backup(db_path: Path, folder: Path, keep: int) -> dict:
    try:
        return backup.create_backup(db_path, folder, keep)
    except (OSError, sqlite3.Error) as exc:
        raise HTTPException(status_code=500, detail=f"Backup non riuscito: {exc}") from exc


@router.post("/backups")
def backup_now(session: Session = Depends(get_session)):
    """Backup immediato, a richiesta."""
    db_path, data_dir, folder, _ = _where(session)
    return _make_backup(db_path, folder, backup.load_settings(data_dir)["backup_keep"])


@router.post("/backups/auto")
def backup_auto(session: Session = Depends(get_session)):
    """Chiamato alla chiusura della pagina: crea il backup solo se è attivo e il database è cambiato."""
    db_path, data_dir, folder, _ = _where(session)
    values = backup.load_settings(data_dir)
    if not values["backup_auto"]:
        return {"created": False, "reason": "disattivato"}
    if not backup.needs_backup(db_path, folder):
        return {"created": False, "reason": "nessuna modifica"}
    return {"created": True, **_make_backup(db_path, folder, values["backup_keep"])}