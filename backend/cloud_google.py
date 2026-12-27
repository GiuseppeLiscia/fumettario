"""Google Drive come cloud per la sincronizzazione: accesso OAuth con PKCE (app desktop) e archiviazione.

- Scope drive.appdata: l'app vede solo la propria cartella nascosta (appDataFolder), mai gli altri file.
- Solo libreria standard (urllib): nessuna dipendenza in più nel programma installato.
- GoogleDriveStorage ha lo stesso interfaccia di FolderStorage (list_dirs, list_files, read, write, delete),
  quindi sync_engine.sync() funziona identico con la cartella locale o con Drive.
- Il trasporto HTTP e l'attesa fra i tentativi sono iniettabili, così si provano senza rete.
"""
import base64
import hashlib
import json
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
REVOKE_URL = "https://oauth2.googleapis.com/revoke"
API = "https://www.googleapis.com/drive/v3/files"
UPLOAD = "https://www.googleapis.com/upload/drive/v3/files"
SCOPE = "https://www.googleapis.com/auth/drive.appdata"
FOLDER = "application/vnd.google-apps.folder"
RESUMABLE_FROM = 4 * 1024 * 1024  # sopra questa dimensione si usa il caricamento «resumable» (il multipart arriva a 5 MB)
RETRIES = 6


class CloudError(Exception):
    pass


class CloudAuthError(CloudError):
    """L'accesso non è più valido: bisogna collegare di nuovo l'account."""


# ---------- Trasporto HTTP ----------

