"""Prove della sincronizzazione delle immagini (copertine, retro, immagini delle storie) con il solo sqlite3.
Esegui da backend/:  python test_sync_images.py"""
import hashlib
import io
import tempfile
from pathlib import Path
from urllib.parse import quote

import sync_engine as se
from test_sync_engine import digest, lib_id, nuovo, sql


def jpeg(seed, size=(120, 180)):
    """JPEG vero se c'è Pillow, altrimenti byte con la firma JPEG."""
    if se.Image is not None:
        im = se.Image.new("RGB", size, (seed * 40 % 255, 90, 160))
        out = io.BytesIO()
        im.save(out, "JPEG")
        return out.getvalue()
    return b"\xff\xd8\xff\xe0" + bytes([seed]) * 500


def metti_copertina(engine, cartella, tabella, rid, colonna, rel, data, kind="cover"):
    """Scrive il file e l'URL come fa l'app (upload della copertina)."""
    sha = hashlib.sha256(data).hexdigest()[:8]
    if kind == "story":
        file = cartella / "story_images" / rel
        url = f"/api/story-images/{rel}?v={sha}"
    else:
        file = cartella / "covers" / rel
        url = f"/api/covers/{quote(rel, safe='/')}?v={sha}"
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_bytes(data)
    sql(engine, f"UPDATE {tabella} SET {colonna} = ? WHERE id = ?", (url, rid))
    return file


