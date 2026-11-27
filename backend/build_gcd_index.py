import sys
from pathlib import Path

from gcd_index import INDEX_PATH, build_index

DATA_DIR = INDEX_PATH.parent
IGNORED_SUFFIXES = {".zip", ".gz", ".7z", ".rar", ".txt", ".md", ".tmp"}


def find_dump() -> Path:
    if not DATA_DIR.exists():
        sys.exit(f"La cartella {DATA_DIR} non esiste.")
    candidates = [
        p
        for p in DATA_DIR.iterdir()
        if p.is_file()
        and not p.name.startswith("gcd_barcodes")
        and p.suffix.lower() not in IGNORED_SUFFIXES
    ]
    if not candidates:
        sys.exit(f"Nessun dump trovato in {DATA_DIR}. Copia lì il file scaricato da comics.org.")
    return max(candidates, key=lambda p: p.stat().st_mtime)


dump = Path(sys.argv[1]) if len(sys.argv) > 1 else find_dump()
print(f"Uso il dump: {dump}")

try:
    total = build_index(str(dump))
except PermissionError:
    sys.exit("Impossibile sostituire l'indice: ferma il backend (uvicorn) e riprova.")

print(f"Fatto: {total} codici salvati in {INDEX_PATH}")