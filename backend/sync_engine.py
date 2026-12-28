"""Motore di sincronizzazione (passo 2): unione per record fra due copie della stessa libreria.

Usa solo le colonne e i trigger di sync_schema. Il «cloud» è una interfaccia di archiviazione con cinque
operazioni su file interi (FolderStorage è la versione su cartella locale; Drive, OneDrive e Dropbox
avranno lo stesso interfaccia). Ogni dispositivo scrive solo i propri segmenti:

    fumettario/v1/<library_id>/library.json
    fumettario/v1/<library_id>/devices/<dispositivo>/seg-000001.jsonl.gz

Un segmento contiene righe {"t": tipo, "id": uuid, "ts": ms, "d": dati} oppure {..., "del": true}.
Regole di unione: per ogni record vince la modifica più recente; a parità di data vince la cancellazione,
fra due modifiche uguali vince il contenuto «maggiore» (stessa scelta su ogni dispositivo).
Immagini: copertine, retro e immagini delle storie viaggiano per contenuto. Il record porta l'impronta
(SHA-256 + estensione) e il file sta nel cloud come blobs/<impronta>; per il telefono si carica anche una
miniatura in thumbs/<sha256>.jpg. Chi riceve ricostruisce il file con il nome che l'app usa di solito.
"""
import gzip
import hashlib
import io
import json
import re
import sqlite3
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import quote, unquote

import sync_schema as ss

try:
    from PIL import Image
except ImportError:  # senza Pillow si inviano solo gli originali
    Image = None

ROOT = "fumettario/v1"

TYPES = [  # in ordine: i genitori prima dei figli
    ("series", "series"), ("issue", "issue"), ("copy", "copies"),
    ("story", "stories"), ("loan", "loans"), ("saved_filter", "saved_filters"),
]
TABLE = dict(TYPES)
TYPE_OF = {table: typ for typ, table in TYPES}
ORDER = {typ: i for i, (typ, _) in enumerate(TYPES)}
ORDER["list"] = len(TYPES)
REFS = {  # colonna -> tipo del record a cui punta
    "issue": {"series_id": "series"},
    "copy": {"issue_id": "issue"},
    "story": {"issue_id": "issue"},
    "loan": {"copy_id": "copy", "issue_id": "issue"},
}
CHILDREN = {  # tipo -> (tabella, chiave nel record, colonna che la lega al genitore)
    "issue": [("creators", "creators", "issue_id"), ("characters", "characters", "issue_id")],
    "story": [("story_creators", "creators", "story_id"), ("story_characters", "characters", "story_id")],
}
DEL_GUARD = {  # una cancellazione remota non si applica se qui ci sono ancora figli
    "series": [("issue", "series_id")],
    "issue": [("copies", "issue_id"), ("stories", "issue_id"), ("loans", "issue_id")],
    "copy": [("loans", "copy_id")],
}
EXCLUDED = {"id", "uuid", "sync_ts", "cover_url", "back_cover_url", "image_url", "publisher_id"}
# tipo -> (colonna dell'URL, colonna dell'impronta, chiave dell'URL esterno nel record, genere di file)
IMAGE_FIELDS = {
    "issue": [("cover_url", "cover_hash", "ext_cover", "cover"), ("back_cover_url", "back_cover_hash", "ext_back_cover", "back")],
    "story": [("image_url", "image_hash", "ext_image", "story")],
}
LOCAL_PREFIX = {"cover": "/api/covers/", "back": "/api/covers/", "story": "/api/story-images/"}
IMAGE_EXTS = {".jpg", ".png", ".webp"}
THUMB_SIZE = 320  # lato lungo della miniatura per il telefono
WORKERS = 6  # trasferimenti di immagini in parallelo
NEW_LIBRARY = "__nuova__"  # valore di `adopt`: crea una libreria nuova anche se nel cloud ce ne sono altre
RESERVED = {"con", "prn", "aux", "nul"} | {f"com{i}" for i in range(1, 10)} | {f"lpt{i}" for i in range(1, 10)}


class SyncError(Exception):
    pass


# ---------- Archiviazione (cartella locale) e motore senza SQLAlchemy ----------

class FolderStorage:
    """Cloud finto su una cartella. Stesso interfaccia dei driver di Google Drive, OneDrive e Dropbox."""

    def __init__(self, root):
        self.root = Path(root)

    def _p(self, path):
        return self.root / path

    def list_dirs(self, prefix):
        p = self._p(prefix)
        return sorted(x.name for x in p.iterdir() if x.is_dir()) if p.is_dir() else []

    def list_files(self, prefix):
        p = self._p(prefix)
        return sorted(x.name for x in p.iterdir() if x.is_file()) if p.is_dir() else []

    def read(self, path):
        p = self._p(path)
        return p.read_bytes() if p.is_file() else None

    def write(self, path, data):
        p = self._p(path)
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_name(p.name + ".tmp")
        tmp.write_bytes(data)
        tmp.replace(p)

    def delete(self, path):
        p = self._p(path)
        if p.is_file():
            p.unlink()

    def ensure_dir(self, path):
        self._p(path).mkdir(parents=True, exist_ok=True)


class _Url:
    def __init__(self, database):
        self.database = database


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


class LocalEngine:
    """Motore minimo (connect/begin) per usare questi moduli con il solo sqlite3, senza SQLAlchemy."""

    def __init__(self, path):
        self.path = str(path)
        self.url = _Url(self.path)

    @contextmanager
    def connect(self):
        con = sqlite3.connect(self.path, timeout=30)
        try:
            yield _Conn(con)
        finally:
            con.close()

    @contextmanager
    def begin(self):
        con = sqlite3.connect(self.path, timeout=30)
        try:
            yield _Conn(con)
            con.commit()
        except BaseException:
            con.rollback()
            raise
        finally:
            con.close()


# ---------- Contesto e utilità ----------

class Ctx:
    def __init__(self, run):
        self.run = run
        self.cols = {}
        self.push_ts = 0
        self.files_dir = None
        self.trash = []  # file da cancellare solo dopo il commit
        self.stats = {"full_resync": False, "missing_files": 0, "missing_examples": [], "images_up": 0, "images_down": 0, "applied": 0, "ignored": 0, "conflicts": 0, "orphans": 0, "merged": 0,
                      "refused_deletes": 0, "pushed": 0, "pulled_segments": 0, "unreferenced": 0}


