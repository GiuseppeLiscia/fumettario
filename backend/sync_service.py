"""Servizio di sincronizzazione per l'interfaccia: impostazioni per account, accesso a Google e lavoro in background.

Non importa db.py: ogni funzione riceve le cartelle di cui ha bisogno, così si prova da sola.
Per ogni account, in <cartella dell'account>/cloud/:
    settings.json   servizio scelto («google» o «folder») e cartella sincronizzata
    google.json     ID client (se proprio) e permessi di accesso a Google Drive
Il nome con cui un database si presenta al cloud sta nel database stesso (sync_meta).
"""
import hashlib
import json
import logging
import os
import re
import socket
import sqlite3
import threading
import time
import uuid
from pathlib import Path

import cloud_google as cg
from gallery_sync import sync_gallery
import sync_engine as se
import sync_schema as ss

log = logging.getLogger("fumettario.sync")
BUILTIN_FILE = Path(__file__).with_name("cloud_client.json")  # ID client incorporato nel programma (facoltativo)
PROVIDERS = ("", "google", "folder")
PUBLIC_STATS = ("pulled_segments", "applied", "ignored", "conflicts", "refused_deletes", "orphans", "merged",
                "pushed", "images_up", "images_down", "missing_files", "full_resync")
LOGIN_SECONDS = 180


class Busy(Exception):
    """Una sincronizzazione di questo account o di questo database è già in corso."""


class Cancelled(Exception):
    pass


# ---------- Impostazioni ----------

def cloud_dir(user_dir) -> Path:
    return Path(user_dir) / "cloud"


def _write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
    tmp.replace(path)


def load_settings(user_dir) -> dict:
    path = cloud_dir(user_dir) / "settings.json"
    data = {}
    if path.is_file():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            data = {}
    provider = data.get("provider") if data.get("provider") in PROVIDERS else ""
    return {"provider": provider, "folder": str(data.get("folder") or "")}


def save_settings(user_dir, provider: str, folder: str = "") -> dict:
    if provider not in PROVIDERS:
        raise ValueError("Servizio non valido")
    data = {"provider": provider, "folder": folder}
    _write_json(cloud_dir(user_dir) / "settings.json", data)
    return data


def validate_folder(raw: str, data_dir) -> Path:
    """La cartella sincronizzata deve esistere, essere scrivibile e stare fuori dai dati dell'app."""
    text = (raw or "").strip().strip('"')
    if not text:
        raise ValueError("Indica la cartella da usare.")
    folder = Path(text).expanduser()
    if not folder.is_absolute():
        raise ValueError("Indica il percorso completo della cartella.")
    if not folder.is_dir():
        raise ValueError("La cartella non esiste.")
    folder = folder.resolve()
    if folder.is_relative_to(Path(data_dir).resolve()):
        raise ValueError("Scegli una cartella fuori dai dati di Fumettario.")
    probe = folder / f".fumettario-prova-{uuid.uuid4().hex[:8]}"
    try:
        probe.write_text("prova", encoding="utf-8")
        probe.unlink()
    except OSError as exc:
        raise ValueError("Non posso scrivere in questa cartella.") from exc
    return folder


def device_for(db_path) -> str:
    """Nome con cui questo database si presenta al cloud: unico per database (non per installazione),
    così due librerie dello stesso computer non si scambiano per lo stesso dispositivo.
    Un database spostato o copiato altrove riceve un nome nuovo e riparte con un invio completo."""
    engine = se.LocalEngine(db_path)
    ss.upgrade_engine(engine)
    home = hashlib.sha1(str(Path(db_path).resolve()).lower().encode("utf-8")).hexdigest()[:12]
    with engine.begin() as conn:
        run = ss._runner(conn)
        device = ss.get_meta(run, "device")
        if device and ss.get_meta(run, "device_home") == home and re.fullmatch(r"[A-Za-z0-9_-]{1,40}", device):
            return device
        host = re.sub(r"[^A-Za-z0-9_-]", "", socket.gethostname())[:24] or "PC"
        run("INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('device_home', ?)", (home,))
        return f"{host}-{uuid.uuid4().hex[:6]}"


# ---------- Google Drive ----------

