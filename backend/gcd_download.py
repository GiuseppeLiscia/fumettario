"""Download e aggiornamento dell'indice dei codici a barre del Grand Comics Database.

L'indice è un file che si pubblica nella Release «gcd-index» del repository (vedi package_gcd_index.py):
    gcd-index.json       informazioni sul file (versione, dimensioni, impronte di controllo)
    gcd_barcodes.db.gz   l'indice compresso
"""
import gzip
import hashlib
import json
import logging
import os
import sqlite3
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime
from urllib.parse import urljoin

from gcd_index import FULL_PATH, INDEX_PATH

# Repository GitHub («utente/nome») che contiene la Release «gcd-index».
# Per le prove si può usare la variabile d'ambiente FUMETTARIO_GCD_INDEX_URL con l'indirizzo
# del file gcd-index.json (anche un server locale).
GCD_REPO = "GiuseppeLiscia/fumettario"  # per esempio "giuseppe-liscia/fumettario"

INFO_PATH = INDEX_PATH.with_name("gcd_barcodes.json")  # copia delle informazioni dell'indice installato
PART_PATH = INDEX_PATH.with_name("gcd_barcodes.db.gz.part")
NEW_PATH = INDEX_PATH.with_name("gcd_barcodes.download")
USER_AGENT = "Fumettario (indice dei codici a barre)"
CHUNK = 1 << 20
MAX_BYTES = 2 * 1024**3  # limite di sicurezza per i file annunciati
WORKING = ("checking", "downloading", "verifying")

log = logging.getLogger("fumettario.gcd")
_lock = threading.Lock()
_state = {"state": "idle", "progress": 0.0, "error": "", "available": None, "update": False}


class GcdError(Exception):
    """Errore da mostrare all'utente."""


def _set(**values) -> None:
    with _lock:
        _state.update(values)


def manifest_url() -> str:
    custom = os.getenv("FUMETTARIO_GCD_INDEX_URL", "").strip()
    url = custom or (
        f"https://github.com/{GCD_REPO}/releases/download/gcd-index/gcd-index.json" if GCD_REPO else ""
    )
    return url if url.startswith(("https://", "http://")) else ""


def installed() -> dict:
    if not INDEX_PATH.exists():
        return {"installed": False, "version": None, "size": 0}
    version = None
    try:
        version = json.loads(INFO_PATH.read_text(encoding="utf-8")).get("version")
    except (OSError, ValueError):
        pass  # indice costruito a mano con Aggiorna database.bat: non ha una versione
    return {"installed": True, "version": version, "size": INDEX_PATH.stat().st_size}


def status() -> dict:
    with _lock:
        current = dict(_state)
    return {**installed(), **current, "configured": bool(manifest_url())}


def _open(url: str):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": USER_AGENT}), timeout=30)


def _network_error(exc: Exception) -> GcdError:
    if isinstance(exc, urllib.error.HTTPError) and exc.code == 404:
        return GcdError("L'indice non è disponibile online.")
    return GcdError("Non riesco a collegarmi: controlla la connessione e riprova.")


def _validate(manifest, kind: str = "gcd-barcode-index") -> None:
    sizes_ok = isinstance(manifest, dict) and all(
        isinstance(manifest.get(key), int) and 0 < manifest[key] <= MAX_BYTES for key in ("size", "size_gz")
    )
    hashes_ok = isinstance(manifest, dict) and all(
        isinstance(manifest.get(key), str) and len(manifest[key]) == 64 for key in ("sha256", "sha256_gz")
    )
    name = manifest.get("file") if isinstance(manifest, dict) else None
    name_ok = isinstance(name, str) and name != "" and "/" not in name and "\\" not in name
    if not (
        sizes_ok
        and hashes_ok
        and name_ok
        and manifest.get("kind") == kind
        and manifest.get("format") == 1
        and isinstance(manifest.get("version"), str)
    ):
        raise GcdError("Le informazioni sull'indice non sono valide.")


def fetch_manifest() -> dict:
    url = manifest_url()
    if not url:
        raise GcdError("Il download dell'indice non è configurato.")
    try:
        with _open(url) as reply:
            manifest = json.loads(reply.read(1_000_000).decode("utf-8"))
    except (urllib.error.URLError, OSError) as exc:
        raise _network_error(exc) from exc
    except ValueError as exc:
        raise GcdError("Le informazioni sull'indice non sono valide.") from exc
    _validate(manifest)
    return manifest


def check_update() -> dict:
    """Confronta la versione installata con quella pubblicata."""
    with _lock:
        if _state["state"] in WORKING:
            return status()
        _state.update(state="checking", error="")
    try:
        manifest = fetch_manifest()
        current = installed()
        update = (not current["installed"]) or current["version"] != manifest["version"]
        _set(state="idle", available=manifest["version"], update=update)
    except GcdError as exc:
        _set(state="error", error=str(exc))
    return status()


