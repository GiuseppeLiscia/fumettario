"""Struttura per la sincronizzazione: UUID, date di modifica e cancellazioni registrate.

Tutto si appoggia a colonne e trigger di SQLite, senza toccare i modelli SQLModel né i router:
- ogni record sincronizzato ha una colonna uuid (assegnata anche dagli INSERT grezzi);
- serie, albi, copie, storie, prestiti, filtri salvati e valori di lista hanno sync_ts
  (millisecondi UTC, sempre crescente per riga), aggiornata da trigger anche per gli UPDATE grezzi
  di list_manager;
- ogni DELETE finisce in sync_tombstones;
- creatori e personaggi (di albi e storie) non si sincronizzano da soli: una loro modifica
  aggiorna la data dell'albo o della storia a cui appartengono;
- sync_ctl.applying = 1 spegne i trigger mentre il motore di sincronizzazione applica dati remoti.
Ogni passo è ripetibile: se l'aggiornamento si interrompe, alla prossima apertura riparte.
"""
import sqlite3
import uuid
from pathlib import Path

import backup

SCHEMA_VERSION = "3"
TRIGGER_VERSION = "1"

NOW_MS = "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)"
NEW_UUID = (
    "lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2)"
    " || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2)"
    " || '-' || hex(randomblob(6)))"
)
NOT_APPLYING = "(SELECT applying FROM sync_ctl) = 0"
NEXT_TS = f"max({NOW_MS}, COALESCE(sync_ts, 0) + 1)"  # sempre maggiore del valore precedente

# tabella -> tipo di record nel registro delle cancellazioni
RECORD_TABLES = {
    "series": "series",
    "issue": "issue",
    "copies": "copy",
    "stories": "story",
    "loans": "loan",
    "saved_filters": "saved_filter",
}
# tabella -> (tabella genitore, colonna che la collega al genitore)
CHILD_TABLES = {
    "creators": ("issue", "issue_id"),
    "characters": ("issue", "issue_id"),
    "story_creators": ("stories", "story_id"),
    "story_characters": ("stories", "story_id"),
}
LIST_TABLE = "list_values"  # nessun uuid: l'identificatore è «tipo|nome in minuscolo»
# impronta (SHA-256 + estensione) dell'immagine locale: le copertine si sincronizzano per contenuto, non per nome
IMAGE_HASH_COLUMNS = {
    "issue": [("cover_hash", "cover_url"), ("back_cover_hash", "back_cover_url")],
    "stories": [("image_hash", "image_url")],
}


# ---------- Utilità ----------

def _tables(run) -> set:
    return {r[0] for r in run("SELECT name FROM sqlite_master WHERE type = 'table'")}


def _columns(run, table) -> set:
    return {r[1] for r in run(f"PRAGMA table_info({table})")}


def get_meta(run, key):
    if "sync_meta" not in _tables(run):
        return None
    rows = run("SELECT value FROM sync_meta WHERE key = ?", (key,))
    return rows[0][0] if rows else None


def library_id(run) -> str:
    return get_meta(run, "library_id")


def set_applying(run, on: bool) -> None:
    """Il motore di sincronizzazione lo accende dentro la propria transazione e lo spegne prima del commit."""
    run("UPDATE sync_ctl SET applying = ?", (1 if on else 0,))


def is_current(run) -> bool:
    return (
        get_meta(run, "schema") == SCHEMA_VERSION
        and get_meta(run, "triggers") == TRIGGER_VERSION
    )


# ---------- Trigger ----------

