import hashlib
import os
import re
import shutil
from pathlib import Path
from typing import Optional
from urllib.parse import quote, unquote, urljoin, urlparse
from db import library_dir

import httpx

def covers_dir() -> Path:
    return library_dir() / "covers"
LOCAL_PREFIX = "/api/covers/"
ALLOWED_HOSTS = ("google.com", "googleusercontent.com", "openlibrary.org", "archive.org")
ALLOWED_EXTS = {".jpg", ".png", ".webp"}
MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024
MAX_UPLOAD_BYTES = 8 * 1024 * 1024
HEADERS = {"User-Agent": "Fumettario/0.1 (uso personale)"}
RESERVED = {"con", "prn", "aux", "nul"} | {f"com{i}" for i in range(1, 10)} | {
    f"lpt{i}" for i in range(1, 10)
}


# ---------- Nomi e percorsi ----------

def safe_name(text: str, fallback: str = "senza-nome") -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f#%]', "-", text or "")
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .-")
    cleaned = cleaned[:80].rstrip(" .-")
    if not cleaned:
        return fallback
    if cleaned.lower() in RESERVED:
        cleaned += "_"
    return cleaned


def canonical_relpath(
    series_title: str, number: str, ext: str, suffix: str = "", side: str = "front"
) -> str:
    series = safe_name(series_title)
    num = safe_name(number, "senza-numero")
    tag = " (retro)" if side == "back" else ""
    return f"{series}/{series} {num}{tag}{suffix}{ext}"


def rel_to_url(rel: str, version: str) -> str:
    return f"{LOCAL_PREFIX}{quote(rel, safe='/')}?v={version}"


def resolve_cover(rel: str) -> Optional[Path]:
    """Trasforma un percorso relativo in un file dentro covers, o None se non è valido."""
    root = covers_dir().resolve()
    target = (covers_dir() / rel).resolve()
    if not target.is_relative_to(root) or target.suffix.lower() not in ALLOWED_EXTS:
        return None
    return target


def url_to_path(url: Optional[str]) -> Optional[Path]:
    if not url or not url.startswith(LOCAL_PREFIX):
        return None
    rel = unquote(url[len(LOCAL_PREFIX):].split("?", 1)[0])
    return resolve_cover(rel)


def remove_if_empty(folder: Path):
    try:
        if folder.resolve() != covers_dir().resolve() and folder.is_dir() and not any(folder.iterdir()):
            folder.rmdir()
    except OSError:
        pass


def detect_ext(data: bytes) -> Optional[str]:
    if data.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    return None


def version_of(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:8]


# ---------- Salvataggio ----------

def store_cover(
    data: bytes,
    series_title: str,
    number: str,
    issue_id: int,
    old_url: Optional[str] = None,
    side: str = "front",
) -> Optional[str]:
    """Salva l'immagine in covers/<serie>/<serie> <numero>[ (retro)].<ext> e restituisce l'URL locale."""
    ext = detect_ext(data)
    if not ext:
        return None
    old_path = url_to_path(old_url)
    rel = canonical_relpath(series_title, number, ext, side=side)
    target = resolve_cover(rel)
    if target is None:
        return None
    if target.exists() and target != old_path:
        rel = canonical_relpath(series_title, number, ext, f" [{issue_id}]", side)
        target = resolve_cover(rel)
        if target is None:
            return None

    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)

    root = covers_dir().resolve()
    if old_path and old_path != target and old_path.is_file() and old_path.parent != root:
        old_path.unlink()
        remove_if_empty(old_path.parent)
    return rel_to_url(rel, version_of(data))


def organize_cover(
    url: Optional[str], series_title: str, number: str, issue_id: int, side: str = "front"
) -> Optional[str]:
    """Sposta una copertina locale nella posizione corretta in base a serie e numero."""
    current = url_to_path(url)
    if not current or not current.is_file():
        return url
    ext = current.suffix.lower()
    rel = canonical_relpath(series_title, number, ext, side=side)
    target = resolve_cover(rel)
    if target is None or target == current:
        return url
    if target.exists():
        rel = canonical_relpath(series_title, number, ext, f" [{issue_id}]", side)
        target = resolve_cover(rel)
        if target is None or target == current:
            return url

    target.parent.mkdir(parents=True, exist_ok=True)
    data = current.read_bytes()
    if current.parent == covers_dir().resolve():
        shutil.copy2(current, target)  # vecchia struttura: il file potrebbe servire ad altri albi
    else:
        os.replace(current, target)
        remove_if_empty(current.parent)
    return rel_to_url(rel, version_of(data))


def remove_cover_file(url: Optional[str]) -> None:
    """Elimina il file di una copertina (solo se nella nuova struttura per serie)."""
    path = url_to_path(url)
    if path and path.is_file() and path.parent != covers_dir().resolve():
        path.unlink()
        remove_if_empty(path.parent)


# ---------- Download da internet ----------

def host_allowed(url: str) -> bool:
    parts = urlparse(url)
    host = (parts.hostname or "").lower()
    return parts.scheme == "https" and any(
        host == h or host.endswith("." + h) for h in ALLOWED_HOSTS
    )


def fetch_image(url: str) -> Optional[bytes]:
    if url.startswith("http://"):
        url = "https://" + url[len("http://"):]
    data = bytearray()
    try:
        with httpx.Client(timeout=httpx.Timeout(8.0, connect=4.0), headers=HEADERS) as client:
            current = url
            for _ in range(4):
                if not host_allowed(current):
                    return None
                with client.stream("GET", current) as resp:
                    if resp.is_redirect:
                        current = urljoin(current, resp.headers.get("location", ""))
                        continue
                    if resp.status_code != 200:
                        return None
                    for chunk in resp.iter_bytes():
                        data.extend(chunk)
                        if len(data) > MAX_DOWNLOAD_BYTES:
                            return None
                    break
            else:
                return None
    except httpx.HTTPError:
        return None
    return bytes(data)


def download_cover(
    url: Optional[str], series_title: str, number: str, issue_id: int, side: str = "front"
) -> Optional[str]:
    if not url:
        return None
    if url.startswith(LOCAL_PREFIX):
        return url
    data = fetch_image(url)
    if not data:
        return None
    return store_cover(data, series_title, number, issue_id, None, side)