def start_download() -> bool:
    """Avvia il download in un altro thread. Falso se ce n'è già uno in corso."""
    with _lock:
        if _state["state"] in WORKING:
            return False
        _state.update(state="downloading", progress=0.0, error="")
    threading.Thread(target=_download, daemon=True).start()
    return True


def _download() -> None:
    try:
        manifest = fetch_manifest()
        _fetch_file(urljoin(manifest_url(), manifest["file"]), manifest)
        _set(state="verifying", progress=1.0)
        _install(manifest)
        _download_full()
        _set(state="done", error="", available=manifest["version"], update=False)
    except GcdError as exc:
        _set(state="error", error=str(exc))
    except Exception:  # un errore imprevisto non deve lasciare lo stato «in corso»
        log.exception("Download dell'indice dei codici non riuscito")
        _set(state="error", error="Errore imprevisto durante il download dell'indice.")
    finally:
        for leftover in (PART_PATH, NEW_PATH):
            leftover.unlink(missing_ok=True)


def _download_full() -> None:
    """Indice completo (facoltativo): si scarica insieme all'altro, se è stato pubblicato."""
    url = urljoin(manifest_url(), "gcd-full.json")
    try:
        with _open(url) as reply:
            manifest = json.loads(reply.read(1_000_000).decode("utf-8"))
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return  # non pubblicato
        raise _network_error(exc) from exc
    except (urllib.error.URLError, OSError, ValueError) as exc:
        raise GcdError("L'indice leggero è installato, ma non quello completo: riprova.") from exc
    _validate(manifest, "gcd-full-index")
    _set(state="downloading", progress=0.0)
    _fetch_file(urljoin(url, manifest["file"]), manifest)
    _set(state="verifying", progress=1.0)
    written, digest = 0, hashlib.sha256()
    try:
        with gzip.open(PART_PATH, "rb") as src, NEW_PATH.open("wb") as out:
            while chunk := src.read(CHUNK):
                written += len(chunk)
                if written > manifest["size"]:
                    break
                digest.update(chunk)
                out.write(chunk)
        if written != manifest["size"] or digest.hexdigest() != manifest["sha256"]:
            raise GcdError("L'indice completo scaricato non è integro: riprova.")
        os.replace(NEW_PATH, FULL_PATH)
    except (OSError, EOFError) as exc:
        raise GcdError("Non riesco a installare l'indice completo: riprova.") from exc


def _fetch_file(url: str, manifest: dict) -> None:
    total, received, digest = manifest["size_gz"], 0, hashlib.sha256()
    try:
        INDEX_PATH.parent.mkdir(parents=True, exist_ok=True)
        with _open(url) as reply, PART_PATH.open("wb") as out:
            while True:
                chunk = reply.read(CHUNK)
                if not chunk:
                    break
                received += len(chunk)
                if received > total:
                    raise GcdError("Il file scaricato è più grande del previsto.")
                digest.update(chunk)
                out.write(chunk)
                _set(progress=received / total)
    except (urllib.error.URLError, OSError) as exc:
        raise _network_error(exc) from exc
    if received != total or digest.hexdigest() != manifest["sha256_gz"]:
        raise GcdError("Il file scaricato non è integro: riprova.")


def _install(manifest: dict) -> None:
    written, digest = 0, hashlib.sha256()
    try:
        with gzip.open(PART_PATH, "rb") as src, NEW_PATH.open("wb") as out:
            while True:
                chunk = src.read(CHUNK)
                if not chunk:
                    break
                written += len(chunk)
                if written > manifest["size"]:
                    raise GcdError("Il file scaricato è più grande del previsto.")
                digest.update(chunk)
                out.write(chunk)
    except (OSError, EOFError) as exc:
        raise GcdError("Il file scaricato non si apre: riprova.") from exc
    if written != manifest["size"] or digest.hexdigest() != manifest["sha256"]:
        raise GcdError("Il file scaricato non è integro: riprova.")

    rows = 0
    con = sqlite3.connect(NEW_PATH.as_uri() + "?mode=ro", uri=True)
    try:
        rows = con.execute("select count(*) from barcodes").fetchone()[0]
    except sqlite3.Error:
        rows = 0
    finally:
        con.close()
    if rows <= 0:
        raise GcdError("L'indice scaricato è vuoto o non valido.")

    for attempt in range(5):  # su Windows il file può essere aperto per un istante da una ricerca
        try:
            os.replace(NEW_PATH, INDEX_PATH)
            break
        except PermissionError:
            if attempt == 4:
                raise GcdError("Impossibile sostituire l'indice: è in uso. Riprova tra poco.")
            time.sleep(0.5)
    info = {**manifest, "installed": datetime.now().isoformat(timespec="seconds")}
    INFO_PATH.write_text(json.dumps(info, indent=2, ensure_ascii=False), encoding="utf-8")