def _record_triggers(table: str, kind: str) -> list:
    return [
        f"""CREATE TRIGGER sync_{table}_ai AFTER INSERT ON {table}
        WHEN NEW.uuid IS NULL OR NEW.sync_ts IS NULL
        BEGIN
          UPDATE {table} SET uuid = COALESCE(uuid, {NEW_UUID}), sync_ts = COALESCE(sync_ts, {NOW_MS})
          WHERE rowid = NEW.rowid;
        END""",
        f"""CREATE TRIGGER sync_{table}_au AFTER UPDATE ON {table}
        WHEN NEW.sync_ts IS OLD.sync_ts AND {NOT_APPLYING}
        BEGIN
          UPDATE {table} SET sync_ts = {NEXT_TS} WHERE rowid = NEW.rowid;
        END""",
        f"""CREATE TRIGGER sync_{table}_ad AFTER DELETE ON {table}
        WHEN OLD.uuid IS NOT NULL AND {NOT_APPLYING}
        BEGIN
          INSERT OR REPLACE INTO sync_tombstones (uuid, type, ts) VALUES (OLD.uuid, '{kind}', {NOW_MS});
        END""",
    ]


def _child_triggers(table: str, parent: str, fk: str) -> list:
    bump = f"UPDATE {parent} SET sync_ts = {NEXT_TS} WHERE id = {{row}}.{fk};"
    return [
        f"""CREATE TRIGGER sync_{table}_ai AFTER INSERT ON {table}
        WHEN NEW.uuid IS NULL
        BEGIN
          UPDATE {table} SET uuid = {NEW_UUID} WHERE rowid = NEW.rowid;
        END""",
        f"""CREATE TRIGGER sync_{table}_bi AFTER INSERT ON {table}
        WHEN {NOT_APPLYING}
        BEGIN
          {bump.format(row="NEW")}
        END""",
        f"""CREATE TRIGGER sync_{table}_bu AFTER UPDATE ON {table}
        WHEN {NOT_APPLYING}
        BEGIN
          {bump.format(row="NEW")}
        END""",
        f"""CREATE TRIGGER sync_{table}_bd AFTER DELETE ON {table}
        WHEN {NOT_APPLYING}
        BEGIN
          {bump.format(row="OLD")}
        END""",
    ]


def _list_triggers() -> list:
    t = LIST_TABLE
    new_key = "NEW.kind || '|' || lower(NEW.name)"
    old_key = "OLD.kind || '|' || lower(OLD.name)"
    return [
        f"""CREATE TRIGGER sync_{t}_ai AFTER INSERT ON {t}
        WHEN NEW.sync_ts IS NULL
        BEGIN
          UPDATE {t} SET sync_ts = {NOW_MS} WHERE rowid = NEW.rowid;
        END""",
        f"""CREATE TRIGGER sync_{t}_ak AFTER INSERT ON {t}
        WHEN {NOT_APPLYING}
        BEGIN
          DELETE FROM sync_tombstones WHERE uuid = {new_key};
        END""",
        f"""CREATE TRIGGER sync_{t}_au AFTER UPDATE ON {t}
        WHEN NEW.sync_ts IS OLD.sync_ts AND {NOT_APPLYING}
        BEGIN
          UPDATE {t} SET sync_ts = {NEXT_TS} WHERE rowid = NEW.rowid;
        END""",
        f"""CREATE TRIGGER sync_{t}_ako AFTER UPDATE ON {t}
        WHEN (OLD.kind != NEW.kind OR lower(OLD.name) != lower(NEW.name)) AND {NOT_APPLYING}
        BEGIN
          INSERT OR REPLACE INTO sync_tombstones (uuid, type, ts) VALUES ({old_key}, 'list', {NOW_MS});
          DELETE FROM sync_tombstones WHERE uuid = {new_key};
        END""",
        f"""CREATE TRIGGER sync_{t}_ad AFTER DELETE ON {t}
        WHEN {NOT_APPLYING}
        BEGIN
          INSERT OR REPLACE INTO sync_tombstones (uuid, type, ts) VALUES ({old_key}, 'list', {NOW_MS});
        END""",
    ]


# ---------- Aggiornamento dello schema ----------

