import json
import os
import re
import sqlite3
import zlib
from collections import Counter
from pathlib import Path
from typing import Optional
from db import DATA_DIR

INDEX_PATH = DATA_DIR / "gcd_barcodes.db"
FULL_PATH = DATA_DIR / "gcd_completo.db"  # facoltativo, creato da build_gcd_full.py
VALID_LENGTHS = {12, 13, 14, 15, 17, 18}


def split_code(code: str):
    """Separa il codice base dall'eventuale supplemento di 2 o 5 cifre."""
    if len(code) in (17, 18):
        return code[:-5], code[-5:]
    if len(code) in (14, 15):
        return code[:-2], code[-2:]
    return code, ""


def extract_codes(raw: str):
    for part in re.split(r"[;,\n]", raw or ""):
        code = re.sub(r"\D", "", part)
        if len(code) in VALID_LENGTHS:
            yield code


def lead_number(number: Optional[str]) -> Optional[int]:
    match = re.match(r"\s*(\d+)", number or "")
    return int(match.group(1)) if match else None


def build_index(dump_path: str) -> int:
    src = sqlite3.connect(Path(dump_path).resolve().as_uri() + "?mode=ro", uri=True)
    INDEX_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = INDEX_PATH.with_suffix(".tmp")
    if tmp_path.exists():
        tmp_path.unlink()
    dst = sqlite3.connect(tmp_path)
    dst.execute(
        """create table barcodes (
            barcode text not null, base text not null, addon text not null,
            issue_id integer, series_id integer, series_name text,
            number text, title text, publisher text)"""
    )
    rows = src.execute(
        """select i.id, i.series_id, s.name, i.number, i.title, p.name, i.barcode
           from gcd_issue i
           join gcd_series s on s.id = i.series_id
           left join gcd_publisher p on p.id = s.publisher_id
           where i.deleted = 0 and s.deleted = 0
             and i.barcode is not null and i.barcode != ''"""
    )
    batch, count = [], 0
    for issue_id, series_id, series_name, number, title, publisher, raw in rows:
        for code in extract_codes(raw):
            base, addon = split_code(code)
            batch.append(
                (code, base, addon, issue_id, series_id, series_name, number, title, publisher)
            )
        if len(batch) >= 50000:
            dst.executemany("insert into barcodes values (?,?,?,?,?,?,?,?,?)", batch)
            count += len(batch)
            batch = []
            print(count, "codici…")
    if batch:
        dst.executemany("insert into barcodes values (?,?,?,?,?,?,?,?,?)", batch)
        count += len(batch)
    dst.execute("create index idx_barcode on barcodes(barcode)")
    dst.execute("create index idx_base on barcodes(base)")
    dst.commit()
    dst.close()
    src.close()
    os.replace(tmp_path, INDEX_PATH)
    return count


def gcd_details(issue_id: int) -> Optional[dict]:
    """Dati completi dell'albo, se l'indice completo c'è e lo contiene."""
    if not FULL_PATH.exists():
        return None
    db = sqlite3.connect(FULL_PATH.as_uri() + "?mode=ro", uri=True)
    try:
        row = db.execute("select data from details where issue_id = ?", (issue_id,)).fetchone()
        return json.loads(zlib.decompress(row[0])) if row else None
    finally:
        db.close()


def gcd_lookup(raw: str) -> Optional[dict]:
    code = re.sub(r"\D", "", raw or "")
    if len(code) not in VALID_LENGTHS or not INDEX_PATH.exists():
        return None
    db = sqlite3.connect(INDEX_PATH.as_uri() + "?mode=ro", uri=True)
    try:
        row = db.execute(
            "select issue_id, series_name, number, title, publisher "
            "from barcodes where barcode = ? limit 1",
            (code,),
        ).fetchone()
        if row:
            return {
                "exact": True,
                "issue_id": row[0],
                "series_title": row[1],
                "number": row[2],
                "title": row[3],
                "publisher": row[4],
            }

        base, addon = split_code(code)
        if not addon:
            return None
        rows = db.execute(
            "select series_name, number, addon from barcodes where base = ? limit 300",
            (base,),
        ).fetchall()
        if not rows:
            return None

        series_title = Counter(r[0] for r in rows).most_common(1)[0][0]
        same = [(n, a) for s, n, a in rows if s == series_title]
        matching = sum(
            1
            for n, a in same
            if len(a) == 5 and a[1:].isdigit() and lead_number(n) == int(a[1:])
        )
        verified = len(same) >= 3 and matching / len(same) >= 0.8

        suggested = None
        if verified and len(addon) == 5 and addon[1:].isdigit() and int(addon[1:]) > 0:
            suggested = str(int(addon[1:]))
        return {
            "exact": False,
            "series_title": series_title,
            "suggested_number": suggested,
            "verified": verified,
        }
    finally:
        db.close()