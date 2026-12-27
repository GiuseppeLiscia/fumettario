"""Prove del motore di sincronizzazione con il solo sqlite3 (due database e una cartella come cloud).
Esegui da backend/:  python test_sync_engine.py"""
import json
import sqlite3
import tempfile
import time
from pathlib import Path

import sync_engine as se
import sync_schema as ss
from test_sync_schema import V1_SCHEMA, make_v1


def nuovo(tmp, nome, con_dati):
    cartella = tmp / nome / "libraries" / "Prova"
    cartella.mkdir(parents=True)
    path = cartella / "comics.db"
    if con_dati:
        make_v1(path).close()
    else:
        con = sqlite3.connect(path)
        for sql in V1_SCHEMA:
            con.execute(sql)
        con.commit()
        con.close()
    engine = se.LocalEngine(path)
    ss.upgrade_engine(engine)
    return engine


def sql(engine, query, params=()):
    with engine.begin() as conn:
        return ss._runner(conn)(query, params)


def digest(engine):
    with engine.connect() as conn:
        return se.content_digest(ss._runner(conn))


def lib_id(engine):
    return sql(engine, "SELECT value FROM sync_meta WHERE key = 'library_id'")[0][0]


def pausa():
    time.sleep(0.01)  # date diverse fra due modifiche


