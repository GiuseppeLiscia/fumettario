"""Sincronizzazione delle immagini aggiuntive: un passaggio a parte, dopo quello dei dati.

Nel cloud c'è gallery.json {uuid storia: [impronte]}. L'unione è a tre vie: la base è l'elenco
dell'ultima sincronizzazione, così si distinguono le immagini aggiunte da quelle tolte.
"""
import hashlib
import json
from pathlib import Path

import sync_engine as se
from story_images import URL_PREFIX


def sync_gallery(engine, storage, library_id: str, library_dir: Path) -> None:
    root, folder = f"{se.ROOT}/{library_id}", Path(library_dir) / "story_images"
    raw = storage.read(f"{root}/gallery.json")
    remote = json.loads(raw) if raw else {}
    changed = False
    with engine.begin() as db:
        # un database appena arrivato dal cloud può non avere ancora la tabella delle immagini
        db.exec_driver_sql("CREATE TABLE IF NOT EXISTS story_extra_images "
                           "(id INTEGER PRIMARY KEY AUTOINCREMENT, story_id INTEGER NOT NULL, image_url TEXT NOT NULL)")
        db.exec_driver_sql("CREATE TABLE IF NOT EXISTS gallery_base (story_uuid TEXT PRIMARY KEY, hashes TEXT NOT NULL)")
        base = {u: json.loads(h) for u, h in db.exec_driver_sql("SELECT story_uuid, hashes FROM gallery_base").fetchall()}
        local = {}  # uuid -> {impronta: (id riga, file)}
        for row_id, url, uid in db.exec_driver_sql("SELECT g.id, g.image_url, s.uuid FROM story_extra_images g "
                                                   "JOIN stories s ON s.id = g.story_id ORDER BY g.id").fetchall():
            path = folder / url.removeprefix(URL_PREFIX)
            if path.is_file():
                local.setdefault(uid, {})[hashlib.sha256(path.read_bytes()).hexdigest() + path.suffix] = (row_id, path)
        for story_id, uid in db.exec_driver_sql("SELECT id, uuid FROM stories WHERE uuid IS NOT NULL").fetchall():
            mine, theirs, old = local.get(uid, {}), remote.get(uid, []), base.get(uid, [])
            if not (mine or theirs or old):
                continue
            merged = [h for h in dict.fromkeys([*theirs, *mine]) if (h in mine and h in theirs) or h not in old]
            for h in [h for h in merged if h not in theirs]:  # nuove di qui: si inviano
                data = mine[h][1].read_bytes()
                storage.write(f"{root}/blobs/{h}", data)
                thumb = se._thumb(data)
                if thumb:
                    storage.write(f"{root}/thumbs/{h.split('.')[0]}.jpg", thumb)
            done = [h for h in merged if h in mine]
            for h in [h for h in merged if h not in mine]:  # nuove di là: si scaricano
                data = storage.read(f"{root}/blobs/{h}")
                if data is None:
                    continue
                folder.mkdir(parents=True, exist_ok=True)
                name = f"{story_id}-{h[:12]}.{h.split('.')[1]}"
                (folder / name).write_bytes(data)
                db.exec_driver_sql("INSERT INTO story_extra_images (story_id, image_url) VALUES (?, ?)", (story_id, URL_PREFIX + name))
                done.append(h)
            for h, (row_id, path) in mine.items():
                if h not in merged:  # tolte di là
                    db.exec_driver_sql("DELETE FROM story_extra_images WHERE id = ?", (row_id,))
                    path.unlink(missing_ok=True)
            db.exec_driver_sql("INSERT OR REPLACE INTO gallery_base (story_uuid, hashes) VALUES (?, ?)", (uid, json.dumps(done)))
            if merged != theirs:
                remote[uid], changed = merged, True
    if changed:
        storage.write(f"{root}/gallery.json", json.dumps(remote).encode("utf-8"))
