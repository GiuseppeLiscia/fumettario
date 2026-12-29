"""Crea phone/src/base-schema.json: la struttura di un database nuovo, da includere nell'app del telefono.

Uso (dalla cartella backend, con il venv attivo): python export_phone_schema.py
Va rilanciato quando cambiano le tabelle.
"""
import json
import sqlite3
import tempfile
from pathlib import Path

import db
from sync_engine import export_schema

OUT = Path(__file__).resolve().parent.parent / "phone" / "src" / "base-schema.json"

with tempfile.TemporaryDirectory() as folder:
    path = Path(folder) / "comics.db"
    engine = db._make_engine(path)
    db._prepare(engine)
    engine.dispose()
    con = sqlite3.connect(path)
    schema = export_schema(lambda sql: con.execute(sql).fetchall())
    schema["lists"] = con.execute("select kind, name from list_values").fetchall()  # voci iniziali degli elenchi
    con.close()

OUT.write_text(json.dumps(schema, ensure_ascii=False, indent=1), encoding="utf-8")
print(f"Scritto {OUT}: {len(schema['tables'])} tabelle, {len(schema['lists'])} voci")
