"""Indice completo del Grand Comics Database: codici a barre più dati dell'albo, storie, autori e personaggi.

Uso, dalla cartella backend:
    python build_gcd_full.py "percorso\\dump.db" [--lingue it,en]
Crea data/gcd_completo.db (il file originale viene solo letto).
"""
import argparse
import json
import os
import sqlite3
import zlib
from itertools import groupby
from pathlib import Path

from gcd_index import extract_codes, split_code

OUT = Path(__file__).resolve().parent.parent / "data" / "gcd_completo.db"
ROLES = ("script", "pencils", "inks", "colors", "letters")


def clean(values: dict) -> dict:
    return {k: v for k, v in values.items() if v not in (None, "", [], {}, 0)}


def grouped(cursor):
    """Restituisce una funzione che dà le righe di un albo; le righe arrivano ordinate per albo."""
    groups = groupby(cursor, key=lambda row: row[0])
    current = next(groups, None)

    def take(issue_id):
        nonlocal current
        while current and current[0] < issue_id:
            current = next(groups, None)
        if current and current[0] == issue_id:
            rows = list(current[1])
            current = next(groups, None)
            return rows
        return []

    return take


def build(source: str, languages: list[str]) -> None:
    src = sqlite3.connect(Path(source).resolve().as_uri() + "?mode=ro", uri=True)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    tmp = OUT.with_suffix(".tmp")
    tmp.unlink(missing_ok=True)
    dst = sqlite3.connect(tmp)
    dst.executescript(
        """create table barcodes (barcode text, base text, addon text, issue_id integer,
               series_id integer, series_name text, number text, title text, publisher text);
           create table details (issue_id integer primary key, data blob);"""
    )

    print("1/3 Cerco gli albi con codice a barre…")
    where, params = "", []
    if languages:
        where = f"and l.code in ({','.join('?' * len(languages))})"
        params = languages
    src.execute("create temp table wanted (issue_id integer primary key)")
    issues = src.execute(
        f"""select i.id, i.series_id, s.name, i.number, i.title, p.name, i.barcode,
                   i.key_date, i.price, i.page_count, s.publishing_format, s.color, l.code
            from gcd_issue i
            join gcd_series s on s.id = i.series_id
            left join gcd_publisher p on p.id = s.publisher_id
            left join stddata_language l on l.id = s.language_id
            where i.deleted = 0 and s.deleted = 0 and i.barcode != '' {where}
            order by i.id""",
        params,
    )
    base_data = {}
    for row in issues:
        codes = list(extract_codes(row[6]))
        if not codes:
            continue
        for code in codes:
            dst.execute("insert into barcodes values (?,?,?,?,?,?,?,?,?)",
                        (code, *split_code(code), row[0], row[1], row[2], row[3], row[4], row[5]))
        base_data[row[0]] = clean({
            "date": row[7], "price": row[8], "pages": float(row[9]) if row[9] else None,
            "format": row[10], "color": row[11], "language": row[12], "publisher": row[5],
        })
    src.executemany("insert into wanted values (?)", ((i,) for i in base_data))
    print(f"    {len(base_data)} albi")

    print("2/3 Raccolgo storie, autori e personaggi (può richiedere diversi minuti)…")
    src.execute(
        """create temp table picked as
           select s.id as story_id, s.issue_id from wanted w
           join gcd_story s on s.issue_id = w.issue_id
           join gcd_story_type t on t.id = s.type_id
           where s.deleted = 0 and t.name = 'comic story'"""
    )
    src.execute("create index temp.picked_story on picked(story_id)")
    stories = grouped(src.execute(
        """select s.issue_id, s.id, s.title, s.feature, s.page_count, s.genre, s.synopsis,
                  s.script, s.pencils, s.inks, s.colors, s.letters, s.characters
           from picked k join gcd_story s on s.id = k.story_id
           order by s.issue_id, s.sequence_number"""
    ))
    credits = grouped(src.execute(
        """select k.issue_id, c.story_id, t.name, n.name
           from picked k
           join gcd_story_credit c on c.story_id = k.story_id and c.deleted = 0
           join gcd_credit_type t on t.id = c.credit_type_id
           join gcd_creator_name_detail n on n.id = c.creator_id
           order by k.issue_id"""
    ))
    characters = grouped(src.execute(
        """select k.issue_id, c.story_id, n.name
           from picked k
           join gcd_story_character c on c.story_id = k.story_id and c.deleted = 0
           join gcd_character_name_detail n on n.id = c.character_id
           order by k.issue_id"""
    ))

    print("3/3 Scrivo l'indice…")
    for count, (issue_id, data) in enumerate(base_data.items(), 1):
        who, cast = {}, {}
        for _, story_id, role, name in credits(issue_id):
            who.setdefault((story_id, role), []).append(name)
        for _, story_id, name in characters(issue_id):
            cast.setdefault(story_id, []).append(name)
        found = []
        for row in stories(issue_id):
            story_id = row[1]
            item = {"title": row[2], "feature": row[3], "pages": float(row[4]) if row[4] else None,
                    "genre": row[5], "plot": row[6],
                    "characters": "; ".join(cast.get(story_id, [])) or row[12]}
            for offset, role in enumerate(ROLES):
                # prima i crediti strutturati, altrimenti il campo di testo
                item[role] = "; ".join(who.get((story_id, role), [])) or row[7 + offset]
            found.append(clean(item))
        data["stories"] = found
        blob = zlib.compress(json.dumps(data, ensure_ascii=False).encode("utf-8"), 9)
        dst.execute("insert into details values (?,?)", (issue_id, blob))
        if count % 20000 == 0:
            print(f"    {count} albi…")

    dst.execute("create index idx_barcode on barcodes(barcode)")
    dst.execute("create index idx_base on barcodes(base)")
    dst.commit()
    with_stories = sum(1 for d in base_data.values() if d.get("stories"))
    dst.close()
    src.close()
    os.replace(tmp, OUT)
    print(f"Fatto: {OUT}")
    print(f"Albi: {len(base_data)}, con storie: {with_stories}, dimensione: {OUT.stat().st_size / 1e6:.0f} MB")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("dump")
    parser.add_argument("--lingue", default="", help="codici lingua separati da virgola, per esempio it,en")
    args = parser.parse_args()
    build(args.dump, [x.strip().lower() for x in args.lingue.split(",") if x.strip()])
