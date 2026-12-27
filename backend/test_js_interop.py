"""Il motore JavaScript e quello Python si scambiano i dati attraverso la stessa cartella del cloud.
Serve Node 22.13 o più recente (usa node:sqlite). Esegui da backend/:  python test_js_interop.py
Il database del lato JavaScript è un normale file SQLite: l'impronta del contenuto la calcola sempre Python,
così il confronto dice se i due motori vedono gli stessi dati."""
import base64
import json
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

import sync_engine as se
import sync_schema as ss
from test_sync_engine import digest, lib_id, nuovo, sql

CLI = Path(__file__).parent / "js_interop" / "cli.mjs"


def node(*args):
    done = subprocess.run(["node", "--no-warnings", str(CLI), *map(str, args)], capture_output=True, text=True,
                          encoding="utf-8", timeout=120)  # Node scrive in UTF-8; su Windows la codifica predefinita è un'altra
    assert done.returncode == 0, f"node {args[0]}: {done.stderr}"
    return done.stdout.strip()


def js_sync(db, cloud, device, adopt=None, name=None):
    args = ["sync", "--db", db, "--cloud", cloud, "--device", device]
    if adopt:
        args += ["--adopt", adopt]
    if name:
        args += ["--name", name]
    return json.loads(node(*args))


def js_sql(db, query):
    # l'SQL viaggia in base64 (solo ASCII): così i caratteri speciali non dipendono dalla codifica della riga di comando
    codificato = base64.b64encode(query.encode("utf-8")).decode("ascii")
    return json.loads(node("sql", "--db", db, "--sqlb64", codificato))


def js_digest(db):
    """Impronta calcolata dal motore Python sul database creato dal motore JavaScript."""
    engine = se.LocalEngine(db)
    with engine.connect() as conn:
        return se.content_digest(ss._runner(conn))


