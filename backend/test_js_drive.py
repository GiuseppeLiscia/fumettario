"""Ciò che il motore JavaScript carica su (finto) Google Drive lo legge il motore Python.
Serve Node 22.13 o più recente. Esegui da backend/:  python test_js_drive.py"""
import json
import shutil
import subprocess
import tempfile
from pathlib import Path

import sync_engine as se
import sync_schema as ss
from test_sync_engine import nuovo, sql

TEST = Path(__file__).parent / "js_interop" / "test_drive.mjs"


def main():
    assert shutil.which("node"), "Node non trovato"
    tmp = Path(tempfile.mkdtemp(prefix="fumettario-jsdrive-"))
    dump, db = tmp / "drive", tmp / "a.db"
    done = subprocess.run(["node", "--no-warnings", str(TEST), "--dump", str(dump), "--db", str(db)],
                          capture_output=True, text=True, encoding="utf-8", timeout=300)
    if "node:sqlite" in done.stderr and done.returncode != 0:
        print("Prova saltata: serve Node 22.13 o più recente (node:sqlite).")
        return
    assert done.returncode == 0, done.stderr
    assert "prove superate" in done.stdout, done.stdout
    library = json.loads(done.stdout.splitlines()[0])["library"]

    # il motore Python si collega alla libreria che JavaScript ha caricato su Drive e vede gli stessi dati
    P = nuovo(tmp, "P", False)
    s = se.sync(P, se.FolderStorage(dump), "PC", adopt=library)
    assert s["applied"] >= 9 and s["conflicts"] == 0, s
    with se.LocalEngine(db).connect() as conn:
        js_digest = se.content_digest(ss._runner(conn))
    with P.connect() as conn:
        assert se.content_digest(ss._runner(conn)) == js_digest
    assert sql(P, "SELECT count(*) FROM issue")[0][0] == 3
    print("OK: 1 prova superata")


if __name__ == "__main__":
    main()
