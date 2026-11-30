import sqlite3
import sys
from pathlib import Path

from gcd_index import INDEX_PATH, build_index

DATA_DIR = INDEX_PATH.parent
IGNORED_SUFFIXES = {".zip", ".gz", ".7z", ".rar", ".txt", ".md", ".tmp"}


def is_gcd_dump(path: Path) -> bool:
    """Vero solo se il file è un database SQLite con la tabella gcd_issue (il dump di comics.org)."""
    try:
        con = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)
        try:
            row = con.execute("select 1 from sqlite_master where type = 'table' and name = 'gcd_issue'").fetchone()
            return row is not None
        finally:
            con.close()
    except sqlite3.Error:
        return False


def find_dump() -> Path:
    if not DATA_DIR.exists():
        sys.exit(f"La cartella {DATA_DIR} non esiste.")
    candidates = [
        p
        for p in DATA_DIR.iterdir()
        if p.is_file()
        and not p.name.startswith("gcd_barcodes")
        and p.suffix.lower() not in IGNORED_SUFFIXES
        and is_gcd_dump(p)  # esclude app.db, le copie dei database e qualsiasi altro file
    ]
    if not candidates:
        sys.exit(
            f"Nessun dump del GCD trovato in {DATA_DIR}.\n"
            "Copia lì il file scaricato da comics.org (già estratto dallo zip) oppure indicane il percorso: "
            'Aggiorna database.bat "C:\\percorso\\2026-10-01.db"'
        )
    return max(candidates, key=lambda p: p.stat().st_mtime)


dump = Path(sys.argv[1]) if len(sys.argv) > 1 else find_dump()
print(f"Uso il dump: {dump}")

try:
    total = build_index(str(dump))
except PermissionError:
    sys.exit("Impossibile sostituire l'indice: ferma il backend (uvicorn) e riprova.")

print(f"Fatto: {total} codici salvati in {INDEX_PATH}")