def urllib_transport(method, url, headers=None, body=None, timeout=120):
    """Restituisce (stato, intestazioni in minuscolo, corpo). Gli errori HTTP non sono eccezioni."""
    req = urllib.request.Request(url, data=body, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, {k.lower(): v for k, v in resp.headers.items()}, resp.read()
    except urllib.error.HTTPError as exc:
        return exc.code, {k.lower(): v for k, v in exc.headers.items()}, exc.read()


def _form(data: dict) -> bytes:
    return urllib.parse.urlencode(data).encode("ascii")


def _json_error(body: bytes):
    """(messaggio, motivo) da una risposta di errore di Google."""
    try:
        data = json.loads(body.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        return body[:200].decode("utf-8", "replace"), ""
    err = data.get("error")
    if isinstance(err, dict):
        reasons = err.get("errors") or [{}]
        return err.get("message", ""), reasons[0].get("reason", "")
    return data.get("error_description") or str(err or ""), str(err or "")


# ---------- Accesso ----------

class GoogleAuth:
    """Configurazione e token di un account Google, salvati in un file JSON riservato all'utente."""

    def __init__(self, path, transport=None, now=time.time):
        self.path = Path(path)
        self.transport = transport or urllib_transport
        self.now = now
        self._lock = threading.Lock()  # i trasferimenti in parallelo possono rinnovare il token insieme
        self.data = {}
        if self.path.is_file():
            try:
                self.data = json.loads(self.path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                self.data = {}

    def _save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_name(self.path.name + ".tmp")
        tmp.write_text(json.dumps(self.data, indent=2), encoding="utf-8")
        try:
            tmp.chmod(0o600)
        except OSError:
            pass
        tmp.replace(self.path)

    def configure(self, client_id, client_secret=None) -> None:
        self.data["client_id"] = client_id.strip()
        if client_secret:
            self.data["client_secret"] = client_secret.strip()
        else:
            self.data.pop("client_secret", None)
        self._save()

    @property
    def configured(self) -> bool:
        return bool(self.data.get("client_id"))

    @property
    def connected(self) -> bool:
        return bool(self.data.get("refresh_token"))

    def _token_request(self, fields: dict) -> dict:
        fields = {**fields, "client_id": self.data["client_id"]}
        if self.data.get("client_secret"):
            fields["client_secret"] = self.data["client_secret"]
        status, _h, body = self.transport("POST", TOKEN_URL, {"Content-Type": "application/x-www-form-urlencoded"}, _form(fields), 60)
        if status != 200:
            message, reason = _json_error(body)
            if reason == "invalid_grant":
                raise CloudAuthError("L'accesso a Google non è più valido: collega di nuovo l'account.")
            raise CloudError(f"Google ha rifiutato l'accesso ({status}): {message}")
        return json.loads(body.decode("utf-8"))

    def _store(self, tok: dict) -> None:
        self.data["access_token"] = tok["access_token"]
        self.data["expires_at"] = self.now() + int(tok.get("expires_in", 3600))
        if tok.get("refresh_token"):
            self.data["refresh_token"] = tok["refresh_token"]
        self._save()

    def access_token(self) -> str:
        if not self.configured:
            raise CloudAuthError("Manca il client ID di Google: configuralo prima di accedere.")
        if not self.connected:
            raise CloudAuthError("Google Drive non è collegato.")
        with self._lock:
            if self.data.get("access_token") and self.data.get("expires_at", 0) > self.now() + 60:
                return self.data["access_token"]
            return self._refresh_locked()

    def refresh(self, stale=None) -> str:
        """Rinnova il token. Se `stale` è il token appena rifiutato e un altro lavoratore l'ha già rinnovato, lo riusa."""
        with self._lock:
            if stale is not None and self.data.get("access_token") not in (None, stale):
                return self.data["access_token"]
            return self._refresh_locked()

    def _refresh_locked(self) -> str:
        tok = self._token_request({"grant_type": "refresh_token", "refresh_token": self.data["refresh_token"]})
        self._store(tok)
        return self.data["access_token"]

    def exchange_code(self, code, verifier, redirect_uri) -> None:
        tok = self._token_request({"grant_type": "authorization_code", "code": code,
                                   "code_verifier": verifier, "redirect_uri": redirect_uri})
        if not tok.get("refresh_token"):
            raise CloudError("Google non ha restituito il permesso di accesso permanente: riprova l'accesso.")
        self._store(tok)

    def disconnect(self) -> None:
        token = self.data.get("refresh_token") or self.data.get("access_token")
        if token:
            try:  # revoca (se non riesce, il token resta comunque cancellato qui)
                self.transport("POST", REVOKE_URL, {"Content-Type": "application/x-www-form-urlencoded"}, _form({"token": token}), 30)
            except OSError:
                pass
        for key in ("refresh_token", "access_token", "expires_at"):
            self.data.pop(key, None)
        self._save()


class LoopbackLogin:
    """Accesso con PKCE: apre il browser e attende la risposta di Google su 127.0.0.1 (porta casuale)."""

    def __init__(self, auth: GoogleAuth):
        if not auth.configured:
            raise CloudAuthError("Manca il client ID di Google: configuralo prima di accedere.")
        self.auth = auth
        self.verifier = secrets.token_urlsafe(64)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(self.verifier.encode("ascii")).digest()).rstrip(b"=").decode("ascii")
        self.state = secrets.token_urlsafe(16)
        self.result = {}
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):  # noqa: N802
                query = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
                ok = query.get("state", [""])[0] == outer.state and ("code" in query or "error" in query)
                if ok:
                    outer.result = {"code": query.get("code", [""])[0], "error": query.get("error", [""])[0]}
                page = ("Accesso completato: puoi chiudere questa scheda e tornare a Fumettario." if ok and not outer.result.get("error")
                        else "Accesso non completato: torna a Fumettario e riprova.")
                self.send_response(200 if ok else 400)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.end_headers()
                self.wfile.write(f"<!doctype html><meta charset='utf-8'><title>Fumettario</title><p>{page}</p>".encode("utf-8"))

            def log_message(self, *args):
                pass

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        self.server.timeout = 0.5
        self.redirect_uri = f"http://127.0.0.1:{self.server.server_address[1]}"
        params = {"client_id": auth.data["client_id"], "redirect_uri": self.redirect_uri, "response_type": "code",
                  "scope": SCOPE, "code_challenge": challenge, "code_challenge_method": "S256",
                  "state": self.state, "access_type": "offline", "prompt": "consent"}
        self.url = AUTH_URL + "?" + urllib.parse.urlencode(params)

    def open_browser(self) -> bool:
        return webbrowser.open(self.url)

    def wait(self, timeout=180) -> None:
        deadline = time.time() + timeout
        try:
            while not self.result and time.time() < deadline:
                self.server.handle_request()
        finally:
            self.server.server_close()
        if not self.result:
            raise CloudError("Tempo scaduto: l'accesso a Google non è stato completato.")
        if self.result.get("error"):
            raise CloudError(f"Accesso a Google annullato ({self.result['error']}).")
        self.auth.exchange_code(self.result["code"], self.verifier, self.redirect_uri)

    def run_in_background(self, timeout=180):
        """Per l'interfaccia: l'attesa gira in un thread, l'esito sta in .error (None = riuscito)."""
        self.error = None

        def work():
            try:
                self.wait(timeout)
            except CloudError as exc:
                self.error = str(exc)

        thread = threading.Thread(target=work, daemon=True)
        thread.start()
        return thread


# ---------- Archiviazione ----------

class GoogleDriveStorage:
    """Cloud su appDataFolder di Google Drive. Percorsi come «fumettario/v1/<libreria>/blobs/<file>»."""

    def __init__(self, auth: GoogleAuth, transport=None, sleep=time.sleep):
        self.auth = auth
        self.transport = transport or urllib_transport
        self.sleep = sleep
        self._ids = {}    # percorso della cartella -> id
        self._kids = {}   # percorso della cartella -> {nome: (id, mimeType)}

    # --- chiamate ---
    def _call(self, method, url, params=None, headers=None, body=None, ok=(200, 201, 204), allow_404=False):
        if params:
            url += "?" + urllib.parse.urlencode(params)
        refreshed = False
        for attempt in range(RETRIES):
            token = self.auth.access_token()
            hdrs = {**(headers or {}), "Authorization": "Bearer " + token}
            try:
                status, rh, data = self.transport(method, url, hdrs, body, 120)
            except OSError:
                status, rh, data = 0, {}, b""
            if status in ok:
                return status, rh, data
            if status == 404 and allow_404:
                return status, rh, data
            if status == 401 and not refreshed:
                refreshed = True
                self.auth.refresh(stale=token)
                continue
            message, reason = _json_error(data) if data else ("", "")
            if status == 0 or status in (429, 500, 502, 503, 504) or (status == 403 and "ratelimit" in reason.lower()):
                self.sleep(min(2 ** attempt, 30))
                continue
            if reason == "storageQuotaExceeded":
                raise CloudError("Lo spazio su Google Drive è esaurito.")
            if status in (401, 403):
                raise CloudAuthError(f"Google Drive non ha concesso l'accesso ({status}): {message}")
            raise CloudError(f"Google Drive ha risposto {status}: {message or reason}")
        raise CloudError("Google Drive non risponde: riprova più tardi.")

    # --- cartelle ---
    def _children(self, path, folder_id):
        if path in self._kids:
            return self._kids[path]
        kids, token = {}, None
        while True:
            params = {"spaces": "appDataFolder", "q": f"'{folder_id}' in parents and trashed = false",
                      "fields": "nextPageToken, files(id, name, mimeType)", "pageSize": 1000}
            if token:
                params["pageToken"] = token
            _s, _h, data = self._call("GET", API, params)
            page = json.loads(data.decode("utf-8"))
            for f in page.get("files", []):
                kids.setdefault(f["name"], (f["id"], f.get("mimeType", "")))
            token = page.get("nextPageToken")
            if not token:
                break
        self._kids[path] = kids
        return kids

    def _create_folder(self, name, parent_id):
        body = json.dumps({"name": name, "mimeType": FOLDER, "parents": [parent_id]}).encode("utf-8")
        _s, _h, data = self._call("POST", API, {"fields": "id"}, {"Content-Type": "application/json"}, body)
        return json.loads(data.decode("utf-8"))["id"]

    def _folder(self, path, create=False):
        if path in self._ids:
            return self._ids[path]
        cur_path, cur_id = "", "appDataFolder"
        for part in [p for p in path.split("/") if p]:
            nxt = f"{cur_path}/{part}" if cur_path else part
            if nxt in self._ids:
                cur_path, cur_id = nxt, self._ids[nxt]
                continue
            kids = self._children(cur_path, cur_id)
            entry = kids.get(part)
            if entry and entry[1] == FOLDER:
                new_id = entry[0]
            elif create:
                new_id = self._create_folder(part, cur_id)
                kids[part] = (new_id, FOLDER)
            else:
                return None
            self._ids[nxt] = new_id
            cur_path, cur_id = nxt, new_id
        return cur_id

    @staticmethod
    def _split(path):
        parts = [p for p in path.split("/") if p]
        if not parts or any(p in (".", "..") for p in parts):
            raise CloudError(f"Percorso non valido: {path}")
        return "/".join(parts[:-1]), parts[-1]

    # --- interfaccia di archiviazione ---
    def list_dirs(self, prefix):
        fid = self._folder(prefix)
        if fid is None:
            return []
        return sorted(n for n, (_i, m) in self._children(prefix, fid).items() if m == FOLDER)

    def list_files(self, prefix):
        fid = self._folder(prefix)
        if fid is None:
            return []
        return sorted(n for n, (_i, m) in self._children(prefix, fid).items() if m != FOLDER)

    def read(self, path):
        parent, name = self._split(path)
        fid = self._folder(parent)
        if fid is None:
            return None
        entry = self._children(parent, fid).get(name)
        if entry is None or entry[1] == FOLDER:
            return None
        status, _h, data = self._call("GET", f"{API}/{entry[0]}", {"alt": "media"}, allow_404=True)
        return None if status == 404 else data

    def write(self, path, data):
        parent, name = self._split(path)
        fid = self._folder(parent, create=True)
        kids = self._children(parent, fid)
        entry = kids.get(name)
        if entry is not None and entry[1] != FOLDER:
            self._update(entry[0], data)
            return
        kids[name] = (self._create(name, fid, data), "application/octet-stream")

    def ensure_dir(self, path):
        self._folder(path, create=True)

    def delete(self, path):
        parent, name = self._split(path)
        fid = self._folder(parent)
        if fid is None:
            return
        entry = self._children(parent, fid).pop(name, None)
        if entry is not None:
            self._call("DELETE", f"{API}/{entry[0]}", allow_404=True)

    # --- caricamento ---
    def _create(self, name, parent_id, data):
        meta = json.dumps({"name": name, "parents": [parent_id]}).encode("utf-8")
        if len(data) >= RESUMABLE_FROM:
            return self._resumable("POST", UPLOAD, meta, data)
        boundary = secrets.token_hex(16)
        body = (f"--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n".encode("ascii") + meta
                + f"\r\n--{boundary}\r\nContent-Type: application/octet-stream\r\n\r\n".encode("ascii") + data
                + f"\r\n--{boundary}--".encode("ascii"))
        _s, _h, out = self._call("POST", UPLOAD, {"uploadType": "multipart", "fields": "id"},
                                 {"Content-Type": f"multipart/related; boundary={boundary}"}, body)
        return json.loads(out.decode("utf-8"))["id"]

    def _update(self, file_id, data):
        if len(data) >= RESUMABLE_FROM:
            self._resumable("PATCH", f"{UPLOAD}/{file_id}", None, data)
            return
        self._call("PATCH", f"{UPLOAD}/{file_id}", {"uploadType": "media", "fields": "id"},
                   {"Content-Type": "application/octet-stream"}, data)

    def _resumable(self, method, url, meta, data):
        headers = {"X-Upload-Content-Type": "application/octet-stream", "X-Upload-Content-Length": str(len(data))}
        if meta is not None:
            headers["Content-Type"] = "application/json; charset=UTF-8"
        _s, rh, _d = self._call(method, url, {"uploadType": "resumable", "fields": "id"}, headers, meta if meta is not None else b"")
        session = rh.get("location")
        if not session:
            raise CloudError("Google Drive non ha aperto il caricamento del file.")
        _s, _h, out = self._call("PUT", session, None, {"Content-Type": "application/octet-stream"}, data)
        return json.loads(out.decode("utf-8"))["id"]