def main():
    assert shutil.which("node"), "Node non trovato"
    prova = subprocess.run(["node", "--no-warnings", "-e", "require('node:sqlite')"], capture_output=True, text=True,
                           encoding="utf-8", errors="replace")
    if prova.returncode != 0:
        print("Prova saltata: serve Node 22.13 o più recente (node:sqlite). Versione trovata:",
              subprocess.run(["node", "--version"], capture_output=True, text=True, encoding="utf-8").stdout.strip())
        return
    tmp = Path(tempfile.mkdtemp(prefix="fumettario-js-"))
    cloud_dir = tmp / "cloud"
    cloud = se.FolderStorage(cloud_dir)
    A = nuovo(tmp, "A", True)
    n = 0

    # 1. il computer (Python) pubblica; un database nuovo del telefono (JavaScript) lo riceve e vede gli stessi dati
    se.sync(A, cloud, "PC", name="Prova")
    lib = lib_id(A)
    J = str(tmp / "telefono.db")
    assert json.loads(node("init", "--db", J, "--cloud", cloud_dir, "--library", lib))["tables"] >= 10
    s = js_sync(J, cloud_dir, "TEL", adopt=lib)
    assert s["applied"] == 13 and s["conflicts"] == 0 and s["pushed"] == 0 and s["full_resync"], s
    assert js_digest(J) == digest(A)
    assert js_sql(J, "SELECT count(*) FROM issue") == [[3]]
    n += 1

    # 2. nessun rimbalzo: un secondo giro non cambia nulla, da entrambi i lati
    assert js_sync(J, cloud_dir, "TEL")["applied"] == 0
    s = se.sync(A, cloud, "PC")
    assert s["pushed"] == 0 and s["applied"] == 0, s
    n += 1

    # 3. modifiche fatte sul telefono (SQL grezzo: i trigger creati da JavaScript le registrano) arrivano al computer
    js_sql(J, "UPDATE issue SET title = 'Dal telefono' WHERE number = '2'")
    js_sql(J, "INSERT INTO creators (issue_id, role, name) SELECT id, 'Colorista', 'Bianchi' FROM issue WHERE number = '2'")
    js_sql(J, "DELETE FROM copies WHERE status = 'wishlist'")
    js_sql(J, "INSERT INTO series (title) VALUES ('Zagor')")
    js_sql(J, "INSERT INTO issue (series_id, number) SELECT id, '1' FROM series WHERE title = 'Zagor'")
    js_sql(J, "UPDATE list_values SET name = 'Sergio Bonelli Editore' WHERE kind = 'publisher'")
    s = js_sync(J, cloud_dir, "TEL")
    assert s["pushed"] >= 6 and not s["full_resync"], s
    se.sync(A, cloud, "PC")
    assert digest(A) == js_digest(J)
    assert sql(A, "SELECT title FROM issue WHERE number = '2'")[0][0] == "Dal telefono"
    assert sql(A, "SELECT count(*) FROM copies WHERE status = 'wishlist'")[0][0] == 0
    n += 1

    # 4. e viceversa: modifiche del computer arrivano al telefono
    sql(A, "UPDATE issue SET genres = 'Noir' WHERE number = '1' AND series_id = (SELECT id FROM series WHERE title = 'Dylan Dog')")
    sql(A, "INSERT INTO characters (issue_id, name) SELECT id, 'Bloch' FROM issue WHERE number = '1' AND series_id = (SELECT id FROM series WHERE title = 'Dylan Dog')")
    se.sync(A, cloud, "PC")
    s = js_sync(J, cloud_dir, "TEL")
    assert s["applied"] == 1 and s["pushed"] == 0, s
    assert js_digest(J) == digest(A)
    n += 1

    # 5. modifica contemporanea dello stesso albo: vince la più recente su entrambi i lati
    sql(A, "UPDATE issue SET title = 'Versione PC' WHERE number = '2'")
    time.sleep(0.02)
    js_sql(J, "UPDATE issue SET title = 'Versione telefono' WHERE number = '2'")
    se.sync(A, cloud, "PC")
    s = js_sync(J, cloud_dir, "TEL")
    assert s["conflicts"] == 1 and s["pushed"] == 1, s
    se.sync(A, cloud, "PC")
    assert sql(A, "SELECT title FROM issue WHERE number = '2'")[0][0] == "Versione telefono"
    assert digest(A) == js_digest(J)
    assert js_sql(J, "SELECT kind FROM sync_conflicts") == [["remoto_scartato"]]
    n += 1

    # 6. la stessa serie creata offline sui due lati si fonde nello stesso modo (sopravvive l'UUID minore)
    sql(A, "INSERT INTO series (title) VALUES ('Nathan Never')")
    sql(A, "INSERT INTO issue (series_id, number) SELECT id, '1' FROM series WHERE title = 'Nathan Never'")
    js_sql(J, "INSERT INTO series (title) VALUES ('nathan never')")
    js_sql(J, "INSERT INTO issue (series_id, number) SELECT id, '7' FROM series WHERE lower(title) = 'nathan never'")
    for turno in ("PC", "TEL", "PC", "TEL", "PC"):
        if turno == "PC":
            se.sync(A, cloud, "PC")
        else:
            js_sync(J, cloud_dir, "TEL")
    for query in ("SELECT count(*) FROM series WHERE lower(title) = 'nathan never'",
                  "SELECT count(*) FROM issue i JOIN series s ON s.id = i.series_id WHERE lower(s.title) = 'nathan never'"):
        assert sql(A, query)[0][0] == js_sql(J, query)[0][0] and sql(A, query)[0][0] in (1, 2)
    assert digest(A) == js_digest(J)
    n += 1

    # 7. testi con caratteri speciali (U+2028, U+0085, emoji) in entrambe le direzioni
    strano = "Riga\u2028due\x85tre \u00e8 \u201cvirgolette\u201d \U0001F4DA"
    sql(A, "UPDATE issue SET title = ? WHERE number = '2'", (strano,))
    se.sync(A, cloud, "PC")
    js_sync(J, cloud_dir, "TEL")
    assert js_sql(J, "SELECT title FROM issue WHERE number = '2'") == [[strano]]
    strano2 = "Dal JS \u2028 \U0001F680 \u00e0"
    js_sql(J, "UPDATE issue SET title = '" + strano2 + "' WHERE number = '1' AND series_id = (SELECT id FROM series WHERE title = 'Zagor')")
    js_sync(J, cloud_dir, "TEL")
    se.sync(A, cloud, "PC")
    assert sql(A, "SELECT title FROM issue WHERE number = '1' AND series_id = (SELECT id FROM series WHERE title = 'Zagor')")[0][0] == strano2
    assert digest(A) == js_digest(J)
    n += 1

    # 8. cancellazione di un albo con le sue copie e il suo prestito, fatta dal telefono
    js_sql(J, "DELETE FROM loans")
    js_sql(J, "DELETE FROM copies WHERE issue_id = (SELECT id FROM issue WHERE number = '1' AND series_id = (SELECT id FROM series WHERE title = 'Dylan Dog'))")
    js_sql(J, "DELETE FROM creators WHERE issue_id = (SELECT id FROM issue WHERE number = '1' AND series_id = (SELECT id FROM series WHERE title = 'Dylan Dog'))")
    js_sql(J, "DELETE FROM characters WHERE issue_id = (SELECT id FROM issue WHERE number = '1' AND series_id = (SELECT id FROM series WHERE title = 'Dylan Dog'))")
    js_sql(J, "DELETE FROM stories WHERE issue_id = (SELECT id FROM issue WHERE number = '1' AND series_id = (SELECT id FROM series WHERE title = 'Dylan Dog'))")
    js_sql(J, "DELETE FROM issue WHERE number = '1' AND series_id = (SELECT id FROM series WHERE title = 'Dylan Dog')")
    js_sync(J, cloud_dir, "TEL")
    se.sync(A, cloud, "PC")
    assert sql(A, "SELECT count(*) FROM issue WHERE number = '1' AND series_id = (SELECT id FROM series WHERE title = 'Dylan Dog')")[0][0] == 0
    assert digest(A) == js_digest(J)
    n += 1

    # 9. ancora un giro: tutto a zero
    assert js_sync(J, cloud_dir, "TEL")["pushed"] == 0
    assert se.sync(A, cloud, "PC")["pushed"] == 0
    n += 1

    # 10. archivio grande: un database nuovo del telefono lo riceve con pochissime chiamate al database
    # (sul telefono ogni chiamata costa alcuni millisecondi), e l'impronta coincide
    G = nuovo(tmp, "G", True)
    cloud_g = se.FolderStorage(tmp / "cloud_g")
    with G.begin() as conn:
        run = ss._runner(conn)
        for k in range(20):
            run("INSERT INTO series (title) VALUES (?)", (f"Serie {k}",))
        for k in range(400):
            run("INSERT INTO issue (series_id, number, title, genres, cover_url) SELECT id, ?, ?, 'Horror', ? FROM series WHERE title = ?",
                (str(k), f"Albo {k}", "https://esempio.it/c.jpg" if k % 7 == 0 else None, f"Serie {k % 20}"))
        run("INSERT INTO copies (issue_id, status) SELECT id, 'owned' FROM issue")
        run("INSERT INTO copies (issue_id, status) SELECT id, 'wishlist' FROM issue WHERE number % 5 = 0")
        for ruolo in ("Soggetto", "Disegni", "Colori", "Copertina", "Testi"):
            run("INSERT INTO creators (issue_id, role, name) SELECT id, ?, 'Autore ' || number FROM issue", (ruolo,))
        run("INSERT INTO characters (issue_id, name) SELECT id, 'Personaggio ' || number FROM issue")
        run("INSERT INTO stories (issue_id, position, title) SELECT id, 0, 'Storia ' || number FROM issue")
        run("INSERT INTO story_creators (story_id, role, name) SELECT id, 'Disegni', 'Disegnatore ' || position FROM stories")
        run("INSERT INTO loans (copy_id, issue_id, borrower, loan_date) SELECT id, issue_id, 'Marco', '2026-01-01' FROM copies WHERE id % 50 = 0")
        for k in range(30):
            run("INSERT INTO list_values (kind, name) VALUES ('genre', ?)", (f"Genere {k}",))
    sql(G, "DELETE FROM copies WHERE status = 'wishlist' AND id % 2 = 0 AND id NOT IN (SELECT copy_id FROM loans)")  # cancellazioni mai viste dal telefono
    se.sync(G, cloud_g, "PC", name="Grande")
    lib_g = lib_id(G)
    J2 = str(tmp / "telefono2.db")
    node("init", "--db", J2, "--cloud", tmp / "cloud_g", "--library", lib_g)
    s = js_sync(J2, tmp / "cloud_g", "TEL", adopt=lib_g)
    assert s["applied"] > 1000 and s["conflicts"] == 0 and s["orphans"] == 0, s
    assert s["bridge_calls"] < 120, s  # senza l'applicazione veloce sarebbero decine di migliaia
    assert s["bridge_batches"] >= 1
    assert js_digest(J2) == digest(G)
    n += 1

    # 11. modifiche successive su righe già presenti (percorso lento), con un record orfano e una serie omonima
    sql(G, "UPDATE issue SET title = 'Cambiato' WHERE number = '10' AND series_id = (SELECT id FROM series WHERE title = 'Serie 10')")
    sql(G, "INSERT INTO series (title) VALUES ('Nuova serie')")
    sql(G, "INSERT INTO issue (series_id, number) SELECT id, '1' FROM series WHERE title = 'Nuova serie'")
    js_sql(J2, "INSERT INTO series (title) VALUES ('nuova SERIE')")
    js_sql(J2, "INSERT INTO issue (series_id, number) SELECT id, '9' FROM series WHERE lower(title) = 'nuova serie'")
    orfano = {"t": "loan", "id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "ts": 9_000_000_000_000,
              "d": {"borrower": "X", "loan_date": "2026-01-01", "copy": "nessuna", "issue": "nessuno"}}
    cloud_g.write(f"{se.ROOT}/{lib_g}/devices/ZZ/seg-000001.jsonl.gz", se._encode([orfano]))
    for turno in ("PC", "TEL", "PC", "TEL"):
        if turno == "PC":
            se.sync(G, cloud_g, "PC")
        else:
            s = js_sync(J2, tmp / "cloud_g", "TEL")
    assert js_digest(J2) == digest(G)
    assert js_sql(J2, "SELECT count(*) FROM series WHERE lower(title) = 'nuova serie'") == [[1]]
    assert js_sql(J2, "SELECT type FROM sync_tombstones WHERE uuid = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'") == [["loan"]]
    n += 1

    print(f"OK: {n} prove superate")


if __name__ == "__main__":
    main()
