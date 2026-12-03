"""Reimposta la password di un account da questo computer:  Fumettario.exe --reset-password

Serve a chi ha dimenticato la password, anche quella del Proprietario. Non c'è un recupero via email:
la protezione è che bisogna avere accesso al computer e alla cartella dei dati.
"""
import getpass
import logging
import sqlite3
import sys
import urllib.request

from account_rules import AccountError, check_new_password
from db import DATA_DIR

DB_PATH = DATA_DIR / "app.db"  # account e sessioni, comuni a tutti
ROLE_LABELS = {"owner": "Proprietario", "collector": "Collezionista"}
APP_URL = "http://127.0.0.1:8723"  # stesso indirizzo di run.py


def list_accounts(con) -> list:
    rows = con.execute(
        """select u.id, u.username, coalesce(p.role, 'owner')
           from users u left join user_profiles p on p.user_id = u.id
           order by u.id"""
    ).fetchall()
    return [{"id": r[0], "username": r[1], "role": r[2]} for r in rows]


def choose_account(accounts: list, answer: str):
    """Numero dell'elenco o nome utente. Senza risposta: il Proprietario."""
    text = (answer or "").strip()
    if not text:
        return next((a for a in accounts if a["role"] == "owner"), accounts[0])
    if text.isdigit() and 1 <= int(text) <= len(accounts):
        return accounts[int(text) - 1]
    return next((a for a in accounts if a["username"].casefold() == text.casefold()), None)


def set_password(con, user_id: int, password_hash: str) -> None:
    con.execute("update users set password_hash = ? where id = ?", (password_hash, user_id))
    con.execute("delete from sessions where user_id = ?", (user_id,))  # chi era collegato deve rientrare
    con.commit()


def app_is_running() -> bool:
    try:
        with urllib.request.urlopen(f"{APP_URL}/api/health", timeout=1) as reply:
            return reply.status == 200
    except OSError:
        return False


def run(say, ask, ask_secret, hash_password, db_path=DB_PATH, running=False) -> int:
    """Dialogo con l'utente. Restituisce 0 se la password è stata cambiata."""
    say("Reimpostazione della password di Fumettario")
    say(f"Cartella dei dati: {db_path.parent}")
    say("")
    if running:
        say("Attenzione: Fumettario è aperto. Chiudilo con «Esci» dall'icona vicino all'orologio,")
        say("altrimenti un eventuale blocco per troppi tentativi sbagliati resta attivo fino al riavvio.")
        say("")
    if not db_path.exists():
        say("Non c'è ancora nessun account: apri Fumettario e creane uno.")
        return 1
    con = sqlite3.connect(db_path)
    try:
        try:
            accounts = list_accounts(con)
        except sqlite3.Error:
            accounts = []
        if not accounts:
            say("Non c'è ancora nessun account: apri Fumettario e creane uno.")
            return 1
        say("Account:")
        for number, account in enumerate(accounts, 1):
            say(f"  {number}) {account['username']}  ({ROLE_LABELS.get(account['role'], account['role'])})")
        say("")
        account = choose_account(accounts, ask("Quale account? Scrivi il numero o il nome (Invio = il Proprietario): "))
        if account is None:
            say("Account non trovato.")
            return 1
        password = ask_secret(f"Nuova password per «{account['username']}» (almeno 8 caratteri): ")
        try:
            check_new_password("", password)
        except AccountError as exc:
            say(str(exc))
            return 1
        if ask_secret("Ripeti la nuova password: ") != password:
            say("Le due password non coincidono. Non è cambiato nulla.")
            return 1
        set_password(con, account["id"], hash_password(password))
    finally:
        con.close()
    logging.info("Password reimpostata da riga di comando per l'account %s", account["username"])
    say("")
    say(f"Fatto. Ora puoi accedere come «{account['username']}» con la nuova password.")
    return 0

def read_masked(prompt: str, getch, write, pending=lambda: False) -> str:
    """Legge una password mostrando un asterisco per ogni carattere (e cancellandolo con Backspace).
    pending() dice se c'è già un altro tasto in attesa: serve a distinguere la lettera «à» (che Windows
    restituisce come \\xe0) dal prefisso dei tasti speciali come le frecce."""
    write(prompt)
    chars = []
    while True:
        ch = getch()
        if ch in ("\r", "\n"):
            write("\n")
            return "".join(chars)
        if ch == "\x03":  # Ctrl+C
            write("\n")
            raise KeyboardInterrupt
        if ch == "\x00" or (ch == "\xe0" and pending()):  # tasto speciale (frecce, Canc…): il codice vero segue
            getch()
            continue
        if ch in ("\b", "\x7f"):
            if chars:
                chars.pop()
                write("\b \b")
            continue
        if ch >= " ":  # gli altri caratteri di controllo si ignorano
            chars.append(ch)
            write("*")


def _secret_reader():
    if sys.platform == "win32":
        import msvcrt

        def write(text: str) -> None:
            sys.stdout.write(text)
            sys.stdout.flush()

        return lambda prompt: read_masked(prompt, msvcrt.getwch, write, msvcrt.kbhit)
    return getpass.getpass

def _open_console() -> None:
    """Il programma installato non ha una finestra di terminale: ne apre una per le domande."""
    if sys.platform != "win32" or (sys.stdin is not None and sys.stdin.isatty()):
        return
    import ctypes

    kernel32 = ctypes.windll.kernel32
    kernel32.AllocConsole()
    kernel32.SetConsoleOutputCP(65001)  # accenti corretti
    kernel32.SetConsoleCP(65001)
    sys.stdin = open("CONIN$", "r", encoding="utf-8")
    sys.stdout = open("CONOUT$", "w", encoding="utf-8")
    sys.stderr = sys.stdout


def main() -> int:
    _open_console()
    try:
        from auth import password_hasher

        code = run(print, input, _secret_reader(), password_hasher.hash, running=app_is_running())
    except (KeyboardInterrupt, EOFError):
        print("\nAnnullato. Non è cambiato nulla.")
        code = 1
    except Exception:
        logging.exception("Reimpostazione della password non riuscita")
        print("Errore imprevisto: i dettagli sono nel file fumettario.log nella cartella dei dati.")
        code = 1
    try:
        input("\nPremi Invio per chiudere.")
    except (EOFError, KeyboardInterrupt):
        pass
    return code