def _now() -> int:
    return int(time.time() * 1000)


def _canon(d) -> str:
    return json.dumps(d, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def _hash(d) -> str:
    return hashlib.sha1(_canon(d).encode("utf-8")).hexdigest()


def _meta(ctx, key, default=None):
    value = ss.get_meta(ctx.run, key)
    return default if value is None else value


def _set_meta(ctx, key, value) -> None:
    ctx.run("INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)", (key, str(value)))


def _ensure_tables(run) -> None:
    run("CREATE TABLE IF NOT EXISTS sync_alias (from_uuid TEXT PRIMARY KEY, to_uuid TEXT NOT NULL)")
    run("CREATE TABLE IF NOT EXISTS sync_applied (uuid TEXT PRIMARY KEY, ts INTEGER NOT NULL)")
    run("CREATE TABLE IF NOT EXISTS sync_files (path TEXT PRIMARY KEY, size INTEGER, mtime INTEGER, hash TEXT)")
    run(
        "CREATE TABLE IF NOT EXISTS sync_conflicts (id INTEGER PRIMARY KEY, uuid TEXT, type TEXT, kind TEXT, "
        "ts_local INTEGER, ts_remote INTEGER, payload TEXT, created_ts INTEGER)"
    )


def _data_cols(ctx, typ):
    key = ("rec", typ)
    if key not in ctx.cols:
        table = TABLE[typ]
        refcols = set(REFS.get(typ, {}))
        ctx.cols[key] = [r[1] for r in ctx.run(f"PRAGMA table_info({table})")
                         if r[1] not in EXCLUDED and r[1] not in refcols]
    return ctx.cols[key]


def _child_cols(ctx, table, fk):
    key = ("child", table)
    if key not in ctx.cols:
        ctx.cols[key] = [r[1] for r in ctx.run(f"PRAGMA table_info({table})")
                         if r[1] not in ("id", "uuid", fk)]
    return ctx.cols[key]


def _alias(ctx, u):
    for _ in range(5):
        rows = ctx.run("SELECT to_uuid FROM sync_alias WHERE from_uuid = ?", (u,))
        if not rows:
            break
        u = rows[0][0]
    return u


def _resolve(ctx, typ, u):
    if u is None:
        return None
    rows = ctx.run(f"SELECT id FROM {TABLE[typ]} WHERE uuid = ?", (_alias(ctx, u),))
    return rows[0][0] if rows else None


def _tombstone(ctx, u):
    rows = ctx.run("SELECT ts FROM sync_tombstones WHERE uuid = ?", (u,))
    return rows[0][0] if rows else None


def _unpushed(ctx, u, lts) -> bool:
    """Modifica locale non ancora inviata (le righe arrivate dal cloud non contano)."""
    return lts > ctx.push_ts and not ctx.run("SELECT 1 FROM sync_applied WHERE uuid = ? AND ts = ?", (u, lts))


def _conflict(ctx, typ, u, kind, ts_local, ts_remote, payload) -> None:
    ctx.stats["conflicts"] += 1
    ctx.run(
        "INSERT INTO sync_conflicts (uuid, type, kind, ts_local, ts_remote, payload, created_ts) VALUES (?, ?, ?, ?, ?, ?, ?)",
        (u, typ, kind, ts_local, ts_remote, _canon(payload), _now()),
    )


# ---------- Immagini: nomi, percorsi, impronte ----------

def _safe_name(text, fallback="senza-nome"):
    """Stessa regola di covers.safe_name."""
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f#%]', "-", text or "")
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .-")
    cleaned = cleaned[:80].rstrip(" .-")
    if not cleaned:
        return fallback
    if cleaned.lower() in RESERVED:
        cleaned += "_"
    return cleaned


def _cover_rel(series_title, number, ext, suffix="", side="front"):
    """Stessa regola di covers.canonical_relpath."""
    series = _safe_name(series_title)
    num = _safe_name(number, "senza-numero")
    tag = " (retro)" if side == "back" else ""
    return f"{series}/{series} {num}{tag}{suffix}{ext}"


def _local_file(files_dir, kind, url):
    """File locale a cui punta un URL dell'app, oppure None."""
    if not url or not url.startswith(LOCAL_PREFIX[kind]):
        return None
    name = unquote(url[len(LOCAL_PREFIX[kind]):].split("?", 1)[0])
    if kind == "story":
        if not re.fullmatch(r"\d+\.(jpg|png|webp)", name):
            return None
        root = Path(files_dir) / "story_images"
    else:
        root = Path(files_dir) / "covers"
    target = (root / name).resolve()
    if not target.is_relative_to(root.resolve()) or target.suffix.lower() not in IMAGE_EXTS:
        return None
    return target if target.is_file() else None


def _image_url(kind, rel, sha):
    if kind == "story":
        return f"{LOCAL_PREFIX[kind]}{rel}?v={sha[:8]}"
    return f"{LOCAL_PREFIX[kind]}{quote(rel, safe='/')}?v={sha[:8]}"


def _file_hash(run, path):
    """Impronta «<sha256>.<ext>» di un file, con memoria per non rileggerlo se non cambia."""
    st = path.stat()
    row = run("SELECT size, mtime, hash FROM sync_files WHERE path = ?", (str(path),))
    if row and row[0][0] == st.st_size and row[0][1] == st.st_mtime_ns:
        return row[0][2]
    value = hashlib.sha256(path.read_bytes()).hexdigest() + path.suffix.lower()
    run("INSERT OR REPLACE INTO sync_files (path, size, mtime, hash) VALUES (?, ?, ?, ?)",
        (str(path), st.st_size, st.st_mtime_ns, value))
    return value


def _thumb(data):
    if Image is None:
        return None
    try:
        with Image.open(io.BytesIO(data)) as im:
            if im.mode in ("P", "LA", "PA") or "transparency" in im.info:
                im = im.convert("RGBA")
            if im.mode == "RGBA":  # trasparenza su sfondo bianco
                fondo = Image.new("RGB", im.size, (255, 255, 255))
                fondo.paste(im, mask=im.getchannel("A"))
                im = fondo
            im = im.convert("RGB")
            im.thumbnail((THUMB_SIZE, THUMB_SIZE))
            out = io.BytesIO()
            im.save(out, "JPEG", quality=70, optimize=True)
            return out.getvalue()
    except Exception:
        return None


def _remove_file(path, kind, files_dir) -> None:
    """Come remove_cover_file: dei file nella vecchia struttura (cartella covers) non si toccano."""
    try:
        if kind != "story" and path.parent == (Path(files_dir) / "covers").resolve():
            return
        if path.is_file():
            path.unlink()
        if kind != "story" and path.parent != (Path(files_dir) / "covers").resolve() and not any(path.parent.iterdir()):
            path.parent.rmdir()
    except OSError:
        pass


def _refresh_files(ctx, since):
    """Tiene allineate le impronte con i file locali e restituisce impronta -> file di tutte le immagini locali.
    Una riga già in partenza si aggiorna in silenzio; una riga ferma che ha un file ma nessuna impronta viene
    segnata come modificata, così il record parte con l'impronta giusta."""
    found = {}
    now = _now()
    ss.set_applying(ctx.run, True)
    try:
        for typ, table in (("issue", "issue"), ("story", "stories")):
            fields = IMAGE_FIELDS[typ]
            n = len(fields)
            cols = ", ".join([f[0] for f in fields] + [f[1] for f in fields])
            local_any = " OR ".join(f"{f[0]} LIKE '{LOCAL_PREFIX[f[3]]}%'" for f in fields)
            rows = ctx.run(
                f"SELECT * FROM (SELECT id, {cols}, (sync_ts > ? AND NOT EXISTS (SELECT 1 FROM sync_applied a "
                f"WHERE a.uuid = {table}.uuid AND a.ts = {table}.sync_ts)) AS changed FROM {table}) "
                f"WHERE changed = 1 OR {local_any}",
                (since,),
            )
            for row in rows:
                rid, urls, hashes, changed = row[0], row[1:1 + n], row[1 + n:1 + 2 * n], row[-1]
                updates = {}
                for (_url_col, hash_col, _ext, kind), url, old in zip(fields, urls, hashes):
                    new = old
                    if url and url.startswith(LOCAL_PREFIX[kind]):
                        path = _local_file(ctx.files_dir, kind, url)
                        if path is not None:
                            actual = _file_hash(ctx.run, path)
                            found[actual] = path
                            if changed or old is None:  # una riga ferma con un'impronta diversa aspetta il file dal cloud
                                new = actual
                        else:
                            ctx.stats["missing_files"] += 1
                            if len(ctx.stats["missing_examples"]) < 5:
                                ctx.stats["missing_examples"].append(url)
                    elif changed:
                        new = None  # nessuna immagine locale (assente o indirizzo esterno)
                    if new != old:
                        updates[hash_col] = new
                if updates:
                    sets = ", ".join(f"{c} = ?" for c in updates)
                    ctx.run(f"UPDATE {table} SET {sets} WHERE id = ?", (*updates.values(), rid))
                    if not changed:
                        ctx.run(f"UPDATE {table} SET sync_ts = max(?, COALESCE(sync_ts, 0) + 1) WHERE id = ?", (now, rid))
    finally:
        ss.set_applying(ctx.run, False)
    return found


def missing_images(engine, files_dir=None) -> list:
    """Immagini che il database dichiara in locale ma il cui file non esiste: [(tabella, id, indirizzo)]."""
    files_dir = Path(files_dir) if files_dir else Path(engine.url.database).parent
    out = []
    with engine.connect() as conn:
        run = ss._runner(conn)
        for typ, table in (("issue", "issue"), ("story", "stories")):
            for url_col, _hash, _ext, kind in IMAGE_FIELDS[typ]:
                for rid, url in run(f"SELECT id, {url_col} FROM {table} WHERE {url_col} LIKE ?", (LOCAL_PREFIX[kind] + "%",)):
                    if _local_file(files_dir, kind, url) is None:
                        out.append((table, rid, url))
    return out


def missing_details(engine, files_dir=None) -> list:
    """Come missing_images, ma con i dati per riconoscere l'albo: serie, numero e titolo della storia."""
    files_dir = Path(files_dir) if files_dir else Path(engine.url.database).parent
    out = []
    with engine.connect() as conn:
        run = ss._runner(conn)
        for typ, table in (("issue", "issue"), ("story", "stories")):
            for url_col, hash_col, _ext, kind in IMAGE_FIELDS[typ]:
                like = LOCAL_PREFIX[kind] + "%"
                if table == "issue":
                    rows = run(f"SELECT i.id, s.title, i.number, i.title FROM issue i LEFT JOIN series s ON s.id = i.series_id "
                               f"WHERE i.{url_col} LIKE ?", (like,))
                    urls = {r[0]: r[1] for r in run(f"SELECT id, {url_col} FROM issue WHERE {url_col} LIKE ?", (like,))}
                else:
                    rows = run(f"SELECT st.id, s.title, i.number, st.title FROM stories st LEFT JOIN issue i ON i.id = st.issue_id "
                               f"LEFT JOIN series s ON s.id = i.series_id WHERE st.{url_col} LIKE ?", (like,))
                    urls = {r[0]: r[1] for r in run(f"SELECT id, {url_col} FROM stories WHERE {url_col} LIKE ?", (like,))}
                for rid, series, number, title in rows:
                    if _local_file(files_dir, kind, urls[rid]) is None:
                        out.append({"table": table, "id": rid, "field": kind, "url_col": url_col, "hash_col": hash_col,
                                    "series": series or "", "number": number or "", "title": title or ""})
    return out


def clear_missing_images(engine, files_dir=None) -> int:
    """Toglie l'indicazione delle immagini il cui file non esiste più (nessun file viene cancellato).
    La modifica si sincronizza: l'immagine risulta tolta anche sugli altri dispositivi."""
    items = missing_details(engine, files_dir)
    with engine.begin() as conn:
        run = ss._runner(conn)
        for it in items:
            run(f"UPDATE {it['table']} SET {it['url_col']} = NULL, {it['hash_col']} = NULL WHERE id = ?", (it["id"],))
    return len(items)


def _upload_images(ctx, storage, lib, files, thumbs, workers=WORKERS, progress=None) -> None:
    """Carica nel cloud gli originali (e le miniature) che non ci sono ancora, più file alla volta."""
    if not files:
        return
    blobs_dir, thumbs_dir = f"{ROOT}/{lib}/blobs", f"{ROOT}/{lib}/thumbs"
    have = set(storage.list_files(blobs_dir))
    have_thumbs = set(storage.list_files(thumbs_dir)) if thumbs else set()
    make_thumbs = thumbs and Image is not None
    todo = [(name, path) for name, path in sorted(files.items())
            if name not in have or (make_thumbs and name.split(".")[0] + ".jpg" not in have_thumbs)]
    if not todo:
        return
    ensure = getattr(storage, "ensure_dir", None)
    if ensure:  # le cartelle si creano prima, una volta sola, non dai lavoratori in parallelo
        ensure(blobs_dir)
        if make_thumbs:
            ensure(thumbs_dir)

    def work(item):
        name, path = item
        data = None
        uploaded = 0
        if name not in have:
            data = path.read_bytes()
            storage.write(f"{blobs_dir}/{name}", data)
            uploaded = 1
        thumb_name = name.split(".")[0] + ".jpg"
        if make_thumbs and thumb_name not in have_thumbs:
            small = _thumb(data if data is not None else path.read_bytes())
            if small:
                storage.write(f"{thumbs_dir}/{thumb_name}", small)
        return uploaded

    pool = ThreadPoolExecutor(max_workers=max(1, workers))
    try:
        for i, uploaded in enumerate(pool.map(work, todo), 1):
            ctx.stats["images_up"] += uploaded
            if progress and (i % 25 == 0 or i == len(todo)):
                progress(f"Immagini caricate nel cloud: {i}/{len(todo)}")
    except BaseException:
        pool.shutdown(wait=False, cancel_futures=True)
        raise
    pool.shutdown()


def _drop_image(ctx, table, lid, url_col, kind) -> None:
    """Toglie l'immagine locale di una riga (il file si cancella dopo il commit)."""
    rows = ctx.run(f"SELECT {url_col} FROM {table} WHERE id = ?", (lid,))
    path = _local_file(ctx.files_dir, kind, rows[0][0]) if rows and ctx.files_dir else None
    if path is not None:
        ctx.trash.append((path, kind))


def _apply_image_fields(ctx, typ, lid, d) -> None:
    table = TABLE[typ]
    for url_col, hash_col, ext_key, kind in IMAGE_FIELDS.get(typ, []):
        if ext_key not in d:
            continue
        if d[ext_key]:  # indirizzo esterno
            _drop_image(ctx, table, lid, url_col, kind)
            ctx.run(f"UPDATE {table} SET {url_col} = ? WHERE id = ?", (d[ext_key], lid))
        elif hash_col in d and d[hash_col] is None:  # nessuna immagine
            _drop_image(ctx, table, lid, url_col, kind)
            ctx.run(f"UPDATE {table} SET {url_col} = NULL WHERE id = ?", (lid,))


def _commit_urls(engine, done, files_dir) -> None:
    if not done:
        return
    with engine.begin() as conn:
        run = ss._runner(conn)
        ss.set_applying(run, True)
        try:
            for table, rid, url_col, hash_col, sha, url, _old in done:
                run(f"UPDATE {table} SET {url_col} = ? WHERE id = ? AND {hash_col} = ?", (url, rid, sha))
        finally:
            ss.set_applying(run, False)
    for _table, _rid, _url_col, _hash_col, _sha, url, old in done:
        if old is not None and old[0] != _local_file(files_dir, old[1], url):
            _remove_file(old[0], old[1], files_dir)


def _materialize(engine, storage, lib, files_dir, stats, workers=WORKERS, progress=None) -> None:
    """Scarica dal cloud le immagini che i record dichiarano ma che qui non ci sono ancora."""
    items = []
    with engine.connect() as conn:
        run = ss._runner(conn)
        for url_col, hash_col, kind, side in (("cover_url", "cover_hash", "cover", "front"),
                                              ("back_cover_url", "back_cover_hash", "back", "back")):
            for rid, title, number, sha, old in run(
                f"SELECT i.id, s.title, i.number, i.{hash_col}, i.{url_col} FROM issue i JOIN series s ON s.id = i.series_id "
                f"WHERE i.{hash_col} IS NOT NULL AND (i.{url_col} IS NULL OR i.{url_col} NOT LIKE '%?v=' || substr(i.{hash_col}, 1, 8))"
            ):
                items.append(("issue", rid, url_col, hash_col, kind, side, title, number, sha, old))
        for rid, sha, old in run(
            "SELECT id, image_hash, image_url FROM stories WHERE image_hash IS NOT NULL "
            "AND (image_url IS NULL OR image_url NOT LIKE '%?v=' || substr(image_hash, 1, 8))"
        ):
            items.append(("stories", rid, "image_url", "image_hash", "story", "front", None, None, sha, old))
    done = []
    total = len(items)
    pool = ThreadPoolExecutor(max_workers=max(1, workers))
    try:
        for start in range(0, total, 40):
            chunk = items[start:start + 40]
            blobs = list(pool.map(lambda it: storage.read(f"{ROOT}/{lib}/blobs/{it[8]}"), chunk))
            for (table, rid, url_col, hash_col, kind, side, title, number, name, old), data in zip(chunk, blobs):
                sha, ext = name.split(".")[0], "." + name.split(".")[1]
                if data is None or hashlib.sha256(data).hexdigest() != sha:
                    continue  # non c'è ancora nel cloud (o è danneggiato): si riprova alla prossima sincronizzazione
                old_path = _local_file(files_dir, kind, old)
                if kind == "story":
                    rel = f"{rid}{ext}"
                    target = Path(files_dir) / "story_images" / rel
                else:
                    rel = _cover_rel(title, number, ext, "", side)
                    target = Path(files_dir) / "covers" / rel
                    if target.exists() and target != old_path and hashlib.sha256(target.read_bytes()).hexdigest() != sha:
                        rel = _cover_rel(title, number, ext, f" [{rid}]", side)
                        target = Path(files_dir) / "covers" / rel
                if not target.exists() or hashlib.sha256(target.read_bytes()).hexdigest() != sha:
                    target.parent.mkdir(parents=True, exist_ok=True)
                    tmp = target.with_name(target.name + ".tmp")
                    tmp.write_bytes(data)
                    tmp.replace(target)
                done.append((table, rid, url_col, hash_col, name, _image_url(kind, rel, sha),
                             (old_path, kind) if old_path is not None and old_path.resolve() != target.resolve() else None))
                stats["images_down"] += 1
            _commit_urls(engine, done, files_dir)
            done = []
            if progress:
                progress(f"Immagini scaricate: {min(start + 40, total)}/{total}")
    except BaseException:
        pool.shutdown(wait=False, cancel_futures=True)
        raise
    pool.shutdown()


# ---------- Lettura: da riga a record ----------

def _payload(ctx, typ, rid):
    table = TABLE[typ]
    cols = _data_cols(ctx, typ)
    row = ctx.run(f"SELECT {', '.join(cols)} FROM {table} WHERE id = ?", (rid,))[0]
    d = dict(zip(cols, row))
    for col, ptype in REFS.get(typ, {}).items():
        rows = ctx.run(f"SELECT uuid FROM {TABLE[ptype]} WHERE id = (SELECT {col} FROM {table} WHERE id = ?)", (rid,))
        d[col[:-3]] = rows[0][0] if rows else None
    for ctable, key, fk in CHILDREN.get(typ, []):
        ccols = _child_cols(ctx, ctable, fk)
        rows = ctx.run(f"SELECT {', '.join(ccols)} FROM {ctable} WHERE {fk} = ? ORDER BY id", (rid,))
        d[key] = [dict(zip(ccols, r)) for r in rows]
    fields = IMAGE_FIELDS.get(typ, [])
    if fields:
        urls = ctx.run(f"SELECT {', '.join(f[0] for f in fields)} FROM {table} WHERE id = ?", (rid,))[0]
        for (_url_col, hash_col, ext_key, kind), url in zip(fields, urls):
            local = bool(url) and url.startswith(LOCAL_PREFIX[kind])
            if local and not d.get(hash_col):
                d.pop(hash_col, None)  # file locale mancante: non si dice nulla sull'immagine
            else:
                d[ext_key] = url if url and not local else None
    return d


def collect(ctx, since):
    """Tutto ciò che è cambiato in locale dopo `since`, escluso ciò che è appena arrivato dal cloud."""
    out = []
    for typ, table in TYPES:
        rows = ctx.run(
            f"SELECT id, uuid, sync_ts FROM {table} WHERE sync_ts > ? AND NOT EXISTS "
            f"(SELECT 1 FROM sync_applied a WHERE a.uuid = {table}.uuid AND a.ts = {table}.sync_ts) ORDER BY id",
            (since,),
        )
        for rid, u, ts in rows:
            d = _payload(ctx, typ, rid)
            if any(d.get(col[:-3]) is None for col in REFS.get(typ, {})):
                ctx.stats["unreferenced"] += 1  # punta a un record che non esiste più: non si invia
                continue
            out.append({"t": typ, "id": u, "ts": ts, "d": d})
    for kind, name, ts in ctx.run(
        "SELECT kind, name, sync_ts FROM list_values WHERE sync_ts > ? ORDER BY id", (since,)
    ):
        key = f"{kind}|{name.lower()}"
        if not ctx.run("SELECT 1 FROM sync_applied WHERE uuid = ? AND ts = ?", (key, ts)):
            out.append({"t": "list", "id": key, "ts": ts, "d": {"kind": kind, "name": name}})
    for u, typ, ts in ctx.run(
        "SELECT uuid, type, ts FROM sync_tombstones t WHERE ts > ? AND NOT EXISTS "
        "(SELECT 1 FROM sync_applied a WHERE a.uuid = t.uuid AND a.ts = t.ts)",
        (since,),
    ):
        out.append({"t": typ, "id": u, "ts": ts, "del": True})
    return out


def content_digest(run) -> str:
    """Impronta del contenuto sincronizzabile: due copie convergenti hanno la stessa impronta."""
    ctx = Ctx(run)
    h = hashlib.sha1()
    for typ, table in TYPES:
        for rid, u in run(f"SELECT id, uuid FROM {table} ORDER BY uuid"):
            d = _payload(ctx, typ, rid)
            for key in ("creators", "characters"):
                if key in d:
                    d[key] = sorted(d[key], key=_canon)
            for _url_col, hash_col, ext_key, _kind in IMAGE_FIELDS.get(typ, []):
                d.setdefault(hash_col, None)  # file locale mancante = chiavi assenti nel record
                d.setdefault(ext_key, None)
            h.update(f"{typ}|{u}|{_canon(d)}\n".encode("utf-8"))
    for kind, name in run("SELECT kind, lower(name) FROM list_values ORDER BY kind, lower(name)"):
        h.update(f"list|{kind}|{name}\n".encode("utf-8"))
    return h.hexdigest()[:12]


# ---------- Scrittura: da record a riga ----------

def _write_row(ctx, typ, lid, u, ts, d):
    """Inserisce (lid None) o aggiorna una riga e sostituisce i suoi creatori/personaggi. None se manca un genitore."""
    table = TABLE[typ]
    cols = [c for c in _data_cols(ctx, typ) if c in d]
    values = [d[c] for c in cols]
    for col, ptype in REFS.get(typ, {}).items():
        pid = _resolve(ctx, ptype, d.get(col[:-3]))
        if pid is None:
            return None
        cols.append(col)
        values.append(pid)
    if lid is None:
        names = ", ".join(["uuid", "sync_ts", *cols])
        marks = ", ".join("?" * (len(cols) + 2))
        ctx.run(f"INSERT INTO {table} ({names}) VALUES ({marks})", (u, ts, *values))
        lid = ctx.run(f"SELECT id FROM {table} WHERE uuid = ?", (u,))[0][0]
    else:
        sets = ", ".join(f"{c} = ?" for c in ["sync_ts", *cols])
        ctx.run(f"UPDATE {table} SET {sets} WHERE id = ?", (ts, *values, lid))
    for ctable, key, fk in CHILDREN.get(typ, []):
        ctx.run(f"DELETE FROM {ctable} WHERE {fk} = ?", (lid,))
        ccols = _child_cols(ctx, ctable, fk)
        for item in d.get(key, []):
            have = [c for c in ccols if c in item]
            ctx.run(
                f"INSERT INTO {ctable} ({', '.join([fk, *have])}) VALUES ({', '.join('?' * (len(have) + 1))})",
                (lid, *[item[c] for c in have]),
            )
    _apply_image_fields(ctx, typ, lid, d)
    return lid


def _mark_applied(ctx, u, ts) -> None:
    ctx.run("INSERT OR REPLACE INTO sync_applied (uuid, ts) VALUES (?, ?)", (u, ts))


def _insert_series(ctx, u, ts, d) -> bool:
    """Nuova serie dal cloud. Due serie con lo stesso titolo si fondono: sopravvive l'UUID minore."""
    same = ctx.run(
        "SELECT id, uuid FROM series WHERE lower(title) = lower(?) AND uuid != ? ORDER BY uuid LIMIT 1",
        (d.get("title") or "", u),
    )
    if not same:
        return _write_row(ctx, "series", None, u, ts, d) is not None
    local_id, local_uuid = same[0]
    ctx.stats["merged"] += 1
    if local_uuid < u:  # sopravvive quella locale; i riferimenti a `u` vanno su di lei
        ctx.run("INSERT OR REPLACE INTO sync_alias (from_uuid, to_uuid) VALUES (?, ?)", (u, local_uuid))
        return True
    new_id = _write_row(ctx, "series", None, u, ts, d)
    now = _now()
    ctx.run(
        "UPDATE issue SET series_id = ?, sync_ts = max(?, COALESCE(sync_ts, 0) + 1) WHERE series_id = ?",
        (new_id, now, local_id),
    )
    ctx.run("DELETE FROM series WHERE id = ?", (local_id,))
    ctx.run("INSERT OR REPLACE INTO sync_tombstones (uuid, type, ts) VALUES (?, 'series', ?)", (local_uuid, now))
    ctx.run("INSERT OR REPLACE INTO sync_alias (from_uuid, to_uuid) VALUES (?, ?)", (local_uuid, u))
    return True


def _apply_list(ctx, r):
    key, ts, d = r["id"], r["ts"], r["d"]
    rows = ctx.run("SELECT id, sync_ts, name FROM list_values WHERE kind || '|' || lower(name) = ?", (key,))
    if rows:
        lid, lts, lname = rows[0]
        if lts >= ts:
            if lname == d["name"]:  # già uguale (per esempio i valori predefiniti di una libreria nuova): niente da rimandare
                _mark_applied(ctx, key, lts)
            ctx.stats["ignored"] += 1
            return
        ctx.run("UPDATE list_values SET name = ?, sync_ts = ? WHERE id = ?", (d["name"], ts, lid))
    else:
        ctx.run("INSERT INTO list_values (kind, name, sync_ts) VALUES (?, ?, ?)", (d["kind"], d["name"], ts))
    _mark_applied(ctx, key, ts)
    ctx.stats["applied"] += 1


def _apply_upsert(ctx, r):
    typ, u, ts, d = r["t"], r["id"], r["ts"], r["d"]
    tomb = _tombstone(ctx, u)
    if tomb is not None and tomb >= ts:
        ctx.stats["ignored"] += 1  # cancellato dopo (o nello stesso istante)
        return
    if typ == "list":
        return _apply_list(ctx, r)
    table = TABLE[typ]
    local = ctx.run(f"SELECT id, sync_ts FROM {table} WHERE uuid = ?", (u,))
    if not local:
        ok = _insert_series(ctx, u, ts, d) if typ == "series" else _write_row(ctx, typ, None, u, ts, d) is not None
        if not ok:
            ctx.stats["orphans"] += 1  # il genitore non c'è più: si cancella ovunque
            ctx.run("INSERT OR REPLACE INTO sync_tombstones (uuid, type, ts) VALUES (?, ?, ?)", (u, typ, _now()))
            return
        if ctx.run(f"SELECT 1 FROM {table} WHERE uuid = ?", (u,)):
            _mark_applied(ctx, u, ts)
        ctx.stats["applied"] += 1
        return
    lid, lts = local[0]
    mine = _payload(ctx, typ, lid)
    if _canon(mine) == _canon(d):
        ctx.stats["ignored"] += 1
        return
    remote_wins = ts > lts or (ts == lts and _hash(d) > _hash(mine))
    if not remote_wins:
        if _unpushed(ctx, u, lts):  # il locale non era ancora partito: la modifica remota viene scartata
            _conflict(ctx, typ, u, "remoto_scartato", lts, ts, d)
        ctx.stats["ignored"] += 1
        return
    if _unpushed(ctx, u, lts):  # il locale non era ancora partito: la modifica locale viene sovrascritta
        _conflict(ctx, typ, u, "locale_sovrascritto", lts, ts, mine)
    if _write_row(ctx, typ, lid, u, ts, d) is None:
        ctx.stats["orphans"] += 1
        return
    _mark_applied(ctx, u, ts)
    ctx.stats["applied"] += 1


def _apply_delete(ctx, r):
    typ, u, ts = r["t"], r["id"], r["ts"]
    known = _tombstone(ctx, u)
    if known is not None and known >= ts:
        ctx.stats["ignored"] += 1
        return
    if typ == "list":
        rows = ctx.run("SELECT id, sync_ts FROM list_values WHERE kind || '|' || lower(name) = ?", (u,))
        if rows and rows[0][1] > ts:
            ctx.stats["ignored"] += 1
            return
        if rows:
            ctx.run("DELETE FROM list_values WHERE id = ?", (rows[0][0],))
    else:
        table = TABLE[typ]
        rows = ctx.run(f"SELECT id, sync_ts FROM {table} WHERE uuid = ?", (u,))
        if rows:
            lid, lts = rows[0]
            if lts > ts:  # modificato dopo la cancellazione: vince la modifica
                ctx.stats["ignored"] += 1
                return
            for ctable, col in DEL_GUARD.get(typ, []):
                if ctx.run(f"SELECT 1 FROM {ctable} WHERE {col} = ? LIMIT 1", (lid,)):
                    ctx.stats["refused_deletes"] += 1  # qui ci sono ancora figli: la cancellazione non vale
                    _conflict(ctx, typ, u, "cancellazione_rifiutata", lts, ts, {})
                    ctx.run(f"UPDATE {table} SET sync_ts = max(?, COALESCE(sync_ts, 0) + 1) WHERE id = ?", (_now(), lid))
                    return
            for ctable, _key, fk in CHILDREN.get(typ, []):
                ctx.run(f"DELETE FROM {ctable} WHERE {fk} = ?", (lid,))
            ctx.run(f"DELETE FROM {table} WHERE id = ?", (lid,))
    ctx.run("INSERT OR REPLACE INTO sync_tombstones (uuid, type, ts) VALUES (?, ?, ?)", (u, typ, ts))
    _mark_applied(ctx, u, ts)
    ctx.stats["applied"] += 1


def apply_batch(ctx, records) -> None:
    """Applica i record arrivati: prima le modifiche (genitori prima), poi le cancellazioni (figli prima)."""
    latest = {}
    for r in records:
        key = (r["t"], r["id"])
        old = latest.get(key)
        if old is None or r["ts"] > old["ts"] or (r["ts"] == old["ts"] and r.get("del")):
            latest[key] = r
    ups = sorted((r for r in latest.values() if not r.get("del")), key=lambda r: (ORDER[r["t"]], r["ts"]))
    dels = sorted((r for r in latest.values() if r.get("del")), key=lambda r: (-ORDER[r["t"]], r["ts"]))
    for r in ups:
        _apply_upsert(ctx, r)
    for r in dels:
        _apply_delete(ctx, r)


# ---------- Cloud: libreria, segmenti, ciclo completo ----------

def _segments(storage, lib, dev):
    folder = f"{ROOT}/{lib}/devices/{dev}"
    out = []
    for name in storage.list_files(folder):
        m = re.fullmatch(r"seg-(\d+)\.jsonl\.gz", name)
        if m:
            out.append((int(m.group(1)), f"{folder}/{name}"))
    return sorted(out)


def _encode(records) -> bytes:
    buf = io.BytesIO()
    with gzip.GzipFile(fileobj=buf, mode="wb", mtime=0) as f:
        for r in records:
            f.write((json.dumps(r, sort_keys=True, ensure_ascii=True, separators=(",", ":")) + "\n").encode("utf-8"))
    return buf.getvalue()


def _decode(data) -> list:
    # si divide solo sui "\n": splitlines() spezzerebbe anche su U+2028, U+0085 e simili, che possono stare nei testi
    return [json.loads(line) for line in gzip.decompress(data).decode("utf-8").split("\n") if line.strip()]


COMPACT_FROM = 10  # con almeno tanti segmenti propri si compattano


def _compacted_upto(storage, lib, dev) -> int:
    raw = storage.read(f"{ROOT}/{lib}/devices/{dev}/compacted.json")
    return json.loads(raw)["upto"] if raw else 0


def compact(storage, lib, dev) -> int:
    """Riunisce i segmenti di un dispositivo (solo i propri) tenendo di ogni record la versione più recente.
    Il risultato prende il numero dell'ultimo, così chi era rimasto indietro lo legge lo stesso."""
    seg = _segments(storage, lib, dev)
    if len(seg) < COMPACT_FROM:
        return 0
    latest = {}
    for _n, path in seg:
        for r in _decode(storage.read(path)):
            key = (r["t"], r["id"])
            old = latest.pop(key, None)
            latest[key] = old if old and old["ts"] > r["ts"] else r
    last, target = seg[-1]
    # prima il segnale che autorizza il salto di numeri, poi il contenuto, infine le eliminazioni
    storage.write(f"{ROOT}/{lib}/devices/{dev}/compacted.json", json.dumps({"upto": last}).encode("utf-8"))
    storage.write(target, _encode(latest.values()))
    for _n, path in seg[:-1]:
        storage.delete(path)
    return len(seg) - 1


def _reset_cursors(ctx) -> None:
    """Riparte da zero con questo cloud (o questo dispositivo): rilegge tutto e rimanda tutto."""
    ctx.run("DELETE FROM sync_meta WHERE key LIKE 'cursor:%' OR key IN ('push_ts', 'seq')")
    ctx.run("DELETE FROM sync_applied")
    ctx.stats["full_resync"] = True


def _ensure_library(ctx, storage, device_id, adopt, name):
    """Sceglie la libreria nel cloud. Ogni cloud ha un proprio cloud_id in library.json: se è diverso da quello
    con cui questo database ha sincronizzato l'ultima volta (altro servizio, altro account, cloud svuotato),
    si ricomincia con un invio completo, perché i contatori locali valevano per l'altro cloud."""
    run = ctx.run
    lib = ss.library_id(run)
    raw = storage.read(f"{ROOT}/{lib}/library.json")
    if raw is None:
        others = storage.list_dirs(ROOT)
        if others and lib not in others and adopt != NEW_LIBRARY:
            if adopt is None:
                raise SyncError("Nel cloud c'è già un'altra libreria (" + ", ".join(others)
                                + "): per collegarti indica quale usare.")
            if adopt not in others:
                raise SyncError(f"La libreria {adopt} non esiste nel cloud.")
            _set_meta(ctx, "library_id", adopt)
            lib = adopt
            raw = storage.read(f"{ROOT}/{lib}/library.json")
    info = json.loads(raw.decode("utf-8")) if raw else None
    if info is None:  # libreria nuova in questo cloud
        info = {"library_id": lib, "name": name or "", "schema": ss.SCHEMA_VERSION, "created": _now(),
                "cloud_id": str(uuid.uuid4())}
        storage.write(f"{ROOT}/{lib}/library.json", _canon(info).encode("utf-8"))
    elif not info.get("cloud_id"):  # creata da una versione precedente
        info["cloud_id"] = str(uuid.uuid4())
        storage.write(f"{ROOT}/{lib}/library.json", _canon(info).encode("utf-8"))
    if _meta(ctx, "cloud_id") != info["cloud_id"]:
        _reset_cursors(ctx)
        _set_meta(ctx, "cloud_id", info["cloud_id"])
    if _meta(ctx, "device") != device_id:  # questa copia del database era di un altro dispositivo
        _reset_cursors(ctx)
        _set_meta(ctx, "device", device_id)
    return lib


def export_schema(run) -> dict:
    """Struttura delle tabelle della libreria (senza quelle di sincronizzazione): chi crea un database
    nuovo, come il telefono, la prende dal cloud e ottiene la stessa struttura del computer."""
    tables = [{"name": n, "sql": q} for n, q in run(
        "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite!_%' ESCAPE '!' "
        "AND name NOT LIKE 'sync!_%' ESCAPE '!' ORDER BY name")]
    indexes = [{"name": n, "table": t, "sql": q} for n, t, q in run(
        "SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL "
        "AND name NOT LIKE 'ux!_%' ESCAPE '!' ORDER BY name")]
    return {"format": 1, "sync_schema": ss.SCHEMA_VERSION, "tables": tables, "indexes": indexes}


def _publish_schema(ctx, storage, lib) -> None:
    data = _canon(export_schema(ctx.run)).encode("utf-8")
    path = f"{ROOT}/{lib}/schema.json"
    if storage.read(path) != data:
        storage.write(path, data)


def _say(progress, text) -> None:
    if progress:
        progress(text)


def _empty_trash(ctx) -> None:
    for path, kind in ctx.trash:
        _remove_file(path, kind, ctx.files_dir)
    ctx.trash = []


def sync(engine, storage, device_id, adopt=None, name=None, files_dir=None, images=True, thumbs=True,
         workers=WORKERS, progress=None) -> dict:
    """Un ciclo completo: scarica e applica ciò che hanno scritto gli altri, poi invia le modifiche locali.
    files_dir è la cartella della libreria (con covers/ e story_images/); di norma quella di comics.db."""
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,40}", device_id or ""):
        raise SyncError("Il nome del dispositivo può contenere solo lettere, numeri, - e _.")
    ss.upgrade_engine(engine)
    files_dir = Path(files_dir) if files_dir else Path(engine.url.database).parent
    stats = None
    pull_ctx = None
    with engine.begin() as conn:
        ctx = Ctx(ss._runner(conn))
        ctx.files_dir = files_dir
        pull_ctx = ctx
        _ensure_tables(ctx.run)
        _say(progress, "Controllo del cloud…")
        lib = _ensure_library(ctx, storage, device_id, adopt, name)
        _publish_schema(ctx, storage, lib)
        ctx.push_ts = int(_meta(ctx, "push_ts", 0))
        records, cursors = [], {}
        for dev in storage.list_dirs(f"{ROOT}/{lib}/devices"):
            cur = int(_meta(ctx, f"cursor:{dev}", 0))
            if dev == device_id:  # dei propri segmenti si leggono solo quelli mai visti (database ripristinato da una copia)
                cur = max(cur, int(_meta(ctx, "seq", 0)))
            new = [(n, p) for n, p in _segments(storage, lib, dev) if n > cur]
            for i, (n, _path) in enumerate(new):
                # all'inizio (nessun segmento ancora letto) i numeri possono partire da qualsiasi valore;
                # dopo, ogni segmento deve seguire il precedente
                previous = new[i - 1][0] if i else (cur if cur > 0 and dev != device_id else None)
                if previous is not None and n != previous + 1 and n != _compacted_upto(storage, lib, dev):
                    raise SyncError(f"Mancano dei segmenti di {dev} (serve uno snapshot, non ancora implementato).")
            for n, path in new:
                records.extend(_decode(storage.read(path)))
                cursors[dev] = n
                ctx.stats["pulled_segments"] += 1
        if records:
            _say(progress, f"Applicazione di {len(records)} record…")
            ss.set_applying(ctx.run, True)
            try:
                apply_batch(ctx, records)
            finally:
                ss.set_applying(ctx.run, False)
        for dev, n in cursors.items():
            _set_meta(ctx, f"cursor:{dev}", n)
        stats = ctx.stats
    _empty_trash(pull_ctx)
    found = {}
    if images:
        _say(progress, "Controllo delle immagini…")
        with engine.begin() as conn:  # prima le impronte delle modifiche locali, poi lo scaricamento
            ctx = Ctx(ss._runner(conn))
            ctx.files_dir = files_dir
            ctx.stats = stats
            found = _refresh_files(ctx, int(_meta(ctx, "push_ts", 0)))
        _materialize(engine, storage, lib, files_dir, stats, workers, progress)

    with engine.begin() as conn:  # invio
        ctx = Ctx(ss._runner(conn))
        ctx.files_dir = files_dir
        ctx.stats = stats
        _say(progress, "Invio delle modifiche…")
        out = collect(ctx, int(_meta(ctx, "push_ts", 0)))
        stats["unreferenced"] = ctx.stats["unreferenced"]
        if images:  # anche senza modifiche: carica gli originali che nel cloud non ci sono ancora
            _upload_images(ctx, storage, lib, found, thumbs, workers, progress)
        if out:
            seg = _segments(storage, lib, device_id)
            seq = max(int(_meta(ctx, "seq", 0)), seg[-1][0] if seg else 0) + 1
            storage.write(f"{ROOT}/{lib}/devices/{device_id}/seg-{seq:06d}.jsonl.gz", _encode(out))
            _set_meta(ctx, "seq", seq)
            _set_meta(ctx, "push_ts", max(r["ts"] for r in out))
            stats["pushed"] = len(out)
        _set_meta(ctx, "last_sync", _now())
    stats["compacted"] = compact(storage, lib, device_id)
    stats["library_id"] = lib
    return stats