def builtin_client():
    """ID client incorporato (variabili d'ambiente o cloud_client.json accanto al programma), se c'è."""
    client_id = os.getenv("FUMETTARIO_GOOGLE_CLIENT_ID", "").strip()
    secret = os.getenv("FUMETTARIO_GOOGLE_CLIENT_SECRET", "").strip()
    if not client_id and BUILTIN_FILE.is_file():
        try:
            data = json.loads(BUILTIN_FILE.read_text(encoding="utf-8"))
            client_id = str(data.get("client_id", "")).strip()
            secret = str(data.get("client_secret", "") or "").strip()
        except (OSError, ValueError, AttributeError):
            client_id = ""
    return {"client_id": client_id, "client_secret": secret or None} if client_id else None


def google_auth(user_dir, transport=None) -> cg.GoogleAuth:
    auth = cg.GoogleAuth(cloud_dir(user_dir) / "google.json", transport=transport)
    if not auth.data.get("custom_client"):
        builtin = builtin_client()
        if builtin:
            auth.data["client_id"] = builtin["client_id"]
            if builtin["client_secret"]:
                auth.data["client_secret"] = builtin["client_secret"]
            else:
                auth.data.pop("client_secret", None)
    return auth


def set_custom_client(user_dir, client_id: str, client_secret=None) -> None:
    client_id = (client_id or "").strip()
    if not client_id or len(client_id) > 200 or re.search(r"\s", client_id):
        raise ValueError("L'ID client non è valido.")
    auth = cg.GoogleAuth(cloud_dir(user_dir) / "google.json")
    if auth.data.get("client_id") != client_id:  # un altro progetto Google: i vecchi permessi non valgono più
        for key in ("refresh_token", "access_token", "expires_at"):
            auth.data.pop(key, None)
    auth.configure(client_id, (client_secret or "").strip() or None)
    auth.data["custom_client"] = True
    auth._save()


def clear_custom_client(user_dir) -> None:
    auth = cg.GoogleAuth(cloud_dir(user_dir) / "google.json")
    for key in ("client_id", "client_secret", "custom_client", "refresh_token", "access_token", "expires_at"):
        auth.data.pop(key, None)
    auth._save()


_logins: dict = {}  # id account -> (accesso, thread)


def start_login(user_id: int, auth: cg.GoogleAuth) -> str:
    login = cg.LoopbackLogin(auth)
    thread = login.run_in_background(timeout=LOGIN_SECONDS)
    _logins[user_id] = (login, thread)
    return login.url


def login_state(user_id: int) -> dict:
    entry = _logins.get(user_id)
    if entry is None:
        return {"state": "idle", "error": ""}
    login, thread = entry
    if thread.is_alive():
        return {"state": "waiting", "error": ""}
    return {"state": "error", "error": login.error} if login.error else {"state": "idle", "error": ""}


def make_storage(user_dir, transport=None):
    settings = load_settings(user_dir)
    if settings["provider"] == "google":
        auth = google_auth(user_dir, transport)
        if not auth.connected:
            raise cg.CloudAuthError("Google Drive non è collegato.")
        return cg.GoogleDriveStorage(auth, transport) if transport else cg.GoogleDriveStorage(auth)
    if settings["provider"] == "folder":
        folder = Path(settings["folder"])
        if not settings["folder"] or not folder.is_dir():
            raise cg.CloudError("La cartella sincronizzata non esiste più.")
        return se.FolderStorage(folder)
    raise cg.CloudError("Nessun servizio cloud scelto.")


def list_cloud_libraries(storage) -> list:
    out = []
    for lib in storage.list_dirs(se.ROOT):
        raw = storage.read(f"{se.ROOT}/{lib}/library.json")
        try:
            name = json.loads(raw.decode("utf-8")).get("name", "") if raw else ""
        except (ValueError, AttributeError, UnicodeDecodeError):
            name = ""
        out.append({"library_id": lib, "name": name, "devices": storage.list_dirs(f"{se.ROOT}/{lib}/devices")})
    return sorted(out, key=lambda x: (x["name"].lower(), x["library_id"]))


# ---------- Stato di un database ----------

def library_state(db_path) -> dict:
    """Identificatore della libreria e dati dell'ultima sincronizzazione."""
    engine = se.LocalEngine(db_path)
    ss.upgrade_engine(engine)
    with engine.connect() as conn:
        run = ss._runner(conn)
        last = ss.get_meta(run, "last_sync")
        return {
            "library_id": ss.library_id(run),
            "synced_before": ss.get_meta(run, "cloud_id") is not None,
            "last_sync": int(last) if last else None,
            "device": ss.get_meta(run, "device") or "",
            "cloud_label": ss.get_meta(run, "cloud_label") or "",
        }


