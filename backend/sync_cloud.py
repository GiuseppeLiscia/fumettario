"""Sincronizza una libreria con Google Drive (cartella nascosta dell'app), da riga di comando.

Uso da backend/ (con l'ambiente attivo):
    python sync_cloud.py configura --client-id ID_CLIENT [--client-secret SEGRETO]
    python sync_cloud.py accedi
    python sync_cloud.py librerie
    python sync_cloud.py sincronizza "C:\\...\\comics.db" --dispositivo PC [--adotta ID_LIBRERIA]
    python sync_cloud.py stato
    python sync_cloud.py token [--copia]       token di accesso (vale circa un'ora) per la prova sul telefono
    python sync_cloud.py esci

La configurazione e i token stanno in ~/.fumettario-cloud/google.json (oppure nella cartella indicata
da --cartella-config o dalla variabile FUMETTARIO_CLOUD_DIR).
"""
import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

import cloud_google as cg
import sync_engine as se
import sync_schema as ss
from sync_cartella import ETICHETTE


def _auth(args) -> cg.GoogleAuth:
    base = Path(args.cartella_config or os.environ.get("FUMETTARIO_CLOUD_DIR") or Path.home() / ".fumettario-cloud")
    return cg.GoogleAuth(base / "google.json")


def cmd_configura(args, auth) -> int:
    auth.configure(args.client_id, args.client_secret)
    print("Configurazione salvata. Ora esegui: python sync_cloud.py accedi")
    return 0


def cmd_accedi(args, auth) -> int:
    login = cg.LoopbackLogin(auth)
    print("Si apre il browser per l'accesso a Google. Se non si apre, copia questo indirizzo nel browser:")
    print(login.url)
    if not args.senza_browser:
        login.open_browser()
    login.wait(timeout=args.attesa)
    print("Google Drive collegato.")
    return 0


def cmd_stato(args, auth) -> int:
    print(f"Client ID configurato: {'sì' if auth.configured else 'no'}")
    print(f"Google Drive collegato: {'sì' if auth.connected else 'no'}")
    return 0


def cmd_token(args, auth) -> int:
    """Token di accesso valido per circa un'ora: dà accesso alla cartella dell'app su Drive, da non condividere."""
    token = auth.access_token()
    if args.copia and sys.platform == "win32":
        subprocess.run(["clip"], input=token.encode("ascii"), check=True)
        print(f"Token copiato negli appunti ({len(token)} caratteri). Vale circa un'ora: non condividerlo.")
    else:
        print(token)
    return 0


def cmd_esci(args, auth) -> int:
    auth.disconnect()
    print("Google Drive scollegato su questo computer (i dati nel cloud restano).")
    return 0


def cmd_librerie(args, auth) -> int:
    storage = cg.GoogleDriveStorage(auth)
    ids = storage.list_dirs(se.ROOT)
    print(f"Librerie nel cloud: {len(ids)}")
    for lib in ids:
        raw = storage.read(f"{se.ROOT}/{lib}/library.json")
        name = json.loads(raw.decode("utf-8")).get("name", "") if raw else ""
        devices = storage.list_dirs(f"{se.ROOT}/{lib}/devices")
        print(f"  {lib}  nome: {name or '-'}  dispositivi: {', '.join(devices) or '-'}")
    return 0


def cmd_sincronizza(args, auth) -> int:
    db = Path(args.database)
    if not db.is_file():
        print(f"Database non trovato: {db}")
        return 1
    engine = se.LocalEngine(db)
    stats = se.sync(engine, cg.GoogleDriveStorage(auth), args.dispositivo, adopt=args.adotta,
                    name=args.nome or db.parent.name, images=not args.senza_immagini, thumbs=not args.senza_miniature,
                    workers=args.parallelo, progress=lambda testo: print("  " + testo, flush=True))
    print(f"Libreria: {stats['library_id']}")
    if stats["full_resync"]:
        print("  primo collegamento a questo cloud (o dispositivo nuovo): invio completo")
    for chiave, testo in ETICHETTE:
        print(f"  {testo}: {stats[chiave]}")
    for url in stats["missing_examples"]:
        print(f"    esempio senza file: {url}")
    with engine.connect() as conn:
        print(f"  impronta del contenuto: {se.content_digest(ss._runner(conn))}")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cartella-config", help="cartella di configurazione e token")
    sub = ap.add_subparsers(dest="comando", required=True)
    p = sub.add_parser("configura")
    p.add_argument("--client-id", required=True)
    p.add_argument("--client-secret")
    p = sub.add_parser("accedi")
    p.add_argument("--senza-browser", action="store_true")
    p.add_argument("--attesa", type=int, default=180, help="secondi di attesa della risposta di Google")
    sub.add_parser("stato")
    sub.add_parser("esci")
    p = sub.add_parser("token")
    p.add_argument("--copia", action="store_true", help="su Windows copia il token negli appunti invece di stamparlo")
    sub.add_parser("librerie")
    p = sub.add_parser("sincronizza")
    p.add_argument("database")
    p.add_argument("--dispositivo", required=True)
    p.add_argument("--adotta")
    p.add_argument("--nome")
    p.add_argument("--senza-immagini", action="store_true")
    p.add_argument("--senza-miniature", action="store_true")
    p.add_argument("--parallelo", type=int, default=se.WORKERS, help="trasferimenti di immagini in parallelo")
    args = ap.parse_args()
    auth = _auth(args)
    handler = {"configura": cmd_configura, "accedi": cmd_accedi, "stato": cmd_stato, "esci": cmd_esci,
               "librerie": cmd_librerie, "sincronizza": cmd_sincronizza, "token": cmd_token}[args.comando]
    try:
        return handler(args, auth)
    except (cg.CloudError, se.SyncError) as exc:
        print(f"Operazione non riuscita: {exc}")
        return 2


if __name__ == "__main__":
    sys.exit(main())
