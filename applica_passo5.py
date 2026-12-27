"""Applica ai file esistenti le modifiche del passo 5 (interfaccia della sincronizzazione).

Uso, dalla cartella del progetto (quella che contiene backend, frontend e locales):
    python applica_passo5.py
Ogni file modificato viene copiato prima come <nome>.prima-passo5. Se un punto di ancoraggio non si trova
(o il file è già stato modificato) lo script si ferma senza toccare nulla.
"""
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path.cwd()

# ---- traduzioni (italiano -> inglese); si aggiungono solo quelle che mancano ----
TRANSLATIONS = {
    "Ultima sincronizzazione di questo archivio:": "Last sync of this archive:",
    "Servizio cloud": "Cloud service",
    "Nessuno (solo su questo computer)": "None (this computer only)",
    "Google Drive": "Google Drive",
    "Cartella sincronizzata": "Synced folder",
    "Account Locale": "Local Account",
    "Stato del collegamento": "Connection status",
    "Caricamento…": "Loading…",
    "I tuoi dati e le copertine restano su questo computer: nessun servizio cloud è collegato.": "Your data and covers stay on this computer: no cloud service is connected.",
    "Google Drive è collegato.": "Google Drive is connected.",
    "Scollega": "Disconnect",
    "Manca l'ID client di Google: inseriscilo qui sotto, in «Avanzate».": "The Google client ID is missing: enter it below, under “Advanced”.",
    "Collega Google Drive": "Connect Google Drive",
    "In attesa dell'accesso nel browser…": "Waiting for sign-in in the browser…",
    "Apri la pagina di accesso di Google": "Open the Google sign-in page",
    "L'accesso si completa su questo computer: usa Fumettario dal computer su cui è installato.": "Sign-in is completed on this computer: use Fumettario from the computer where it is installed.",
    "Avanzate": "Advanced",
    "Stai usando l'ID client incorporato in Fumettario.": "You are using the client ID built into Fumettario.",
    "Serve solo per usare un tuo progetto Google Cloud (gratuito, senza carta di credito).": "Only needed to use your own Google Cloud project (free, no credit card).",
    "ID client di Google": "Google client ID",
    "Segreto del client (se richiesto)": "Client secret (if required)",
    "Salva l'ID client": "Save the client ID",
    "Rimuovi il mio ID client": "Remove my client ID",
    "Usa questa cartella": "Use this folder",
    "Indica una cartella che Dropbox, OneDrive, Google Drive o Syncthing tengono già allineata sui tuoi computer. Funziona solo fra computer.": "Choose a folder that Dropbox, OneDrive, Google Drive or Syncthing already keep in sync across your computers. It only works between computers.",
    "Sincronizzazione": "Sync",
    "Archivio:": "Archive:",
    "Questo archivio nel cloud": "This archive in the cloud",
    "Invia come nuova libreria": "Send as a new library",
    "Se scegli una libreria esistente, i dati dei due archivi vengono uniti.": "If you choose an existing library, the data of the two archives is merged.",
    "Sincronizza ora": "Sync now",
    "Annulla": "Cancel",
    "Sincronizzazione in corso": "Sync in progress",
    "Sincronizzazione annullata.": "Sync cancelled.",
    "Sincronizzazione completata.": "Sync completed.",
    "Modifiche ricevute": "Changes received",
    "Modifiche inviate": "Changes sent",
    "Immagini scaricate": "Images downloaded",
    "Immagini caricate": "Images uploaded",
    "Conflitti risolti": "Conflicts resolved",
    "Primo collegamento a questo cloud: sono stati scambiati tutti i dati.": "First connection to this cloud: all data was exchanged.",
    "In caso di modifiche contemporanee è stata tenuta la più recente.": "For simultaneous edits, the most recent one was kept.",
    "immagini indicate nell'archivio non hanno più il file su questo computer.": "images listed in the archive no longer have their file on this computer.",
    # messaggi del server mostrati nell'interfaccia
    "Avvio…": "Starting…",
    "Controllo del cloud…": "Checking the cloud…",
    "Applicazione di {0} record…": "Applying {0} records…",
    "Controllo delle immagini…": "Checking images…",
    "Invio delle modifiche…": "Sending changes…",
    "Annullamento in corso…": "Cancelling…",
    "Immagini caricate nel cloud: {0}/{1}": "Images uploaded to the cloud: {0}/{1}",
    "Immagini scaricate: {0}/{1}": "Images downloaded: {0}/{1}",
    "Indica la cartella da usare.": "Enter the folder to use.",
    "Indica il percorso completo della cartella.": "Enter the full path of the folder.",
    "La cartella non esiste.": "The folder does not exist.",
    "Scegli una cartella fuori dai dati di Fumettario.": "Choose a folder outside Fumettario's data.",
    "Non posso scrivere in questa cartella.": "I can't write to this folder.",
    "L'ID client non è valido.": "The client ID is not valid.",
    "Servizio non valido": "Invalid service",
    "Manca l'ID client di Google: inseriscilo in Avanzate.": "The Google client ID is missing: enter it under Advanced.",
    "Nessun database aperto": "No database is open",
    "Una sincronizzazione è già in corso.": "A sync is already running.",
    "Scegli la libreria del cloud a cui collegarti.": "Choose the cloud library to link to.",
    "Modalità non valida.": "Invalid mode.",
    "Il database è occupato: riprova tra qualche istante.": "The database is busy: try again in a moment.",
    "Errore del database durante la sincronizzazione.": "Database error during sync.",
    "Errore imprevisto durante la sincronizzazione.": "Unexpected error during sync.",
    "Google Drive non è collegato.": "Google Drive is not connected.",
    "La cartella sincronizzata non esiste più.": "The synced folder no longer exists.",
    "Nessun servizio cloud scelto.": "No cloud service chosen.",
    "L'accesso a Google non è più valido: collega di nuovo l'account.": "Google access is no longer valid: connect the account again.",
    "Tempo scaduto: l'accesso a Google non è stato completato.": "Time ran out: Google sign-in was not completed.",
    "Lo spazio su Google Drive è esaurito.": "Google Drive storage is full.",
    "Google Drive non risponde: riprova più tardi.": "Google Drive is not responding: try again later.",
    "Google non ha restituito il permesso di accesso permanente: riprova l'accesso.": "Google did not return permanent access: try signing in again.",
    "Accesso a Google annullato ({0}).": "Google sign-in cancelled ({0}).",
    "Google Drive ha risposto {0}: {1}": "Google Drive replied {0}: {1}",
    "Google Drive non ha concesso l'accesso ({0}): {1}": "Google Drive denied access ({0}): {1}",
    "Google ha rifiutato l'accesso ({0}): {1}": "Google refused access ({0}): {1}",
    "Nel cloud c'è già un'altra libreria ({0}): per collegarti indica quale usare.": "The cloud already has another library ({0}): choose which one to link to.",
    "La libreria {0} non esiste nel cloud.": "Library {0} does not exist in the cloud.",
    "Mancano dei segmenti di {0} (serve uno snapshot, non ancora implementato).": "Segments from {0} are missing (a snapshot is needed, not implemented yet).",
}

