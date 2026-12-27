"""Prova della logica di sync_schema con il solo modulo sqlite3 (nessun server, nessuna libreria esterna).
Esegui da backend/:  python test_sync_schema.py"""
import sqlite3
import tempfile
import uuid
from contextlib import contextmanager
from pathlib import Path

import sync_schema as ss

V1_SCHEMA = [
    "CREATE TABLE series (id INTEGER PRIMARY KEY, title VARCHAR NOT NULL, publisher_id INTEGER, start_year INTEGER, notes VARCHAR)",
    "CREATE TABLE issue (id INTEGER PRIMARY KEY, series_id INTEGER NOT NULL, number VARCHAR NOT NULL, title VARCHAR, genres VARCHAR, publisher VARCHAR, cover_url VARCHAR, back_cover_url VARCHAR)",
    "CREATE TABLE copies (id INTEGER PRIMARY KEY, issue_id INTEGER NOT NULL, status VARCHAR NOT NULL, notes VARCHAR, owner VARCHAR)",
    "CREATE TABLE stories (id INTEGER PRIMARY KEY, issue_id INTEGER NOT NULL, position INTEGER, title VARCHAR, updated_at VARCHAR, image_url VARCHAR)",
    "CREATE TABLE loans (id INTEGER PRIMARY KEY, copy_id INTEGER NOT NULL, issue_id INTEGER NOT NULL, borrower VARCHAR NOT NULL, loan_date DATE NOT NULL)",
    "CREATE TABLE saved_filters (id INTEGER PRIMARY KEY, name VARCHAR NOT NULL, definition VARCHAR NOT NULL)",
    "CREATE TABLE creators (id INTEGER PRIMARY KEY, issue_id INTEGER NOT NULL, role VARCHAR NOT NULL, name VARCHAR NOT NULL)",
    "CREATE TABLE characters (id INTEGER PRIMARY KEY, issue_id INTEGER NOT NULL, name VARCHAR NOT NULL)",
    "CREATE TABLE story_creators (id INTEGER PRIMARY KEY, story_id INTEGER NOT NULL, role VARCHAR NOT NULL, name VARCHAR NOT NULL)",
    "CREATE TABLE story_characters (id INTEGER PRIMARY KEY, story_id INTEGER NOT NULL, name VARCHAR NOT NULL)",
    "CREATE TABLE list_values (id INTEGER PRIMARY KEY, kind VARCHAR NOT NULL, name VARCHAR NOT NULL)",
]


class _Result:
    def __init__(self, cur):
        self._cur = cur
        self.returns_rows = cur.description is not None

    def fetchall(self):
        return self._cur.fetchall()


class _Conn:
    def __init__(self, con):
        self.con = con

    def exec_driver_sql(self, sql, params=()):
        return _Result(self.con.execute(sql, params))


class _Url:
    def __init__(self, database):
        self.database = database


class FakeEngine:
    """Imita la parte di motore SQLAlchemy usata da upgrade_engine."""

    def __init__(self, path):
        self.path = str(path)
        self.url = _Url(self.path)

    @contextmanager
    def connect(self):
        con = sqlite3.connect(self.path)
        try:
            yield _Conn(con)
        finally:
            con.close()

    @contextmanager
    def begin(self):
        con = sqlite3.connect(self.path)
        try:
            yield _Conn(con)
            con.commit()
        except BaseException:
            con.rollback()
            raise
        finally:
            con.close()


def make_v1(path):
    con = sqlite3.connect(path)
    for sql in V1_SCHEMA:
        con.execute(sql)
    con.execute("INSERT INTO series (id, title) VALUES (1, 'Dylan Dog'), (2, 'Tex')")
    con.execute("INSERT INTO issue (id, series_id, number, genres, publisher) VALUES (1, 1, '1', 'Horror', 'Bonelli'), (2, 1, '2', 'Horror, Giallo', 'Bonelli'), (3, 2, '1', 'Western', 'Bonelli')")
    con.execute("INSERT INTO copies (id, issue_id, status) VALUES (1, 1, 'owned'), (2, 2, 'owned'), (3, 3, 'wishlist')")
    con.execute("INSERT INTO stories (id, issue_id, position, title, updated_at) VALUES (1, 1, 0, 'Storia', '2026-01-01T10:00:00')")
    con.execute("INSERT INTO loans (id, copy_id, issue_id, borrower, loan_date) VALUES (1, 1, 1, 'Marco', '2026-02-01')")
    con.execute("INSERT INTO creators (issue_id, role, name) VALUES (1, 'Disegnatore', 'Stano'), (1, 'Soggettista', 'Sclavi')")
    con.execute("INSERT INTO characters (issue_id, name) VALUES (1, 'Dylan Dog')")
    con.execute("INSERT INTO story_creators (story_id, role, name) VALUES (1, 'Disegnatore', 'Stano')")
    con.execute("INSERT INTO list_values (kind, name) VALUES ('publisher', 'Bonelli'), ('genre', 'Horror')")
    con.execute("INSERT INTO saved_filters (name, definition) VALUES ('Tutti', '{}')")
    con.commit()
    return con


