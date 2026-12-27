import json
import os
import re
import shutil
import sys
import threading
from contextvars import ContextVar
from datetime import datetime
from pathlib import Path
from typing import Optional

from fastapi import HTTPException
from platformdirs import user_data_dir
from story_gallery import ensure_gallery
from sqlmodel import Session, SQLModel, create_engine, select

from models import AuthSession, ListValue, User, UserProfile
from sync_schema import upgrade_engine

BACKEND_DIR = Path(__file__).resolve().parent
# File che viaggiano con il programma (traduzioni dell'interfaccia, ecc.)
RESOURCE_DIR = Path(sys._MEIPASS) if getattr(sys, "frozen", False) else BACKEND_DIR.parent


def default_data_dir() -> Path:
    custom = os.getenv("FUMETTARIO_DATA_DIR")  # per scegliere un'altra cartella (prove, Docker)
    if custom:
        return Path(custom)
    if getattr(sys, "frozen", False):  # programma installato: cartella dati dell'utente di Windows
        return Path(user_data_dir("Fumettario", appauthor=False))
    return BACKEND_DIR.parent / "data"  # sviluppo: come prima


DATA_DIR = default_data_dir()
USERS_DIR = DATA_DIR / "users"  # una cartella per ogni account: users/<id>/
DEFAULT_LIBRARY = "Principale"
AUTH_TABLE_NAMES = {"users", "sessions", "user_profiles"}
RESERVED_NAMES = (
    {"con", "prn", "aux", "nul"}
    | {f"com{i}" for i in range(1, 10)}
    | {f"lpt{i}" for i in range(1, 10)}
)

LIST_KINDS = ("format", "language", "color", "storage_box", "genre", "publisher", "owner")

DEFAULT_LISTS = {
    "genre": [
        "Avventura", "Commedia", "Crimine", "Fantascientifico", "Fantasy",
        "Fantawestern", "Giallo", "Guerra", "Horror", "Postapocalittico",
        "Thriller", "Western",
    ],
    "format": ["Spillato", "Brossurato", "Cartonato", "Rivista", "Tascabile"],
    "language": ["Italiano", "Inglese", "Francese", "Spagnolo", "Tedesco", "Giapponese"],
    "color": ["Bianco e nero", "A colori", "Bianco e nero con parti a colori"],
    "publisher": ["Sergio Bonelli Editore", "Panini Comics", "Star Comics"],
}

# Colonne aggiunte dopo la prima versione del database
NEW_COLUMNS = {
    "issue": {
        "subtitle": "TEXT",
        "plot": "TEXT",
        "genres": "TEXT",
        "pages": "INTEGER",
        "language": "TEXT",
        "color": "TEXT",
        "format": "TEXT",
        "publisher": "TEXT",
        "tpb": "BOOLEAN NOT NULL DEFAULT 0",
        "variant": "TEXT",
        "pub_day": "INTEGER",
        "pub_month": "INTEGER",
        "pub_year": "INTEGER",
        "cover_price": "REAL",
        "back_cover_url": "TEXT",
        "dimensions": "TEXT",
        "cover_currency": "TEXT NOT NULL DEFAULT 'EUR'",
    },
    "copies": {
        "rating": "INTEGER",
        "storage_box": "TEXT",
        "owner": "TEXT",
        "is_read": "BOOLEAN NOT NULL DEFAULT 0",
        "times_read": "INTEGER NOT NULL DEFAULT 0",
        "read_date": "DATE",
        "purchase_currency": "TEXT NOT NULL DEFAULT 'EUR'",
        "estimated_currency": "TEXT NOT NULL DEFAULT 'EUR'",
    },
}

# Dati di prima del supporto a più account: stavano direttamente in data/ e passano al primo account
LEGACY_ITEMS = (
    "libraries", "backups", "eliminati", "active.json", "settings.json",
    "translation.json", "print_templates.json",
)  # user_config.json (la lingua dell'interfaccia) resta in data/: serve anche alla schermata di accesso


def _make_engine(path: Path):
    return create_engine(
        f"sqlite:///{path.as_posix()}", connect_args={"check_same_thread": False}
    )


DATA_DIR.mkdir(parents=True, exist_ok=True)
auth_engine = _make_engine(DATA_DIR / "app.db")  # account e sessioni, comuni a tutti

_lock = threading.RLock()
_current_user: ContextVar[Optional[int]] = ContextVar("fumettario_user", default=None)
_engines: dict = {}  # (utente, database) -> motore
_active: dict = {}  # utente -> nome del database aperto
_ready: set = set()  # utenti con cartella già preparata