API_NEW = """  syncStatus: () => request('/api/sync/status'),
  syncSetProvider: (data) => request('/api/sync/provider', send('PUT', data)),
  syncSetGoogleClient: (data) => request('/api/sync/google/client', send('PUT', data)),
  syncClearGoogleClient: () => request('/api/sync/google/client', { method: 'DELETE' }),
  syncGoogleConnect: () => request('/api/sync/google/connect', { method: 'POST' }),
  syncGoogleDisconnect: () => request('/api/sync/google/disconnect', { method: 'POST' }),
  syncLibraries: () => request('/api/sync/libraries'),
  syncRun: (data) => request('/api/sync/run', send('POST', data)),
  syncCancel: () => request('/api/sync/cancel', { method: 'POST' }),
"""

CSS_NEW = """
/* Sincronizzazione & Cloud */
.acc-stack { display: grid; gap: .5rem; }
.acc-line { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.acc-wide { width: 100%; max-width: 28rem; }
.acc-details { padding: .4rem .7rem; border: 1px dashed #8886; border-radius: 6px; }
.acc-details > summary { cursor: pointer; font-weight: 600; }
.acc-details[open] > summary { margin-bottom: .5rem; }
"""

STATE_OLD = """              <section className="acc-section">
                <h3>Stato del collegamento</h3>
                <p>
                  <span className="acc-badge" id="link-state">Account Locale</span>
                </p>
                <p className="acc-hint">I tuoi dati e le copertine restano su questo computer: nessun servizio cloud è collegato.</p>
              </section>
"""
CLOUD_OLD = """
              <section className="acc-section">
                <h3>Cloud</h3>
                <button type="button" disabled title="Non ancora disponibile">Collega Account Cloud / Backup remoto</button>
                <p className="acc-hint">Non ancora disponibile: in preparazione. Per ora puoi usare i backup locali (Strumenti → Impostazioni).</p>
              </section>
"""


def read(path: Path):
    raw = path.read_bytes().decode("utf-8")
    return raw.replace("\r\n", "\n"), "\r\n" in raw


