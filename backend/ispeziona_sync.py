"""Mostra lo stato della sincronizzazione di un database (sola lettura).
Uso da backend/:
    python ispeziona_sync.py                      (cerca i database in ..\\data\\users\\*\\libraries\\*\\comics.db)
    python ispeziona_sync.py "percorso\\comics.db"
"""
import sqlite3
import sys
from pathlib import Path

TABELLE = ["series", "issue", "copies", "stories", "loans", "saved_filters",
           "creators", "characters", "story_creators", "story_characters"]


def mostra(percorso: Path) -> None:
    print("=" * 70)
    print(percorso)
    con = sqlite3.connect(f"file:{percorso.as_posix()}?mode=ro", uri=True)
    try:
        tabelle = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        if "sync_meta" not in tabelle:
            print("Non ancora aggiornato allo schema di sincronizzazione (apri questa libreria con l'app).")
            return
        for chiave, valore in con.execute("SELECT key, value FROM sync_meta ORDER BY key"):
            print(f"  {chiave}: {valore}")
        print("  trigger:", con.execute("SELECT count(*) FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'sync!_%' ESCAPE '!'").fetchone()[0])
        print("  cancellazioni registrate:", con.execute("SELECT count(*) FROM sync_tombstones").fetchone()[0])
        print("  tabella: righe / senza uuid")
        for t in TABELLE:
            if t in tabelle:
                tot, senza = con.execute(f"SELECT count(*), sum(uuid IS NULL) FROM {t}").fetchone()
                print(f"    {t}: {tot} / {senza or 0}")
        print("  primi 3 albi (id, uuid, sync_ts):")
        for riga in con.execute("SELECT id, uuid, sync_ts FROM issue ORDER BY id LIMIT 3"):
            print("   ", riga)
    finally:
        con.close()


def main() -> None:
    if len(sys.argv) > 1:
        percorsi = [Path(sys.argv[1])]
    else:
        base = Path(__file__).resolve().parent.parent / "data" / "users"
        percorsi = sorted(base.glob("*/libraries/*/comics.db"))
        if not percorsi:
            print(f"Nessun database trovato in {base}")
    for p in percorsi:
        mostra(p)


if __name__ == "__main__":
    main()