# ---------- L'utente della richiesta in corso ----------

def set_current_user(user_id: Optional[int]) -> None:
    """Chiamata una volta per richiesta, dopo l'accesso (vedi auth.get_current_user)."""
    _current_user.set(user_id)


def current_user_id() -> int:
    user_id = _current_user.get()
    if user_id is None:
        raise RuntimeError("Nessun utente collegato a questa richiesta")
    return user_id


def _uid(user_id: Optional[int]) -> int:
    return current_user_id() if user_id is None else user_id


def user_dir(user_id: Optional[int] = None) -> Path:
    """Cartella dei dati di un account: database, backup, impostazioni, modelli di stampa."""
    return USERS_DIR / str(_uid(user_id))


def libraries_dir(user_id: Optional[int] = None) -> Path:
    return user_dir(user_id) / "libraries"


def _active_file(user_id: int) -> Path:
    return user_dir(user_id) / "active.json"


# ---------- Struttura dei database ----------

def _collection_tables():
    return [t for t in SQLModel.metadata.sorted_tables if t.name not in AUTH_TABLE_NAMES]


def migrate(engine) -> None:
    with engine.begin() as conn:
        for table, columns in NEW_COLUMNS.items():
            existing = {row[1] for row in conn.exec_driver_sql(f"PRAGMA table_info({table})")}
            for name, ddl in columns.items():
                if name not in existing:
                    conn.exec_driver_sql(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}")


def seed_lists(engine) -> None:
    with Session(engine) as session:
        if session.exec(select(ListValue)).first():
            return
        for kind, names in DEFAULT_LISTS.items():
            for name in names:
                session.add(ListValue(kind=kind, name=name))
        session.commit()


def _prepare(engine) -> None:
    SQLModel.metadata.create_all(engine, tables=_collection_tables())
    migrate(engine)
    seed_lists(engine)
    upgrade_engine(engine)
    ensure_gallery(engine)


# ---------- Elenco e gestione dei database dell'utente ----------

def clean_library_name(raw: str) -> Optional[str]:
    name = re.sub(r"\s+", " ", raw or "").strip()
    if not name or len(name) > 60:
        return None
    if not re.fullmatch(r"[\w .()\-]+", name):
        return None
    if name.endswith(".") or name.lower() in RESERVED_NAMES:
        return None
    return name


def library_names(user_id: Optional[int] = None) -> list[str]:
    folder = libraries_dir(user_id)
    if not folder.exists():
        return []
    names = [p.name for p in folder.iterdir() if p.is_dir() and (p / "comics.db").exists()]
    return sorted(names, key=str.lower)


def active_name(user_id: Optional[int] = None) -> Optional[str]:
    uid = _uid(user_id)
    with _lock:
        if uid not in _active:
            wanted = None
            file = _active_file(uid)
            if file.exists():
                try:
                    wanted = json.loads(file.read_text(encoding="utf-8")).get("active")
                except (OSError, ValueError):
                    wanted = None
            names = library_names(uid)
            _active[uid] = wanted if wanted in names else (names[0] if names else None)
        return _active[uid]


def library_dir(name: Optional[str] = None, user_id: Optional[int] = None) -> Path:
    uid = _uid(user_id)
    return libraries_dir(uid) / (name or active_name(uid))


def _engine_for(uid: int, name: str):
    with _lock:
        engine = _engines.get((uid, name))
        if engine is None:
            engine = _make_engine(libraries_dir(uid) / name / "comics.db")
            _prepare(engine)
            _engines[(uid, name)] = engine
        return engine


def _dispose(uid: int, name: Optional[str]) -> None:
    with _lock:
        engine = _engines.pop((uid, name), None)
    if engine is not None:
        engine.dispose()


def get_engine(user_id: Optional[int] = None):
    uid = _uid(user_id)
    name = active_name(uid)
    if name is None:
        raise RuntimeError("L'utente non ha nessun database aperto")
    return _engine_for(uid, name)


def open_library(name: str, user_id: Optional[int] = None) -> None:
    uid = _uid(user_id)
    if not (libraries_dir(uid) / name / "comics.db").exists():
        raise FileNotFoundError(name)
    with _lock:
        _engine_for(uid, name)
        old = _active.get(uid)
        _active[uid] = name
        user_dir(uid).mkdir(parents=True, exist_ok=True)
        _active_file(uid).write_text(json.dumps({"active": name}), encoding="utf-8")
    if old is not None and old != name:
        _dispose(uid, old)  # libera i file del database che non si usa più