def once(text: str, old: str, name: str) -> None:
    if text.count(old) != 1:
        raise SystemExit(f"Punto non trovato (o ripetuto) in {name}:\n{old[:120]!r}\nNessun file è stato modificato.")


def main() -> None:
    files = {
        "api": ROOT / "frontend/src/api.js",
        "dlg": ROOT / "frontend/src/components/AccountDialog.jsx",
        "css": ROOT / "frontend/src/styles/account.css",
        "main": ROOT / "backend/main.py",
        "loc": ROOT / "locales/en_US.json",
    }
    needed = [ROOT / "frontend/src/components/CloudPanel.jsx", ROOT / "backend/sync_service.py", ROOT / "backend/routers/sync.py"]
    for path in [*files.values(), *needed]:
        if not path.is_file():
            raise SystemExit(f"Manca il file: {path}\nCopia prima i file nuovi nelle cartelle indicate.")
    data = {key: read(path) for key, path in files.items()}
    for key, (text, _crlf) in data.items():
        if "syncStatus" in text or "CloudPanel" in text or "cloud_sync" in text or "Last sync of this archive:" in text:
            raise SystemExit(f"Le modifiche sembrano già applicate in {files[key].name}. Nessun file è stato modificato.")

    api, dlg, css, main_py, loc = (data[k][0] for k in ("api", "dlg", "css", "main", "loc"))
    anchor_api = "  accountStorage: () => request('/api/account/storage'),\n"
    once(api, anchor_api, "api.js")
    once(dlg, "import { UsersPanel } from './UsersPanel'\n", "AccountDialog.jsx")
    once(dlg, STATE_OLD, "AccountDialog.jsx (sezione Stato del collegamento)")
    once(dlg, CLOUD_OLD, "AccountDialog.jsx (sezione Cloud)")
    once(main_py, "from security_headers import SecurityHeaders\n", "main.py")
    once(main_py, "app.include_router(print_api.router)\n", "main.py")
    try:
        parsed = json.loads(loc)
        strings = parsed["strings"]
    except (ValueError, KeyError) as exc:
        raise SystemExit(f"en_US.json non è leggibile: {exc}") from exc

    out = {}
    out["api"] = api.replace(anchor_api, anchor_api + API_NEW)
    new_dlg = dlg.replace("import { UsersPanel } from './UsersPanel'\n",
                          "import { UsersPanel } from './UsersPanel'\nimport { CloudPanel } from './CloudPanel'\n")
    new_dlg = new_dlg.replace(STATE_OLD, "              <CloudPanel />\n").replace(CLOUD_OLD, "")
    out["dlg"] = new_dlg
    out["css"] = css.rstrip("\n") + "\n" + CSS_NEW
    new_main = main_py.replace("from security_headers import SecurityHeaders\n",
                               "from routers import sync as cloud_sync\nfrom security_headers import SecurityHeaders\n")
    out["main"] = new_main.replace("app.include_router(print_api.router)\n",
                                   "app.include_router(print_api.router)\napp.include_router(cloud_sync.router)\n")

    missing = {k: v for k, v in TRANSLATIONS.items() if k not in strings}
    end = loc.rstrip().rfind("}")  # parentesi finale del file
    inner_end = loc.rfind("}", 0, end)  # parentesi che chiude "strings"
    head = loc[:inner_end].rstrip()
    body = "".join(f",\n    {json.dumps(k, ensure_ascii=False)}: {json.dumps(v, ensure_ascii=False)}" for k, v in missing.items())
    new_loc = head + body + "\n  }\n}\n" if missing else loc
    try:
        check = json.loads(new_loc)
    except ValueError as exc:
        raise SystemExit(f"Non riesco ad aggiungere le traduzioni in modo valido: {exc}\nNessun file è stato modificato.") from exc
    if any(check["strings"].get(k) != v for k, v in {**strings, **missing}.items()):
        raise SystemExit("Le traduzioni esistenti sarebbero cambiate: mi fermo. Nessun file è stato modificato.")
    out["loc"] = new_loc

    for key, path in files.items():
        shutil.copy2(path, path.with_name(path.name + ".prima-passo5"))
        text = out[key]
        path.write_bytes((text.replace("\n", "\r\n") if data[key][1] else text).encode("utf-8"))
        print(f"Modificato: {path.relative_to(ROOT)}")
    print(f"Traduzioni aggiunte: {len(missing)}")
    print("Fatto. Ora: npm run build e npx eslint src (in frontend), poi riavvia il backend.")


if __name__ == "__main__":
    main()
