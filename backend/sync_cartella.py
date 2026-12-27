"""Sincronizza una libreria con una cartella usata come finto cloud (prova del passo 2, senza interfaccia).

Uso da backend/ (con l'ambiente attivo):
    python sync_cartella.py "C:\\...\\libraries\\Principale\\comics.db" "C:\\dev\\prova-sync\\cloud" --dispositivo PC
    python sync_cartella.py "C:\\...\\libraries\\Telefono\\comics.db" "C:\\dev\\prova-sync\\cloud" --dispositivo TEL --adotta ID_LIBRERIA

--adotta serve la prima volta su una libreria che deve unirsi a quella già presente nella cartella
(l'ID lo trovi in library_id con ispeziona_sync.py oppure nel messaggio di errore).
"""
import argparse
import sys
from pathlib import Path

import sync_engine as se
import sync_schema as ss

ETICHETTE = [
    ("pulled_segments", "segmenti letti"), ("applied", "record applicati"), ("ignored", "record ignorati"),
    ("merged", "serie fuse"), ("conflicts", "conflitti registrati"), ("refused_deletes", "cancellazioni rifiutate"),
    ("orphans", "record orfani scartati"), ("unreferenced", "record non inviati (riferimenti mancanti)"),
    ("pushed", "record inviati"), ("images_up", "immagini caricate nel cloud"), ("images_down", "immagini scaricate"),
    ("missing_files", "immagini dichiarate ma senza file sul disco"),
]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("database", help="percorso di comics.db")
    ap.add_argument("cartella", help="cartella che fa da cloud")
    ap.add_argument("--dispositivo", required=True, help="nome di questo dispositivo (lettere, numeri, - _)")
    ap.add_argument("--adotta", help="ID della libreria del cloud a cui collegarsi")
    ap.add_argument("--nome", help="nome della libreria (solo al primo invio)")
    ap.add_argument("--mancanti", action="store_true", help="elenca le immagini dichiarate dal database ma senza file e termina")
    ap.add_argument("--senza-immagini", action="store_true", help="non inviare né scaricare copertine e immagini delle storie")
    ap.add_argument("--senza-miniature", action="store_true", help="non creare le miniature per il telefono")
    ap.add_argument("--parallelo", type=int, default=se.WORKERS, help="trasferimenti di immagini in parallelo")
    args = ap.parse_args()

    db = Path(args.database)
    if not db.is_file():
        print(f"Database non trovato: {db}")
        return 1
    engine = se.LocalEngine(db)
    if args.mancanti:
        elenco = se.missing_images(engine)
        print(f"Immagini senza file: {len(elenco)}")
        for tabella, rid, url in elenco[:50]:
            print(f"  {tabella} {rid}: {url}")
        return 0
    storage = se.FolderStorage(args.cartella)
    try:
        stats = se.sync(engine, storage, args.dispositivo, adopt=args.adotta, name=args.nome or db.parent.name,
                          images=not args.senza_immagini, thumbs=not args.senza_miniature,
                          workers=args.parallelo, progress=lambda testo: print("  " + testo, flush=True))
    except se.SyncError as exc:
        print(f"Sincronizzazione non eseguita: {exc}")
        return 2
    print(f"Libreria: {stats['library_id']}")
    if stats["full_resync"]:
        print("  primo collegamento a questo cloud (o dispositivo nuovo): invio completo")
    for chiave, testo in ETICHETTE:
        print(f"  {testo}: {stats[chiave]}")
    for url in stats["missing_examples"]:
        print(f"    esempio senza file: {url}")
    with engine.connect() as conn:
        print(f"  impronta del contenuto: {se.content_digest(ss._runner(conn))}  (uguale su due copie = identiche)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