def create_library(name: str, user_id: Optional[int] = None) -> None:
    uid = _uid(user_id)
    path = libraries_dir(uid) / name
    path.mkdir(parents=True, exist_ok=True)
    engine = _make_engine(path / "comics.db")
    _prepare(engine)
    engine.dispose()
    open_library(name, uid)


def close_active(user_id: Optional[int] = None) -> None:
    uid = _uid(user_id)
    with _lock:
        name = _active.get(uid)
        _active[uid] = None
    _dispose(uid, name)


def forget_user(user_id: int) -> None:
    """Chiude tutto ciò che è aperto per un account (prima di eliminarne i dati)."""
    with _lock:
        for key in [k for k in _engines if k[0] == user_id]:
            _engines.pop(key).dispose()
        _active.pop(user_id, None)
        _ready.discard(user_id)

def set_aside_user_data(user_id: int, root: Path) -> Optional[Path]:
    """Mette da parte la cartella di un account spostandola in root/ (non la cancella).
    Restituisce la nuova posizione, oppure None se l'account non aveva una cartella."""
    forget_user(user_id)  # chiude i database aperti prima di spostare i file
    folder = user_dir(user_id)
    if not folder.exists():
        return None
    root.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y-%m-%d %H-%M-%S")
    target, n = root / f"{user_id} ({stamp})", 2
    while target.exists():  # due account messi da parte nello stesso secondo
        target = root / f"{user_id} ({stamp}) {n}"
        n += 1
    shutil.move(str(folder), str(target))
    return target

def delete_library(name: str, permanent: bool = False, user_id: Optional[int] = None) -> Optional[str]:
    """Elimina un database (o lo sposta in eliminati/). Restituisce quello aperto dopo l'operazione."""
    uid = _uid(user_id)
    folder = libraries_dir(uid) / name
    if not (folder / "comics.db").exists():
        raise FileNotFoundError(name)

    was_active = active_name(uid) == name
    if was_active:
        close_active(uid)  # libera i file prima di toccarli
    else:
        _dispose(uid, name)

    try:
        if permanent:
            shutil.rmtree(folder)
        else:
            trash = user_dir(uid) / "eliminati"
            trash.mkdir(parents=True, exist_ok=True)
            stamp = datetime.now().strftime("%Y-%m-%d %H-%M-%S")
            shutil.move(str(folder), str(trash / f"{name} ({stamp})"))
    except OSError:
        if was_active:
            try:
                open_library(name, uid)
            except Exception:
                _ready.discard(uid)
                ensure_user(uid)
        raise

    if was_active:
        names = library_names(uid)
        if names:
            open_library(names[0], uid)
        else:
            create_library(DEFAULT_LIBRARY, uid)
    return active_name(uid)


# ---------- Cartelle degli account ----------

def adopt_legacy_data(user_id: int) -> None:
    """Porta i dati di prima (data/libraries, data/backups, ...) nella cartella del primo account."""
    if not (DATA_DIR / "libraries").exists():
        return
    target = user_dir(user_id)
    target.mkdir(parents=True, exist_ok=True)
    for item in LEGACY_ITEMS:
        src, dst = DATA_DIR / item, target / item
        if not src.exists():
            continue
        if dst.exists() and dst.is_dir() and not any(dst.iterdir()):
            dst.rmdir()  # cartella vuota creata nel frattempo
        if not dst.exists():
            shutil.move(str(src), str(dst))


def ensure_user(user_id: int) -> None:
    """Prepara la cartella di un account: almeno un database, uno aperto."""
    if user_id in _ready:
        return
    with _lock:
        if user_id in _ready:
            return
        libraries_dir(user_id).mkdir(parents=True, exist_ok=True)
        names = library_names(user_id)
        if not names:
            create_library(DEFAULT_LIBRARY, user_id)
        elif active_name(user_id) not in names:
            open_library(names[0], user_id)
        _ready.add(user_id)


def bootstrap() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    USERS_DIR.mkdir(exist_ok=True)
    SQLModel.metadata.create_all(
        auth_engine, tables=[User.__table__, AuthSession.__table__, UserProfile.__table__]
    )
    # Dati di prima del supporto a più account: vanno al primo account (il proprietario)
    with Session(auth_engine) as session:
        first = session.exec(select(User).order_by(User.id)).first()
    if first is not None:
        adopt_legacy_data(first.id)


init_db = bootstrap  # nome usato finora da main.py


def get_session():
    try:
        engine = get_engine()
    except RuntimeError as exc:
        raise HTTPException(status_code=401, detail="Non autenticato") from exc
    with Session(engine) as session:
        yield session


def get_auth_session():
    with Session(auth_engine) as session:
        yield session