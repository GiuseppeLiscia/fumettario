"""Avvio locale di Fumettario: server solo su questo computer, icona nell'area di notifica e browser."""
import ctypes
import logging
import socket
import sys
import threading
import urllib.request
import webbrowser

import uvicorn

from db import DATA_DIR, RESOURCE_DIR
from main import app

# Porta fissa: le impostazioni del browser (tema, vista, stampa) sono legate all'indirizzo,
# quindi se la porta cambiasse a ogni avvio l'utente le perderebbe.
PORT = 8723
URL = f"http://127.0.0.1:{PORT}"
FROZEN = getattr(sys, "frozen", False)  # True nel programma installato

if FROZEN:  # senza finestra di terminale i messaggi vanno in un file nella cartella dati
    logging.basicConfig(
        filename=DATA_DIR / "fumettario.log",
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
    )


def message(text: str) -> None:
    """Avviso visibile anche senza finestra di terminale."""
    if sys.platform == "win32":
        ctypes.windll.user32.MessageBoxW(0, text, "Fumettario", 0x10)
    else:
        print(text, file=sys.stderr)


def fumettario_running() -> bool:
    """Vero se un altro Fumettario risponde già su questa porta."""
    try:
        with urllib.request.urlopen(f"{URL}/api/health", timeout=1) as reply:
            return reply.status == 200
    except OSError:
        return False


def port_free() -> bool:
    with socket.socket() as sock:
        try:
            sock.bind(("127.0.0.1", PORT))
            return True
        except OSError:
            return False


def run_tray(server) -> bool:
    """Icona vicino all'orologio con «Apri» ed «Esci». Restituisce False se non è disponibile."""
    try:
        import pystray
        from PIL import Image
    except ImportError:
        return False
    icon_file = RESOURCE_DIR / "frontend" / "dist" / "icons" / "icon-192.png"
    if not icon_file.exists():
        return False

    def quit_app(icon, _item=None):
        server.should_exit = True
        icon.stop()

    icon = pystray.Icon(
        "Fumettario",
        Image.open(icon_file),
        "Fumettario",
        pystray.Menu(
            pystray.MenuItem("Apri Fumettario", lambda: webbrowser.open(URL), default=True),
            pystray.MenuItem("Esci", quit_app),
        ),
    )
    icon.run()  # resta qui finché non si sceglie «Esci»
    return True


def main() -> None:
    if "--reset-password" in sys.argv:  # recupero della password: non avvia il programma
        import reset_password

        raise SystemExit(reset_password.main())
    if fumettario_running():  # già avviato: si riapre solo il browser
        webbrowser.open(URL)
        return
    if not port_free():
        message(f"La porta {PORT} è usata da un altro programma. Chiudilo e riprova.")
        return

    options = {"log_config": None} if FROZEN else {}
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=PORT, **options))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    threading.Timer(1.5, lambda: webbrowser.open(URL)).start()

    if run_tray(server):
        thread.join(timeout=5)
    else:  # senza icona il programma resta attivo finché il server gira (Ctrl+C nel terminale)
        thread.join()


if __name__ == "__main__":
    try:
        main()
    except Exception:  # un errore all'avvio non deve sparire nel nulla
        logging.exception("Errore all'avvio")
        message("Fumettario non si è avviato. I dettagli sono nel file fumettario.log nella cartella dei dati.")
        raise