def upgrade(run) -> None:
    """Porta un database allo schema di sincronizzazione (idempotente)."""
    run("CREATE TABLE IF NOT EXISTS sync_meta (key TEXT PRIMARY KEY, value TEXT)")
    run("CREATE TABLE IF NOT EXISTS sync_ctl (applying INTEGER NOT NULL DEFAULT 0)")
    run("INSERT INTO sync_ctl (applying) SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM sync_ctl)")
    run(
        "CREATE TABLE IF NOT EXISTS sync_tombstones "
        "(uuid TEXT PRIMARY KEY, type TEXT NOT NULL, ts INTEGER NOT NULL)"
    )

    # prima di toccare i dati si tolgono i trigger vecchi, così il riempimento non li fa scattare
    for (name,) in run("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'sync!_%' ESCAPE '!'"):
        run(f"DROP TRIGGER IF EXISTS {name}")

    present = _tables(run)
    with_uuid = [t for t in (*RECORD_TABLES, *CHILD_TABLES) if t in present]
    with_ts = [t for t in (*RECORD_TABLES, LIST_TABLE) if t in present]

    for table in with_uuid:
        if "uuid" not in _columns(run, table):
            run(f"ALTER TABLE {table} ADD COLUMN uuid TEXT")
        run(f"UPDATE {table} SET uuid = {NEW_UUID} WHERE uuid IS NULL")
        run(f"CREATE UNIQUE INDEX IF NOT EXISTS ux_{table}_uuid ON {table} (uuid)")
    for table in with_ts:
        if "sync_ts" not in _columns(run, table):
            run(f"ALTER TABLE {table} ADD COLUMN sync_ts INTEGER")
        run(f"UPDATE {table} SET sync_ts = {NOW_MS} WHERE sync_ts IS NULL")

    # colonne dell'impronta delle immagini; chi ha già immagini viene segnato come modificato per farle partire
    for table, pairs in IMAGE_HASH_COLUMNS.items():
        if table not in present:
            continue
        have = _columns(run, table)
        for hash_col, url_col in pairs:
            if hash_col not in have:
                run(f"ALTER TABLE {table} ADD COLUMN {hash_col} TEXT")
                if url_col in have:
                    run(f"UPDATE {table} SET sync_ts = max({NOW_MS}, COALESCE(sync_ts, 0) + 1) WHERE {url_col} IS NOT NULL")

    for table, kind in RECORD_TABLES.items():
        if table in present:
            for sql in _record_triggers(table, kind):
                run(sql)
    for table, (parent, fk) in CHILD_TABLES.items():
        if table in present and parent in present:
            for sql in _child_triggers(table, parent, fk):
                run(sql)
    if LIST_TABLE in present:
        for sql in _list_triggers():
            run(sql)

    run("INSERT OR IGNORE INTO sync_meta (key, value) VALUES ('library_id', ?)", (str(uuid.uuid4()),))
    run("INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('triggers', ?)", (TRIGGER_VERSION,))
    run("INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('schema', ?)", (SCHEMA_VERSION,))  # per ultimo


def _runner(conn):
    def run(sql, params=()):
        result = conn.exec_driver_sql(sql, tuple(params))
        return result.fetchall() if result.returns_rows else []
    return run


def _backup_before_upgrade(path) -> None:
    """Copia di sicurezza di un database che ha già dei dati, prima della prima trasformazione."""
    if not path or not Path(path).is_file():
        return
    try:
        con = sqlite3.connect(str(path))
        try:
            count = con.execute("SELECT count(*) FROM issue").fetchone()[0]
        finally:
            con.close()
    except sqlite3.Error:
        return
    if not count:
        return
    data_dir, name = backup.locate(path)
    keep = backup.load_settings(data_dir)["backup_keep"]
    backup.create_backup(path, backup.backups_dir(data_dir, name), keep)


def upgrade_engine(engine) -> None:
    """Chiamata da db._prepare a ogni apertura di un database: non fa nulla se è già aggiornato."""
    with engine.connect() as conn:
        if is_current(_runner(conn)):
            return
    _backup_before_upgrade(engine.url.database)
    with engine.begin() as conn:
        upgrade(_runner(conn))
