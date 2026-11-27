import json
import shutil
import sqlite3
import tempfile
import zipfile
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from sqlmodel import SQLModel
from starlette.background import BackgroundTask

from auth import get_current_user
from db import (
    libraries_dir,
    active_name,
    clean_library_name,
    create_library,
    delete_library,
    library_dir,
    library_names,
    open_library,
)

router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])

MAX_IMPORT_BYTES = 4 * 1024**3
MAX_UNPACKED_BYTES = 8 * 1024**3
ALLOWED_PREFIXES = ("covers/", "story_images/")
INVALID_NAME = (
    "Nome non valido: usa lettere, numeri, spazi, trattini e parentesi (massimo 60 caratteri)"
)


class DatabaseName(SQLModel):
    name: str


def describe(name: str) -> dict:
    folder = library_dir(name)
    files = [f for f in folder.rglob("*") if f.is_file()]
    issues = None
    try:
        con = sqlite3.connect(folder.joinpath("comics.db").as_uri() + "?mode=ro", uri=True)
        issues = con.execute("select count(*) from issue").fetchone()[0]
        con.close()
    except sqlite3.Error:
        pass
    modified = max((f.stat().st_mtime for f in files), default=0)
    return {
        "name": name,
        "issues": issues,
        "size": sum(f.stat().st_size for f in files),
        "modified": (
            datetime.fromtimestamp(modified).replace(microsecond=0).isoformat()
            if modified
            else None
        ),
    }


def name_taken(name: str) -> bool:
    return name.lower() in {n.lower() for n in library_names()}


@router.get("/databases")
def list_databases():
    return {
        "active": active_name(),
        "databases": [describe(n) for n in library_names()],
    }


@router.post("/databases")
def create_database(data: DatabaseName):
    name = clean_library_name(data.name)
    if not name:
        raise HTTPException(status_code=400, detail=INVALID_NAME)
    if name_taken(name):
        raise HTTPException(status_code=409, detail="Esiste già un database con questo nome")
    create_library(name)
    return {"active": active_name()}


@router.post("/databases/open")
def open_database(data: DatabaseName):
    if data.name not in library_names():
        raise HTTPException(status_code=404, detail="Database non trovato")
    open_library(data.name)
    return {"active": active_name()}


@router.get("/databases/export")
def export_database():
    name = active_name()
    folder = library_dir(name)
    work = Path(tempfile.mkdtemp(prefix="fumettario-"))
    snapshot = work / "comics.db"

    # Copia coerente del database (anche se l'app lo sta usando), senza account
    src = sqlite3.connect(folder / "comics.db")
    dst = sqlite3.connect(snapshot)
    try:
        src.backup(dst)
        dst.execute("drop table if exists sessions")
        dst.execute("drop table if exists users")
        dst.commit()
    finally:
        dst.close()
        src.close()

    archive = work / f"{name}.fumettario"
    manifest = {
        "app": "Fumettario",
        "format": 1,
        "name": name,
        "created": datetime.now().replace(microsecond=0).isoformat(),
    }
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("manifest.json", json.dumps(manifest))
        zf.write(snapshot, "comics.db")
        for sub in ("covers", "story_images"):
            base = folder / sub
            if base.exists():
                for file in base.rglob("*"):
                    if file.is_file():
                        zf.write(file, f"{sub}/{file.relative_to(base).as_posix()}")

    return FileResponse(
        archive,
        media_type="application/octet-stream",
        filename=f"{name}.fumettario",
        background=BackgroundTask(shutil.rmtree, work, ignore_errors=True),
    )


def extract_library(archive: Path, target: Path) -> None:
    try:
        zf = zipfile.ZipFile(archive)
    except zipfile.BadZipFile:
        raise HTTPException(status_code=400, detail="Il file non è un database di Fumettario valido")
    with zf:
        names = zf.namelist()
        if "manifest.json" not in names or "comics.db" not in names:
            raise HTTPException(status_code=400, detail="Il file non è un database di Fumettario valido")
        try:
            manifest = json.loads(zf.read("manifest.json"))
        except ValueError:
            manifest = {}
        if manifest.get("app") != "Fumettario":
            raise HTTPException(status_code=400, detail="Il file non è un database di Fumettario valido")
        if sum(i.file_size for i in zf.infolist()) > MAX_UNPACKED_BYTES:
            raise HTTPException(status_code=413, detail="Il contenuto del file è troppo grande")

        target.mkdir(parents=True)
        root = target.resolve()
        for info in zf.infolist():
            member = info.filename
            if info.is_dir():
                continue
            if member != "comics.db" and not member.startswith(ALLOWED_PREFIXES):
                continue
            dest = (target / member).resolve()
            if not dest.is_relative_to(root):  # protezione da percorsi malevoli
                continue
            dest.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(info) as source, dest.open("wb") as out:
                shutil.copyfileobj(source, out)


@router.post("/databases/import")
async def import_database(request: Request, name: str):
    clean = clean_library_name(name)
    if not clean:
        raise HTTPException(status_code=400, detail=INVALID_NAME)
    if name_taken(clean):
        raise HTTPException(status_code=409, detail="Esiste già un database con questo nome")

    work = Path(tempfile.mkdtemp(prefix="fumettario-"))
    archive = work / "upload.zip"
    target = libraries_dir() / clean
    try:
        total = 0
        with archive.open("wb") as out:
            async for chunk in request.stream():
                total += len(chunk)
                if total > MAX_IMPORT_BYTES:
                    raise HTTPException(status_code=413, detail="File troppo grande")
                out.write(chunk)
        extract_library(archive, target)
        try:
            open_library(clean)
        except Exception as exc:
            raise HTTPException(
                status_code=400, detail="Il database contenuto nel file non è leggibile"
            ) from exc
    except HTTPException:
        shutil.rmtree(target, ignore_errors=True)
        raise
    finally:
        shutil.rmtree(work, ignore_errors=True)
    return {"active": active_name()}

@router.delete("/databases/{name}")
def delete_database(name: str, permanent: bool = False, confirm: str = ""):
    if name not in library_names():
        raise HTTPException(status_code=404, detail="Database non trovato")
    if permanent and confirm != name:
        raise HTTPException(
            status_code=400,
            detail="Per l'eliminazione definitiva scrivi il nome del database",
        )
    try:
        active = delete_library(name, permanent)
    except OSError as exc:
        raise HTTPException(
            status_code=500, detail=f"Impossibile eliminare il database: {exc}"
        ) from exc
    return {"active": active}