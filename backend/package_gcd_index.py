r"""Prepara l'indice dei codici a barre del Grand Comics Database per la pubblicazione.

Uso, dalla cartella backend:
    .\.venv\Scripts\python.exe package_gcd_index.py            (versione = data di oggi)
    .\.venv\Scripts\python.exe package_gcd_index.py --version 2026-12

Legge data/gcd_barcodes.db e crea, in release/gcd-index/:
    gcd_barcodes.db.gz   l'indice compresso
    gcd-index.json       informazioni sul file: versione, dimensioni, impronte di controllo, licenza
    ATTRIBUZIONE.txt     testo da incollare nelle note della Release
"""
import argparse
import gzip
import hashlib
import json
import shutil
import sqlite3
from datetime import date
from pathlib import Path

from db import DATA_DIR

SOURCE = DATA_DIR / "gcd_barcodes.db"
OUT = Path(__file__).resolve().parent.parent / "release" / "gcd-index"
LICENSE_NAME = "CC BY-SA 4.0"
LICENSE_URL = "https://creativecommons.org/licenses/by-sa/4.0/"

TERMS_URL = "https://docs.comics.org/wiki/GCD_Board_Votes_-_2009#Data_License_and_proper_credit_in_derived_works"


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def table_counts(path: Path) -> dict:
    con = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)
    try:
        names = [
            row[0]
            for row in con.execute(
                "select name from sqlite_master where type='table' and name not like 'sqlite_%'"
            )
        ]
        return {name: con.execute(f'select count(*) from "{name}"').fetchone()[0] for name in names}
    finally:
        con.close()


def package_full(version: str) -> None:
    """L'indice completo (trame e autori), se è stato creato con build_gcd_full.py."""
    source = DATA_DIR / "gcd_completo.db"
    if not source.exists():
        print("  indice completo non presente: non preparato")
        return
    packed = OUT / "gcd_completo.db.gz"
    with source.open("rb") as src, packed.open("wb") as raw:
        with gzip.GzipFile(filename="", mode="wb", fileobj=raw, compresslevel=9, mtime=0) as out:
            shutil.copyfileobj(src, out, 1 << 20)
    info = {
        "app": "Fumettario", "kind": "gcd-full-index", "format": 1, "version": version, "file": packed.name,
        "size": source.stat().st_size, "sha256": sha256(source),
        "size_gz": packed.stat().st_size, "sha256_gz": sha256(packed),
        "source": "Grand Comics Database (https://www.comics.org)", "license": LICENSE_NAME, "license_url": LICENSE_URL,
    }
    (OUT / "gcd-full.json").write_text(json.dumps(info, indent=2), encoding="utf-8")
    print(f"  indice completo: {info['size'] / 1e6:.1f} MB (gcd_completo.db.gz e gcd-full.json)")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--version", default=date.today().isoformat(), help="versione dell'indice (predefinita: oggi)")
    args = parser.parse_args()

    if not SOURCE.exists():
        raise SystemExit(f"Non trovo {SOURCE}. Costruiscilo prima con build_gcd_index.py.")
    OUT.mkdir(parents=True, exist_ok=True)

    packed = OUT / "gcd_barcodes.db.gz"
    with SOURCE.open("rb") as src, packed.open("wb") as raw:
        # mtime=0: lo stesso indice dà sempre lo stesso file compresso
        with gzip.GzipFile(filename="", mode="wb", fileobj=raw, compresslevel=9, mtime=0) as out:
            shutil.copyfileobj(src, out, 1 << 20)

    info = {
        "app": "Fumettario",
        "kind": "gcd-barcode-index",
        "format": 1,
        "version": args.version,
        "file": packed.name,
        "size": SOURCE.stat().st_size,
        "sha256": sha256(SOURCE),  # impronta del database già decompresso
        "size_gz": packed.stat().st_size,
        "sha256_gz": sha256(packed),  # impronta del file scaricato
        "tables": table_counts(SOURCE),
        "source": "Grand Comics Database (https://www.comics.org)",
        "license": LICENSE_NAME,
        "license_url": LICENSE_URL,
        "terms_url": TERMS_URL,
    }
    (OUT / "gcd-index.json").write_text(json.dumps(info, indent=2, ensure_ascii=False), encoding="utf-8")
    (OUT / "ATTRIBUZIONE.txt").write_text(
        f"Indice dei codici a barre di Fumettario, versione {args.version}.\n\n"
        "Dati: Grand Comics Database™ (GCD), https://www.comics.org\n"
        f"Licenza dei dati: {LICENSE_NAME} ({LICENSE_URL})\n"
        f"Condizioni d'uso dei dati: {TERMS_URL}\n\n"
        "Questi file sono opere derivate: codici a barre e riferimenti agli albi (serie, numero, titolo, editore) e, "
        "nell'indice completo, dati di pubblicazione, storie, trame, autori e personaggi, estratti dal dump «Public / Non-Commercial use» del GCD e "
        f"riorganizzati. Viene distribuito con la stessa licenza ({LICENSE_NAME}) e con l'attribuzione al GCD.\n"
        "Chi usa questi dati deve attribuirli al GCD e collegarsi a https://www.comics.org.\n\n"
        "Il nome Grand Comics Database™, la sigla GCD e il logo sono marchi dei rispettivi titolari: "
        "questo progetto non è affiliato né approvato dal GCD. "
        "Le copertine non sono incluse: appartengono ai rispettivi editori.\n",
        encoding="utf-8",
    )
    mb = 1024 * 1024
    print(f"Fatto: {OUT}")
    print(f"  database {info['size'] / mb:.1f} MB  ->  compresso {info['size_gz'] / mb:.1f} MB")
    print(f"  tabelle: {info['tables']}")
    package_full(args.version)


if __name__ == "__main__":
    main()