def _remember_cloud(db_path, label: str) -> None:
    with se.LocalEngine(db_path).begin() as conn:
        ss._runner(conn)("INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('cloud_label', ?)", (label,))


_running_dbs: set = set()  # database su cui sta lavorando qualcosa
_lock = threading.Lock()


# ---------- Immagini senza file ----------

def missing_details(db_path) -> list:
    return se.missing_details(se.LocalEngine(db_path))


def clear_missing(db_path) -> int:
    """Toglie le indicazioni di immagini senza file; non parte se sullo stesso database c'è una sincronizzazione."""
    key = str(db_path)
    with _lock:
        if key in _running_dbs:
            raise Busy("Una sincronizzazione è già in corso.")
        _running_dbs.add(key)
    try:
        return se.clear_missing_images(se.LocalEngine(db_path))
    finally:
        with _lock:
            _running_dbs.discard(key)


# ---------- Lavoro in background ----------

class Job:
    def __init__(self, library: str, db_path):
        self.library = library
        self.db_path = str(db_path)
        self.state = "running"
        self.message = "Avvio…"
        self.stats = None
        self.error = ""
        self.started = int(time.time() * 1000)
        self.finished = 0
        self.cancel = False

    def say(self, text: str) -> None:
        if self.cancel:
            raise Cancelled()
        self.message = text.strip()

    def public(self) -> dict:
        return {"state": self.state, "message": self.message, "stats": self.stats, "error": self.error,
                "library": self.library, "started": self.started, "finished": self.finished}


_jobs: dict = {}  # id account -> ultimo lavoro


def job_for(user_id: int):
    return _jobs.get(user_id)


def cancel_job(user_id: int) -> bool:
    job = _jobs.get(user_id)
    if job is None or job.state != "running":
        return False
    job.cancel = True
    job.message = "Annullamento in corso…"
    return True


def start_job(user_id, user_dir, data_dir, db_path, library, mode="auto", adopt_id=None, transport=None) -> Job:
    if mode == "auto":
        adopt = None
    elif mode == "new":
        adopt = se.NEW_LIBRARY
    elif mode == "adopt":
        if not adopt_id or not re.fullmatch(r"[0-9a-fA-F-]{36}", adopt_id):
            raise ValueError("Scegli la libreria del cloud a cui collegarti.")
        adopt = adopt_id
    else:
        raise ValueError("Modalità non valida.")
    with _lock:
        current = _jobs.get(user_id)
        if (current is not None and current.state == "running") or str(db_path) in _running_dbs:
            raise Busy("Una sincronizzazione è già in corso.")
        job = Job(library, db_path)
        _jobs[user_id] = job
        _running_dbs.add(str(db_path))
    threading.Thread(target=_run, args=(job, user_dir, data_dir, adopt, transport), daemon=True).start()
    return job


def _run(job: Job, user_dir, data_dir, adopt, transport) -> None:
    try:
        storage = make_storage(user_dir, transport)
        engine = se.LocalEngine(job.db_path)
        stats = se.sync(engine, storage, device_for(job.db_path), adopt=adopt, name=job.library,
                        progress=job.say, workers=se.WORKERS)
        sync_gallery(engine, storage, stats["library_id"], Path(job.db_path).parent) # immagini aggiuntive
        _remember_cloud(job.db_path, load_settings(user_dir)["provider"])
        job.stats = {key: stats[key] for key in PUBLIC_STATS}
        job.message = ""
        job.state = "done"
    except Cancelled:
        job.message = ""
        job.state = "cancelled"
    except (cg.CloudError, se.SyncError) as exc:
        job.error, job.state = str(exc), "error"
    except sqlite3.OperationalError as exc:
        log.exception("Sincronizzazione: errore del database")
        job.error = ("Il database è occupato: riprova tra qualche istante." if "locked" in str(exc).lower()
                     else "Errore del database durante la sincronizzazione.")
        job.state = "error"
    except Exception:
        log.exception("Sincronizzazione: errore imprevisto")
        job.error, job.state = "Errore imprevisto durante la sincronizzazione.", "error"
    finally:
        job.finished = int(time.time() * 1000)
        with _lock:
            _running_dbs.discard(job.db_path)