def q(con, sql, params=()):
    return con.execute(sql, params).fetchall()


def one(con, sql, params=()):
    return q(con, sql, params)[0][0]


def main():
    tmp = Path(tempfile.mkdtemp(prefix="fumettario-sync-"))
    folder = tmp / "libraries" / "Prova"
    folder.mkdir(parents=True)
    path = folder / "comics.db"
    con = make_v1(path)
    con.close()
    engine = FakeEngine(path)
    tests = 0

    # 1. aggiornamento di un database esistente + copia di sicurezza
    ss.upgrade_engine(engine)
    con = sqlite3.connect(path)
    run = lambda sql, params=(): q(con, sql, params)
    backups = list((tmp / "backups" / "Prova").glob("comics_*.db"))
    assert len(backups) == 1, backups
    old = sqlite3.connect(backups[0])
    assert "uuid" not in {r[1] for r in old.execute("PRAGMA table_info(issue)")}  # la copia è quella di prima
    old.close()
    assert ss.is_current(run)
    assert ss.library_id(run) and uuid.UUID(ss.library_id(run)).version == 4
    tests += 1

    # 2. tutti i record esistenti hanno uuid v4 unici e data di modifica
    seen = set()
    for table in (*ss.RECORD_TABLES, *ss.CHILD_TABLES):
        for (u,) in run(f"SELECT uuid FROM {table}"):
            assert u and uuid.UUID(u).version == 4, (table, u)
            assert u not in seen
            seen.add(u)
    for table in (*ss.RECORD_TABLES, ss.LIST_TABLE):
        assert one(con, f"SELECT count(*) FROM {table} WHERE sync_ts IS NULL") == 0, table
    tests += 1

    # 3. seconda esecuzione: nessuna copia in più, nessun cambiamento
    before = run("SELECT uuid, sync_ts FROM issue ORDER BY id")
    con.close()
    ss.upgrade_engine(engine)
    con = sqlite3.connect(path)
    run = lambda sql, params=(): q(con, sql, params)
    assert len(list((tmp / "backups" / "Prova").glob("comics_*.db"))) == 1
    assert run("SELECT uuid, sync_ts FROM issue ORDER BY id") == before
    tests += 1

    # 4. aggiornamento interrotto (marcatore di versione perso): riparte senza cambiare gli uuid esistenti
    run("DELETE FROM sync_meta WHERE key IN ('schema', 'triggers')")
    con.commit()
    lib_before = ss.library_id(run)
    con.close()
    ss.upgrade_engine(engine)
    con = sqlite3.connect(path)
    run = lambda sql, params=(): q(con, sql, params)
    assert ss.is_current(run) and ss.library_id(run) == lib_before
    assert [r[0] for r in run("SELECT uuid FROM issue ORDER BY id")] == [b[0] for b in before]
    tests += 1

    # 5. INSERT grezzo (come list_manager) senza uuid né data
    run("INSERT INTO series (title) VALUES ('Nathan Never')")
    row = run("SELECT uuid, sync_ts FROM series WHERE title = 'Nathan Never'")[0]
    assert uuid.UUID(row[0]).version == 4 and row[1] > 1_700_000_000_000
    tests += 1

    # 6. UPDATE grezzo (rinomina di un genere): la data dell'albo avanza, sempre in crescita
    t0 = one(con, "SELECT sync_ts FROM issue WHERE id = 2")
    run("UPDATE issue SET genres = 'Horror, Noir' WHERE id = 2")
    t1 = one(con, "SELECT sync_ts FROM issue WHERE id = 2")
    run("UPDATE issue SET genres = 'Horror' WHERE id = 2")
    t2 = one(con, "SELECT sync_ts FROM issue WHERE id = 2")
    assert t0 < t1 < t2
    assert one(con, "SELECT sync_ts FROM issue WHERE id = 3") == before[2][1]  # gli altri non cambiano
    tests += 1

    # 7. cancellazioni: finiscono nel registro con tipo e uuid
    copy_uuid = one(con, "SELECT uuid FROM copies WHERE id = 2")
    loan_uuid = one(con, "SELECT uuid FROM loans WHERE id = 1")
    run("DELETE FROM copies WHERE id = 2")
    run("DELETE FROM loans WHERE id = 1")
    stones = dict(run("SELECT uuid, type FROM sync_tombstones"))
    assert stones[copy_uuid] == "copy" and stones[loan_uuid] == "loan"
    tests += 1

    # 8. creatori, personaggi e creatori di storia: spostano la data del genitore, nessun registro
    i0 = one(con, "SELECT sync_ts FROM issue WHERE id = 1")
    run("INSERT INTO creators (issue_id, role, name) VALUES (1, 'Colorista', 'Rossi')")
    i1 = one(con, "SELECT sync_ts FROM issue WHERE id = 1")
    run("UPDATE characters SET name = 'Dylan' WHERE issue_id = 1")
    i2 = one(con, "SELECT sync_ts FROM issue WHERE id = 1")
    run("DELETE FROM creators WHERE name = 'Rossi'")
    i3 = one(con, "SELECT sync_ts FROM issue WHERE id = 1")
    assert i0 < i1 < i2 < i3
    s0 = one(con, "SELECT sync_ts FROM stories WHERE id = 1")
    run("INSERT INTO story_characters (story_id, name) VALUES (1, 'Groucho')")
    assert one(con, "SELECT sync_ts FROM stories WHERE id = 1") > s0
    assert one(con, "SELECT count(*) FROM sync_tombstones WHERE type NOT IN ('copy','loan')") == 0
    assert all(r[0] for r in run("SELECT uuid FROM creators"))
    tests += 1

    # 9. valori di lista: rinomina = cancellazione della vecchia chiave + nuova riga con data
    run("UPDATE list_values SET name = 'Sergio Bonelli Editore' WHERE kind = 'publisher'")
    assert one(con, "SELECT type FROM sync_tombstones WHERE uuid = 'publisher|bonelli'") == "list"
    run("DELETE FROM list_values WHERE kind = 'genre' AND name = 'Horror'")
    assert one(con, "SELECT count(*) FROM sync_tombstones WHERE uuid = 'genre|horror'") == 1
    run("INSERT INTO list_values (kind, name) VALUES ('genre', 'HORROR')")  # lo stesso valore di nuovo
    assert one(con, "SELECT count(*) FROM sync_tombstones WHERE uuid = 'genre|horror'") == 0
    assert one(con, "SELECT sync_ts FROM list_values WHERE kind = 'genre'") > 0
    tests += 1

    # 10. durante l'applicazione di dati remoti i trigger tacciono
    ss.set_applying(run, True)
    stamp = one(con, "SELECT sync_ts FROM issue WHERE id = 3")
    run("UPDATE issue SET title = 'Da remoto' WHERE id = 3")
    run("DELETE FROM copies WHERE id = 3")
    run("INSERT INTO series (title, uuid, sync_ts) VALUES ('Remota', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 5)")
    run("INSERT INTO creators (issue_id, role, name) VALUES (3, 'X', 'Y')")
    ss.set_applying(run, False)
    assert one(con, "SELECT sync_ts FROM issue WHERE id = 3") == stamp
    assert one(con, "SELECT count(*) FROM sync_tombstones WHERE type = 'copy'") == 1  # solo quella locale
    assert run("SELECT uuid, sync_ts FROM series WHERE title = 'Remota'") == [("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", 5)]
    tests += 1

    # 11. eliminare una serie con i suoi albi lascia un registro completo
    run("DELETE FROM series WHERE id = 2")
    assert one(con, "SELECT count(*) FROM sync_tombstones WHERE type = 'series'") == 1
    tests += 1

    con.commit()
    con.close()
    con = sqlite3.connect(path)
    run = lambda sql, params=(): q(con, sql, params)
    # 12. database dello schema 2 (senza impronte delle immagini): le colonne arrivano e le righe con immagini ripartono
    run("INSERT INTO issue (series_id, number, cover_url) VALUES (1, '50', '/api/covers/Dylan Dog/Dylan Dog 50.jpg?v=aaaaaaaa')")
    run("INSERT INTO issue (series_id, number) VALUES (1, '51')")
    con.commit()
    con.execute("ALTER TABLE issue DROP COLUMN cover_hash")
    con.execute("ALTER TABLE issue DROP COLUMN back_cover_hash")
    con.execute("DELETE FROM sync_meta WHERE key = 'schema'")
    con.commit()
    before = dict(run("SELECT number, sync_ts FROM issue WHERE number IN ('50', '51')"))
    con.close()
    ss.upgrade_engine(engine)
    con = sqlite3.connect(path)
    run = lambda sql, params=(): q(con, sql, params)
    after = dict(run("SELECT number, sync_ts FROM issue WHERE number IN ('50', '51')"))
    assert {"cover_hash", "back_cover_hash"} <= {r[1] for r in run("PRAGMA table_info(issue)")}
    assert after["50"] > before["50"] and after["51"] == before["51"]
    tests += 1

    print(f"OK: {tests} prove superate")


if __name__ == "__main__":
    main()