def main():
    tmp = Path(tempfile.mkdtemp(prefix="fumettario-img-"))
    cloud = se.FolderStorage(tmp / "cloud")
    A = nuovo(tmp, "A", True)
    B = nuovo(tmp, "B", False)
    cartA, cartB = tmp / "A" / "libraries" / "Prova", tmp / "B" / "libraries" / "Prova"
    n = 0

    c1, c2 = jpeg(1), jpeg(2)
    f1 = metti_copertina(A, cartA, "issue", 1, "cover_url", "Dylan Dog/Dylan Dog 1.jpg", c1)
    metti_copertina(A, cartA, "issue", 1, "back_cover_url", "Dylan Dog/Dylan Dog 1 (retro).jpg", c2)
    sql(A, "UPDATE issue SET cover_url = 'https://books.google.com/x.jpg' WHERE id = 3")
    s1 = jpeg(3)
    metti_copertina(A, cartA, "stories", 1, "image_url", "1.jpg", s1, "story")

    # 1. invio: originali (e miniature) nel cloud, impronte nei record
    s = se.sync(A, cloud, "A", name="Prova")
    assert s["images_up"] == 3, s
    blobs = cloud.list_files(f"{se.ROOT}/{lib_id(A)}/blobs")
    assert len(blobs) == 3 and all(b.endswith(".jpg") for b in blobs)
    if se.Image is not None:
        thumbs = cloud.list_files(f"{se.ROOT}/{lib_id(A)}/thumbs")
        assert len(thumbs) == 3
        small = se.Image.open(io.BytesIO(cloud.read(f"{se.ROOT}/{lib_id(A)}/thumbs/{thumbs[0]}")))
        assert max(small.size) <= se.THUMB_SIZE
    assert sql(A, "SELECT cover_hash FROM issue WHERE id = 1")[0][0] == hashlib.sha256(c1).hexdigest() + ".jpg"
    assert sql(A, "SELECT cover_hash FROM issue WHERE id = 3")[0][0] is None
    n += 1

    # 2. ricezione: file con il nome che usa l'app, stessi byte, URL coerenti, impronta uguale
    s = se.sync(B, cloud, "B", adopt=lib_id(A))
    assert s["images_down"] == 3, s
    (fb,) = [p for p in (cartB / "covers").rglob("*.jpg") if "retro" not in p.name]
    assert fb.relative_to(cartB / "covers").as_posix() == "Dylan Dog/Dylan Dog 1.jpg"
    assert fb.read_bytes() == c1
    assert (cartB / "covers" / "Dylan Dog" / "Dylan Dog 1 (retro).jpg").read_bytes() == c2
    url = sql(B, "SELECT cover_url FROM issue WHERE number = '1' AND series_id = (SELECT id FROM series WHERE title = 'Dylan Dog')")[0][0]
    assert url == f"/api/covers/Dylan%20Dog/Dylan%20Dog%201.jpg?v={hashlib.sha256(c1).hexdigest()[:8]}"
    sid = sql(B, "SELECT id FROM stories")[0][0]
    assert (cartB / "story_images" / f"{sid}.jpg").read_bytes() == s1
    assert sql(B, "SELECT image_url FROM stories")[0][0].startswith(f"/api/story-images/{sid}.jpg?v=")
    assert sql(B, "SELECT cover_url FROM issue WHERE number = '1' AND series_id = (SELECT id FROM series WHERE title = 'Tex')")[0][0] == "https://books.google.com/x.jpg"
    assert digest(A) == digest(B)
    n += 1

    # 3. nessun eco, nessun nuovo scaricamento
    for eng, dev in ((A, "A"), (B, "B"), (A, "A")):
        s = se.sync(eng, cloud, dev)
        assert s["pushed"] == 0 and s["images_down"] == 0 and s["images_up"] == 0, (dev, s)
    n += 1

    # 4. copertina sostituita su A (nuovo nome di file, come fa l'app): B aggiorna il file e toglie il vecchio
    c3 = jpeg(4)
    f1.unlink()
    metti_copertina(A, cartA, "issue", 1, "cover_url", "Dylan Dog/Dylan Dog 1 [1].jpg", c3)
    se.sync(A, cloud, "A")
    s = se.sync(B, cloud, "B")
    assert s["images_down"] == 1 and s["pushed"] == 0, s
    assert fb.read_bytes() == c3 and not (cartB / "covers" / "Dylan Dog" / "Dylan Dog 1 [1].jpg").exists()
    assert digest(A) == digest(B)
    n += 1

    # 5. copertina tolta su A: su B sparisce file e URL
    sql(A, "UPDATE issue SET back_cover_url = NULL WHERE id = 1")
    se.sync(A, cloud, "A")
    se.sync(B, cloud, "B")
    assert not (cartB / "covers" / "Dylan Dog" / "Dylan Dog 1 (retro).jpg").exists()
    assert sql(B, "SELECT count(*) FROM issue WHERE back_cover_url IS NOT NULL")[0][0] == 0
    assert digest(A) == digest(B)
    n += 1

    # 6. originale non ancora nel cloud: nessun errore e nessun URL rotto; al giro dopo si completa
    c4 = jpeg(5)
    metti_copertina(A, cartA, "issue", 2, "cover_url", "Dylan Dog/Dylan Dog 2.jpg", c4)
    se.sync(A, cloud, "A")
    nome = hashlib.sha256(c4).hexdigest() + ".jpg"
    blob = cloud.read(f"{se.ROOT}/{lib_id(A)}/blobs/{nome}")
    cloud.delete(f"{se.ROOT}/{lib_id(A)}/blobs/{nome}")
    s = se.sync(B, cloud, "B")
    assert s["images_down"] == 0
    assert sql(B, "SELECT cover_url FROM issue WHERE number = '2' AND cover_hash IS NOT NULL")[0][0] is None
    cloud.write(f"{se.ROOT}/{lib_id(A)}/blobs/{nome}", blob)
    s = se.sync(B, cloud, "B")
    assert s["images_down"] == 1 and s["pushed"] == 0, s
    assert (cartB / "covers" / "Dylan Dog" / "Dylan Dog 2.jpg").read_bytes() == c4
    n += 1

    # 7. due albi con la stessa copertina e lo stesso nome di file in conflitto: il secondo prende il suffisso [id]
    sql(A, "INSERT INTO series (title) VALUES ('Zagor')")
    sql(A, "INSERT INTO issue (series_id, number) SELECT id, '1' FROM series WHERE title = 'Zagor'")
    sql(A, "INSERT INTO issue (series_id, number) SELECT id, '1' FROM series WHERE title = 'Zagor'")
    ids = [r[0] for r in sql(A, "SELECT id FROM issue WHERE series_id = (SELECT id FROM series WHERE title = 'Zagor') ORDER BY id")]
    metti_copertina(A, cartA, "issue", ids[0], "cover_url", "Zagor/Zagor 1.jpg", jpeg(6))
    metti_copertina(A, cartA, "issue", ids[1], "cover_url", "Zagor/Zagor 1 [x].jpg", jpeg(7))
    se.sync(A, cloud, "A")
    se.sync(B, cloud, "B")
    nomi = sorted(p.name for p in (cartB / "covers" / "Zagor").iterdir())
    assert len(nomi) == 2 and "Zagor 1.jpg" in nomi and any(x.startswith("Zagor 1 [") for x in nomi), nomi
    assert digest(A) == digest(B)
    n += 1

    # 8. la regola dei nomi coincide con quella di covers.py (se importabile qui)
    try:
        import covers
    except Exception:
        covers = None
    if covers is not None:
        for titolo, numero, ext, suff, lato in (("Dylan Dog", "1", ".jpg", "", "front"), ("A:B/C?", "12 bis", ".png", " [5]", "back"),
                                                ("CON", "", ".webp", "", "front"), ("x" * 120, "1", ".jpg", "", "back"), ("  .Tex. ", "#7", ".jpg", "", "front")):
            assert se._cover_rel(titolo, numero, ext, suff, lato) == covers.canonical_relpath(titolo, numero, ext, suff, lato)
        n += 1

    # 9. immagine dichiarata ma file mancante in locale: non rompe nulla, si segnala e il confronto resta valido
    sql(A, "INSERT INTO issue (series_id, number, cover_url) SELECT id, '77', '/api/covers/Dylan%20Dog/Dylan%20Dog%2077.jpg?v=deadbeef' FROM series WHERE title = 'Dylan Dog'")
    s = se.sync(A, cloud, "A")
    assert s["missing_files"] == 1, s
    se.sync(B, cloud, "B")
    assert digest(A) == digest(B)
    mancanti = se.missing_images(A)
    assert len(mancanti) == 1 and mancanti[0][0] == "issue" and mancanti[0][2].startswith("/api/covers/Dylan%20Dog/Dylan%20Dog%2077")
    n += 1

    # 10. invio fatto senza immagini, poi con le immagini: le impronte nascono, i file partono, l'altra copia li scarica
    A2 = nuovo(tmp, "A2", True)
    B2 = nuovo(tmp, "B2", False)
    cart2A = tmp / "A2" / "libraries" / "Prova"
    cloud2 = se.FolderStorage(tmp / "cloud2")
    d1 = jpeg(8)
    metti_copertina(A2, cart2A, "issue", 1, "cover_url", "Dylan Dog/Dylan Dog 1.jpg", d1)
    se.sync(A2, cloud2, "A2", name="Prova", images=False)
    assert cloud2.list_files(f"{se.ROOT}/{lib_id(A2)}/blobs") == []
    se.sync(B2, cloud2, "B2", adopt=lib_id(A2))
    assert not list((tmp / "B2" / "libraries" / "Prova" / "covers").rglob("*.jpg"))
    s = se.sync(A2, cloud2, "A2")
    assert s["images_up"] == 1 and s["pushed"] == 1, s
    s = se.sync(B2, cloud2, "B2")
    assert s["images_down"] == 1, s
    assert digest(A2) == digest(B2)
    # i file spariti dal cloud si ricaricano da soli
    for nome in cloud2.list_files(f"{se.ROOT}/{lib_id(A2)}/blobs"):
        cloud2.delete(f"{se.ROOT}/{lib_id(A2)}/blobs/{nome}")
    s = se.sync(A2, cloud2, "A2")
    assert s["images_up"] == 1 and s["pushed"] == 0, s
    n += 1

    # 11. immagini senza file: elenco con serie e numero, poi si tolgono le indicazioni e la modifica arriva all'altra copia
    sql(A, "UPDATE issue SET back_cover_url = '/api/covers/Dylan%20Dog/Dylan%20Dog%2077%20(retro).jpg?v=deadbeef' WHERE number = '77'")
    dettagli = se.missing_details(A)
    assert {(d["series"], d["number"], d["field"]) for d in dettagli} == {("Dylan Dog", "77", "cover"), ("Dylan Dog", "77", "back")}, dettagli
    s = se.sync(A, cloud, "A")
    assert s["missing_files"] == 2, s
    assert se.clear_missing_images(A) == 2
    assert se.missing_details(A) == [] and se.missing_images(A) == []
    s = se.sync(A, cloud, "A")
    assert s["missing_files"] == 0 and s["pushed"] == 1, s
    assert se.clear_missing_images(A) == 0
    se.sync(B, cloud, "B")
    assert digest(A) == digest(B)
    n += 1

    print(f"OK: {n} prove superate")


if __name__ == "__main__":
    main()
