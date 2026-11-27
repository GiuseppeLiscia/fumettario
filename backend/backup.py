"""Backup del database (SQLite) in data/backups/<archivio>/ e impostazioni del server in data/settings.json."""
import json
import sqlite3
from datetime import datetime
from pathlib import Path

DEFAULTS = {"backup_auto": True, "backup_keep": 5}
MIN_KEEP, MAX_KEEP = 1, 50
PREFIX = "comics_"


# ---------- Impostazioni del server ----------

def normalize_settings(raw) -> dict:
    raw = raw if isinstance(raw, dict) else {}
    auto = raw.get("backup_auto")
    keep = raw.get("backup_keep")
    try:
        keep = int(keep)
    except (TypeError, ValueError):
        keep = DEFAULTS["backup_keep"]
    return {
        "backup_auto": auto if isinstance(auto, bool) else DEFAULTS["backup_auto"],
        "backup_keep": max(MIN_KEEP, min(MAX_KEEP, keep)),
    }


def load_settings(data_dir) -> dict:
    try:
        return normalize_settings(json.loads((Path(data_dir) / "settings.json").read_text(encoding="utf-8")))
    except (OSError, ValueError):
        return dict(DEFAULTS)


def save_settings(data_dir, values) -> dict:
    clean = normalize_settings(values)
    folder = Path(data_dir)
    folder.mkdir(parents=True, exist_ok=True)
    tmp = folder / "settings.json.tmp"
    tmp.write_text(json.dumps(clean, indent=2), encoding="utf-8")
    tmp.replace(folder / "settings.json")
    return clean


# ---------- Backup ----------

def locate(db_path):
    """(cartella dati, nome dell'archivio) a partire dal file del database."""
    db_path = Path(db_path).resolve()
    for parent in db_path.parents:
        if parent.name == "libraries":
            return parent.parent, db_path.parent.name
    return db_path.parent, db_path.stem


def backups_dir(data_dir, name) -> Path:
    return Path(data_dir) / "backups" / name


def list_backups(folder) -> list:
    """Backup esistenti, dal più recente (il nome contiene data e ora)."""
    folder = Path(folder)
    if not folder.is_dir():
        return []
    files = sorted(
        (p for p in folder.glob(f"{PREFIX}*.db") if p.is_file()),
        key=lambda p: p.name,
        reverse=True,
    )
    return [
        {
            "name": p.name,
            "size": p.stat().st_size,
            "created": datetime.fromtimestamp(p.stat().st_mtime).isoformat(timespec="seconds"),
        }
        for p in files
    ]


def _last_change(db_path: Path) -> float:
    times = [p.stat().st_mtime for p in (db_path, Path(f"{db_path}-wal")) if p.exists()]
    return max(times, default=0.0)


def needs_backup(db_path, folder) -> bool:
    """Vero se il database è cambiato dopo l'ultimo backup (o se non ce ne sono)."""
    folder = Path(folder)
    newest = max((p.stat().st_mtime for p in folder.glob(f"{PREFIX}*.db")), default=None) if folder.is_dir() else None
    return newest is None or _last_change(Path(db_path)) > newest


def prune(folder, keep: int) -> None:
    folder = Path(folder)
    for tmp in folder.glob(f"{PREFIX}*.tmp"):
        tmp.unlink(missing_ok=True)
    for old in sorted(folder.glob(f"{PREFIX}*.db"), key=lambda p: p.name, reverse=True)[max(1, keep):]:
        old.unlink(missing_ok=True)


def create_backup(db_path, folder, keep: int, now=None) -> dict:
    """Copia coerente del database (anche se è in uso) e eliminazione dei backup più vecchi."""
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    stamp = (now or datetime.now()).strftime("%Y-%m-%d_%H-%M-%S")
    target = folder / f"{PREFIX}{stamp}.db"
    n = 2
    while target.exists():  # due backup nello stesso secondo
        target = folder / f"{PREFIX}{stamp}-{n}.db"
        n += 1
    tmp = target.with_suffix(".tmp")
    source = sqlite3.connect(str(db_path))
    copy = sqlite3.connect(str(tmp))
    try:
        source.backup(copy)
    finally:
        copy.close()
        source.close()
    tmp.replace(target)
    prune(folder, keep)
    return {
        "name": target.name,
        "size": target.stat().st_size,
        "created": datetime.fromtimestamp(target.stat().st_mtime).isoformat(timespec="seconds"),
    }