def main():
    tmp = Path(tempfile.mkdtemp(prefix="fumettario-engine-"))
    cloud = se.FolderStorage(tmp / "cloud")
    A = nuovo(tmp, "A", True)
    B = nuovo(tmp, "B", False)
    n = 0

    # 1. primo invio da A e collegamento di B (vuoto) alla stessa libreria
    s = se.sync(A, cloud, "A", name="Prova")
    assert s["pushed"] == 13 and s["applied"] == 0, s
    try:
        se.sync(B, cloud, "B")
        raise AssertionError("B doveva rifiutare senza indicare la libreria")
    except se.SyncError:
        pass
    s = se.sync(B, cloud, "B", adopt=lib_id(A))
    assert s["applied"] == 13 and s["conflicts"] == 0, s
    assert lib_id(B) == lib_id(A)
    assert digest(A) == digest(B)
    assert sql(B, "SELECT count(*) FROM issue")[0][0] == 3
    assert sql(B, "SELECT count(*) FROM creators")[0][0] == 2
    # i riferimenti sono stati ricostruiti con gli id locali di B
    assert sql(B, "SELECT count(*) FROM issue i JOIN series s ON s.id = i.series_id")[0][0] == 3
    assert sql(B, "SELECT count(*) FROM loans l JOIN copies c ON c.id = l.copy_id JOIN issue i ON i.id = l.issue_id")[0][0] == 1
    n += 1

    # 2. nessun eco: un secondo giro non invia né applica nulla
    for eng, dev in ((A, "A"), (B, "B"), (A, "A")):
        s = se.sync(eng, cloud, dev)
        assert s["pushed"] == 0 and s["applied"] == 0, (dev, s)
    n += 1

    # 3. modifica su A (anche dei crediti) che arriva su B
    pausa()
    sql(A, "UPDATE issue SET title = 'Zombie' WHERE id = 1")
    sql(A, "INSERT INTO creators (issue_id, role, name) VALUES (1, 'Colorista', 'Rossi')")
    se.sync(A, cloud, "A")
    s = se.sync(B, cloud, "B")
    assert s["applied"] == 1 and s["pushed"] == 0, s
    assert digest(A) == digest(B)
    assert sql(B, "SELECT count(*) FROM creators WHERE name = 'Rossi'")[0][0] == 1
    n += 1

    # 4. modifica contemporanea dello stesso albo: vince la più recente, la perdente resta nel registro
    sql(A, "UPDATE issue SET title = 'Versione A' WHERE id = 2")
    pausa()
    sql(B, "UPDATE issue SET title = 'Versione B' WHERE title IS NULL AND number = '2'")
    se.sync(A, cloud, "A")
    s = se.sync(B, cloud, "B")
    assert s["conflicts"] == 1 and s["pushed"] >= 1, s
    se.sync(A, cloud, "A")
    assert digest(A) == digest(B)
    assert sql(A, "SELECT title FROM issue WHERE number = '2'")[0][0] == "Versione B"
    assert sql(B, "SELECT kind FROM sync_conflicts") == [("remoto_scartato",)]
    assert sql(A, "SELECT count(*) FROM sync_conflicts")[0][0] == 0
    n += 1

    # 5. cancellazione di una copia (e dei suoi prestiti) su A
    sql(A, "DELETE FROM loans WHERE copy_id = 1")
    sql(A, "DELETE FROM copies WHERE id = 1")
    se.sync(A, cloud, "A")
    s = se.sync(B, cloud, "B")
    assert digest(A) == digest(B)
    assert sql(B, "SELECT count(*) FROM copies")[0][0] == 2 and sql(B, "SELECT count(*) FROM loans")[0][0] == 0
    assert s["pushed"] == 0, s  # le cancellazioni arrivate non rimbalzano
    n += 1

    # 6. stessa serie creata offline su entrambi: si fonde, gli albi seguono
    sql(A, "INSERT INTO series (title) VALUES ('Nathan Never')")
    sql(A, "INSERT INTO issue (series_id, number) SELECT id, '1' FROM series WHERE title = 'Nathan Never'")
    sql(B, "INSERT INTO series (title) VALUES ('nathan never')")
    sql(B, "INSERT INTO issue (series_id, number) SELECT id, '7' FROM series WHERE lower(title) = 'nathan never'")
    for eng, dev in ((A, "A"), (B, "B"), (A, "A"), (B, "B"), (A, "A")):
        se.sync(eng, cloud, dev)
    for eng in (A, B):
        assert sql(eng, "SELECT count(*) FROM series WHERE lower(title) = 'nathan never'")[0][0] == 1
        assert sql(eng, "SELECT count(*) FROM issue i JOIN series s ON s.id = i.series_id WHERE lower(s.title) = 'nathan never'")[0][0] == 2
    assert digest(A) == digest(B)
    n += 1

    # 7. cancellazione remota di una serie mentre qui c'è un albo nuovo: la serie resta
    sql(A, "DELETE FROM creators WHERE issue_id = 3")
    sql(A, "DELETE FROM copies WHERE issue_id = 3")
    sql(A, "DELETE FROM issue WHERE series_id = (SELECT id FROM series WHERE title = 'Tex')")
    sql(A, "DELETE FROM series WHERE title = 'Tex'")
    sql(B, "INSERT INTO issue (series_id, number) SELECT id, '99' FROM series WHERE title = 'Tex'")
    pausa()
    se.sync(A, cloud, "A")
    s = se.sync(B, cloud, "B")
    assert s["refused_deletes"] == 1, s
    for eng, dev in ((A, "A"), (B, "B"), (A, "A")):
        se.sync(eng, cloud, dev)
    assert sql(A, "SELECT count(*) FROM series WHERE title = 'Tex'")[0][0] == 1
    assert sql(A, "SELECT count(*) FROM issue i JOIN series s ON s.id = i.series_id WHERE s.title = 'Tex'")[0][0] == 1
    assert digest(A) == digest(B)
    n += 1

    # 8. rinomina di un valore di lista
    sql(A, "UPDATE list_values SET name = 'Sergio Bonelli Editore' WHERE kind = 'publisher'")
    se.sync(A, cloud, "A")
    se.sync(B, cloud, "B")
    assert sql(B, "SELECT name FROM list_values WHERE kind = 'publisher'") == [("Sergio Bonelli Editore",)]
    assert digest(A) == digest(B)
    n += 1

    # 9. record orfano (prestito di una copia che non esiste): scartato e cancellato ovunque
    with B.begin() as conn:
        ctx = se.Ctx(ss._runner(conn))
        ss.set_applying(ctx.run, True)
        se.apply_batch(ctx, [{"t": "loan", "id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "ts": 9_000_000_000_000,
                              "d": {"borrower": "X", "loan_date": "2026-01-01", "copy": "nessuna", "issue": "nessuno"}}])
        ss.set_applying(ctx.run, False)
        assert ctx.stats["orphans"] == 1
    assert sql(B, "SELECT type FROM sync_tombstones WHERE uuid = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'") == [("loan",)]
    n += 1

    # 10. un altro dispositivo parte da zero e arriva allo stesso contenuto; un segmento riletto non cambia nulla
    C = nuovo(tmp, "C", False)
    se.sync(C, cloud, "C", adopt=lib_id(A))
    assert digest(C) == digest(A)
    assert sql(C, "SELECT count(*) FROM sync_conflicts")[0][0] == 0
    cursore = sql(C, "SELECT value FROM sync_meta WHERE key = 'cursor:A'")[0][0]
    sql(C, "DELETE FROM sync_meta WHERE key = 'cursor:A'")
    s = se.sync(C, cloud, "C")
    assert digest(C) == digest(A) and s["pushed"] == 0, s
    n += 1

    # 11. una copia del database con un altro nome di dispositivo riparte da zero senza danni
    s = se.sync(A, cloud, "A2")
    assert digest(A) == digest(B)
    n += 1

    # 12. caratteri speciali nei testi (U+2028, U+0085, tabulazione verticale) non rompono i segmenti
    strano = "Riga\u2028due\x85tre\x0bquattro \u00e8 \u201cvirgolette\u201d \U0001F4DA"
    sql(A, "UPDATE issue SET title = ? WHERE number = '1' AND series_id = (SELECT id FROM series WHERE title = 'Dylan Dog')", (strano,))
    se.sync(A, cloud, "A")
    se.sync(B, cloud, "B")
    assert sql(B, "SELECT title FROM issue WHERE title = ?", (strano,)) == [(strano,)]
    assert digest(A) == digest(B)
    n += 1

    # 13. cambio di cloud: i contatori valevano per l'altro cloud, quindi si rimanda tutto
    cloud2 = se.FolderStorage(tmp / "cloud2")
    s = se.sync(A, cloud2, "A", name="Prova")
    assert s["full_resync"] and s["pushed"] >= 20, s
    D = nuovo(tmp, "D", False)
    se.sync(D, cloud2, "D", adopt=lib_id(A))
    assert digest(D) == digest(A)
    s = se.sync(A, cloud2, "A")
    assert not s["full_resync"] and s["pushed"] == 0, s
    # ... e ancora: cloud svuotato, libreria creata da una versione precedente (senza cloud_id)
    import shutil
    shutil.rmtree(tmp / "cloud2")
    s = se.sync(A, cloud2, "A")
    assert s["full_resync"] and s["pushed"] >= 20, s
    info_path = f"{se.ROOT}/{lib_id(A)}/library.json"
    info = json.loads(cloud2.read(info_path))
    del info["cloud_id"]
    cloud2.write(info_path, json.dumps(info).encode("utf-8"))
    s = se.sync(A, cloud2, "A")
    assert s["full_resync"], s
    assert json.loads(cloud2.read(info_path))["cloud_id"]
    n += 1

    # 14. numerazione dei segmenti: all'inizio può partire da un numero qualsiasi, dopo non si salta nulla
    cloud3 = se.FolderStorage(tmp / "cloud3")
    se.sync(A, cloud3, "A", name="Prova")
    cartella_a = tmp / "cloud3" / se.ROOT / lib_id(A) / "devices" / "A"
    (cartella_a / "seg-000001.jsonl.gz").rename(cartella_a / "seg-000005.jsonl.gz")
    E = nuovo(tmp, "E", False)
    se.sync(E, cloud3, "E", adopt=lib_id(A))
    assert digest(E) == digest(A)
    sql(A, "UPDATE issue SET title = 'Dopo il salto' WHERE number = '99' AND series_id = (SELECT id FROM series WHERE title = 'Tex')")
    se.sync(A, cloud3, "A")  # il segmento nuovo continua dopo il numero massimo esistente
    assert sorted(p.name for p in cartella_a.iterdir())[-1] == "seg-000006.jsonl.gz"
    se.sync(E, cloud3, "E")
    assert digest(E) == digest(A)
    sql(A, "UPDATE issue SET title = 'Ancora' WHERE number = '99' AND series_id = (SELECT id FROM series WHERE title = 'Tex')")
    se.sync(A, cloud3, "A")
    (cartella_a / "seg-000007.jsonl.gz").rename(cartella_a / "seg-000009.jsonl.gz")  # buco vero
    try:
        se.sync(E, cloud3, "E")
        raise AssertionError("un buco nella numerazione doveva fermare la sincronizzazione")
    except se.SyncError:
        pass
    n += 1

    # 15. i valori di lista predefiniti di una libreria nuova non vengono rimandati
    cloud5 = se.FolderStorage(tmp / "cloud5")
    A5 = nuovo(tmp, "A5", True)
    B5 = nuovo(tmp, "B5", False)
    sql(B5, "INSERT INTO list_values (kind, name) VALUES ('publisher', 'Bonelli'), ('genre', 'Horror')")
    se.sync(A5, cloud5, "A5", name="Prova")
    s = se.sync(B5, cloud5, "B5", adopt=lib_id(A5))
    assert s["pushed"] == 0 and s["ignored"] >= 2, s
    assert digest(A5) == digest(B5)
    n += 1

    # 16. seconda libreria nello stesso cloud: serve dirlo (NEW_LIBRARY), poi le due convivono; data dell'ultima sincronizzazione
    cloud6 = se.FolderStorage(tmp / "cloud6")
    A6 = nuovo(tmp, "A6", True)
    G6 = nuovo(tmp, "G6", True)
    se.sync(A6, cloud6, "A6", name="Prima")
    try:
        se.sync(G6, cloud6, "G6", name="Seconda")
        raise AssertionError("senza indicare cosa fare doveva fermarsi")
    except se.SyncError:
        pass
    s = se.sync(G6, cloud6, "G6", adopt=se.NEW_LIBRARY, name="Seconda")
    assert s["pushed"] >= 13 and len(cloud6.list_dirs(se.ROOT)) == 2, s
    s = se.sync(G6, cloud6, "G6")  # da qui in poi non serve più indicare nulla
    assert s["pushed"] == 0 and not s["full_resync"], s
    ultima = int(sql(G6, "SELECT value FROM sync_meta WHERE key = 'last_sync'")[0][0])
    assert abs(ultima - int(time.time() * 1000)) < 60_000
    n += 1

    # 17. un database nuovo con lo stesso nome di dispositivo di uno già nel cloud (ripristino) rilegge anche i segmenti «propri»
    cloud7 = se.FolderStorage(tmp / "cloud7")
    A7 = nuovo(tmp, "A7", True)
    se.sync(A7, cloud7, "A7", name="Prova")
    sql(A7, "UPDATE issue SET title = 'Seconda' WHERE number = '2'")
    se.sync(A7, cloud7, "A7")
    R7 = nuovo(tmp, "R7", False)
    s = se.sync(R7, cloud7, "A7", adopt=lib_id(A7))
    assert s["applied"] >= 13 and s["pulled_segments"] == 2, s
    assert digest(R7) == digest(A7)
    s = se.sync(R7, cloud7, "A7")
    assert s["pulled_segments"] == 0 and s["pushed"] == 0, s
    n += 1

    # 18. la struttura delle tabelle viaggia nel cloud (per creare il database del telefono) e non viene riscritta senza motivo
    cloud8 = se.FolderStorage(tmp / "cloud8")
    A8 = nuovo(tmp, "A8", True)
    se.sync(A8, cloud8, "A8", name="Prova")
    schema_path = f"{se.ROOT}/{lib_id(A8)}/schema.json"
    schema = json.loads(cloud8.read(schema_path))
    nomi = {t_["name"] for t_ in schema["tables"]}
    assert {"series", "issue", "copies", "stories", "loans", "list_values", "creators"} <= nomi, nomi
    assert not any(n.startswith(("sync_", "sqlite_")) for n in nomi)
    assert all("uuid" in t_["sql"] and "CREATE TABLE" in t_["sql"] for t_ in schema["tables"] if t_["name"] == "issue")
    assert not any(i["name"].startswith("ux_") for i in schema["indexes"])
    scritture = []
    originale = cloud8.write
    cloud8.write = lambda path, data: (scritture.append(path), originale(path, data))[1]
    se.sync(A8, cloud8, "A8")
    assert schema_path not in scritture, scritture
    n += 1

    print(f"OK: {n} prove superate")


if __name__ == "__main__":
    main()
