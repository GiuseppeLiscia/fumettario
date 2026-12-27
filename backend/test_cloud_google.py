"""Prove di cloud_google.py con un finto Google (nessuna rete, nessun account).
Il finto server imita le parti usate di OAuth e dell'API Drive v3 (appDataFolder).
Esegui da backend/:  python test_cloud_google.py"""
import hashlib
import json
import os
import re
import tempfile
import threading
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import cloud_google as cg
import sync_engine as se
import test_sync_images as ti
from test_sync_engine import digest, lib_id, nuovo, sql


def err(status, message, reason=""):
    body = {"error": {"code": status, "message": message, "errors": [{"reason": reason}]}}
    return status, {}, json.dumps(body).encode("utf-8")


class FakeGoogle:
    def __init__(self):
        self.files = {}
        self.n = 0
        self.valid = "AT1"
        self.tokens_issued = 1
        self.page = 3
        self.sessions = {}
        self.calls = []
        self.token_requests = []
        self.challenge = None
        self.fail_once = {}
        self.revoked = []
        self.refresh_ok = True
        self.lock = threading.Lock()  # le richieste in parallelo arrivano da più thread

    def new_id(self):
        self.n += 1
        return f"id{self.n:04d}"

    def transport(self, method, url, headers=None, body=None, timeout=0):
        with self.lock:
            return self._transport(method, url, headers, body)

    def _transport(self, method, url, headers=None, body=None):
        u = urllib.parse.urlsplit(url)
        q = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
        self.calls.append((method, u.path, u.query))
        if u.netloc == "oauth2.googleapis.com":
            return self._oauth(u.path, urllib.parse.parse_qs(body.decode("ascii")) if body else {})
        if headers.get("Authorization") != f"Bearer {self.valid}":
            return err(401, "Invalid Credentials", "authError")
        for (m, needle), statuses in self.fail_once.items():
            if m == method and needle in url and statuses:
                return err(statuses.pop(0), "errore simulato", "rateLimitExceeded" if statuses is not None else "")
        return self._drive(method, u.path, q, headers, body)

    def _oauth(self, path, form):
        form = {k: v[0] for k, v in form.items()}
        if path == "/revoke":
            self.revoked.append(form["token"])
            return 200, {}, b"{}"
        self.token_requests.append(form)
        if form["grant_type"] == "authorization_code":
            ok = self.challenge == cg.base64.urlsafe_b64encode(hashlib.sha256(form["code_verifier"].encode()).digest()).rstrip(b"=").decode()
            if not ok or form["code"] != "abc" or not form["redirect_uri"].startswith("http://127.0.0.1:"):
                return err(400, "bad", "invalid_grant")
        elif not self.refresh_ok or form["refresh_token"] != "RT":
            return err(400, "revoked", "invalid_grant")
        self.tokens_issued += 1
        self.valid = f"AT{self.tokens_issued}"
        out = {"access_token": self.valid, "expires_in": 3600, "token_type": "Bearer"}
        if form["grant_type"] == "authorization_code":
            out["refresh_token"] = "RT"
        return 200, {}, json.dumps(out).encode()

    def _drive(self, method, path, q, headers, body):
        if method == "GET" and path == "/drive/v3/files":
            assert q.get("spaces") == "appDataFolder"
            parent = re.fullmatch(r"'(.+)' in parents and trashed = false", q["q"]).group(1)
            items = sorted(i for i, f in self.files.items() if parent in f["parents"])
            start = int(q.get("pageToken", 0))
            size = min(int(q.get("pageSize", 100)), self.page)
            chunk = items[start:start + size]
            out = {"files": [{"id": i, "name": self.files[i]["name"], "mimeType": self.files[i]["mime"]} for i in chunk]}
            if start + size < len(items):
                out["nextPageToken"] = str(start + size)
            return 200, {}, json.dumps(out).encode()
        if method == "POST" and path == "/drive/v3/files":
            meta = json.loads(body)
            i = self.new_id()
            self.files[i] = {"name": meta["name"], "parents": meta["parents"], "mime": meta["mimeType"], "data": b""}
            return 200, {}, json.dumps({"id": i}).encode()
        m = re.fullmatch(r"/drive/v3/files/(\w+)", path)
        if m and m.group(1) not in self.files:
            return err(404, "File not found", "notFound")
        if m and method == "GET":
            assert q.get("alt") == "media"
            return 200, {}, self.files[m.group(1)]["data"]
        if m and method == "DELETE":
            del self.files[m.group(1)]
            return 204, {}, b""
        if method == "POST" and path == "/upload/drive/v3/files":
            if q["uploadType"] == "multipart":
                boundary = headers["Content-Type"].split("boundary=")[1].encode()
                parts = body.split(b"--" + boundary)
                meta = json.loads(parts[1].partition(b"\r\n\r\n")[2][:-2])
                data = parts[2].partition(b"\r\n\r\n")[2][:-2]
                i = self.new_id()
                self.files[i] = {"name": meta["name"], "parents": meta["parents"], "mime": "application/octet-stream", "data": data}
                return 200, {}, json.dumps({"id": i}).encode()
            assert q["uploadType"] == "resumable"
            meta = json.loads(body)
            s = f"s{len(self.sessions) + 1}"
            self.sessions[s] = ("create", meta, None)
            return 200, {"location": f"https://www.googleapis.com/upload/session/{s}"}, b""
        m = re.fullmatch(r"/upload/drive/v3/files/(\w+)", path)
        if m and method == "PATCH":
            if q["uploadType"] == "media":
                self.files[m.group(1)]["data"] = body
                return 200, {}, json.dumps({"id": m.group(1)}).encode()
            s = f"s{len(self.sessions) + 1}"
            self.sessions[s] = ("update", None, m.group(1))
            return 200, {"location": f"https://www.googleapis.com/upload/session/{s}"}, b""
        m = re.fullmatch(r"/upload/session/(\w+)", path)
        if m and method == "PUT":
            kind, meta, fid = self.sessions[m.group(1)]
            if kind == "create":
                fid = self.new_id()
                self.files[fid] = {"name": meta["name"], "parents": meta["parents"], "mime": "application/octet-stream", "data": body}
            else:
                self.files[fid]["data"] = body
            return 200, {}, json.dumps({"id": fid}).encode()
        return err(400, f"percorso non gestito {method} {path}")


def collegato(tmp, fake):
    auth = cg.GoogleAuth(tmp / "g.json", transport=fake.transport)
    auth.configure("client-id", "client-secret")
    auth.data.update({"refresh_token": "RT", "access_token": fake.valid, "expires_at": 9e12})
    auth._save()
    return auth


def main():
    tmp = Path(tempfile.mkdtemp(prefix="fumettario-gdrive-"))
    fake = FakeGoogle()
    n = 0

    # 1. accesso con PKCE: l'indirizzo è corretto, un «state» sbagliato non vale, il verificatore corrisponde alla sfida
    auth = cg.GoogleAuth(tmp / "g.json", transport=fake.transport)
    try:
        cg.LoopbackLogin(auth)
        raise AssertionError("senza client ID l'accesso doveva essere rifiutato")
    except cg.CloudAuthError:
        pass
    auth.configure("client-id", "client-secret")
    login = cg.LoopbackLogin(auth)
    p = {k: v[0] for k, v in urllib.parse.parse_qs(urllib.parse.urlsplit(login.url).query).items()}
    assert login.url.startswith(cg.AUTH_URL) and p["scope"] == cg.SCOPE and p["code_challenge_method"] == "S256"
    assert p["response_type"] == "code" and p["access_type"] == "offline" and p["client_id"] == "client-id"
    assert p["redirect_uri"].startswith("http://127.0.0.1:") and 43 <= len(login.verifier) <= 128
    fake.challenge = p["code_challenge"]
    thread = login.run_in_background(timeout=20)
    try:
        urllib.request.urlopen(f"{login.redirect_uri}/?code=abc&state=sbagliato", timeout=5)
        raise AssertionError("uno state sbagliato doveva essere rifiutato")
    except urllib.error.HTTPError as exc:
        assert exc.code == 400
    assert urllib.request.urlopen(f"{login.redirect_uri}/?code=abc&state={login.state}", timeout=5).status == 200
    thread.join(10)
    assert login.error is None and auth.connected
    assert auth.data["refresh_token"] == "RT" and fake.token_requests[0]["client_secret"] == "client-secret"
    saved = json.loads((tmp / "g.json").read_text())
    assert saved["refresh_token"] == "RT" and saved["access_token"] == fake.valid
    n += 1

    # 2. archiviazione: scrittura nidificata, lettura, elenchi, sovrascrittura senza doppioni, cancellazione
    sleeps = []
    drive = cg.GoogleDriveStorage(auth, fake.transport, sleep=sleeps.append)
    assert drive.list_dirs("fumettario/v1") == [] and drive.list_files("a/b") == [] and drive.read("a/b/c.txt") is None
    drive.write("fumettario/v1/L1/library.json", b'{"x": 1}')
    drive.write("fumettario/v1/L1/devices/A/seg-000001.jsonl.gz", b"uno")
    drive.write("fumettario/v1/L1/devices/B/seg-000001.jsonl.gz", b"due")
    assert drive.list_dirs("fumettario/v1") == ["L1"]
    assert drive.list_dirs("fumettario/v1/L1/devices") == ["A", "B"]
    assert drive.list_files("fumettario/v1/L1") == ["library.json"]
    assert drive.read("fumettario/v1/L1/devices/B/seg-000001.jsonl.gz") == b"due"
    drive.write("fumettario/v1/L1/library.json", b'{"x": 2}')
    assert drive.read("fumettario/v1/L1/library.json") == b'{"x": 2}'
    assert sum(1 for f in fake.files.values() if f["name"] == "library.json") == 1
    drive.delete("fumettario/v1/L1/devices/B/seg-000001.jsonl.gz")
    assert drive.read("fumettario/v1/L1/devices/B/seg-000001.jsonl.gz") is None
    drive.delete("fumettario/v1/L1/non-esiste")  # non è un errore
    # una seconda istanza (altra sincronizzazione) vede lo stesso
    assert cg.GoogleDriveStorage(auth, fake.transport, sleep=sleeps.append).read("fumettario/v1/L1/library.json") == b'{"x": 2}'
    n += 1

    # 3. elenchi lunghi: più pagine
    for i in range(10):
        drive.write(f"fumettario/v1/L1/blobs/f{i}.jpg", bytes([i]))
    fresh = cg.GoogleDriveStorage(auth, fake.transport, sleep=sleeps.append)
    assert fresh.list_files("fumettario/v1/L1/blobs") == sorted(f"f{i}.jpg" for i in range(10))
    assert sum(1 for c in fake.calls if "pageToken" in c[2]) >= 3
    n += 1

    # 4. accesso scaduto: un 401 fa rinnovare il token e riprova
    fake.valid = "SCADUTO-LATO-GOOGLE"
    before = auth.data["access_token"]
    assert fresh.read("fumettario/v1/L1/library.json") == b'{"x": 2}'
    assert auth.data["access_token"] != before and auth.data["access_token"] == fake.valid
    n += 1

    # 5. limite di richieste e errori del server: nuovi tentativi con attesa
    fake.fail_once[("GET", "alt=media")] = [429, 503]
    sleeps.clear()
    assert fresh.read("fumettario/v1/L1/library.json") == b'{"x": 2}'
    assert len(sleeps) == 2 and sleeps[1] > sleeps[0]
    n += 1

    # 6. errori chiari: spazio esaurito e accesso revocato
    quota = cg.GoogleDriveStorage(auth, lambda *a, **k: err(403, "quota", "storageQuotaExceeded"), sleep=sleeps.append)
    try:
        quota.write("x/y.bin", b"1")
        raise AssertionError("doveva segnalare lo spazio esaurito")
    except cg.CloudError as exc:
        assert "esaurito" in str(exc)
    fake.refresh_ok = False
    fake.valid = "ALTRO"
    try:
        cg.GoogleDriveStorage(auth, fake.transport, sleep=sleeps.append).read("fumettario/v1/L1/library.json")
        raise AssertionError("doveva chiedere un nuovo accesso")
    except cg.CloudAuthError as exc:
        assert "collega di nuovo" in str(exc)
    fake.refresh_ok = True
    auth.refresh()
    n += 1

    # 7. file grande (caricamento «resumable») e file con lo stesso nome già presenti due volte
    big = os.urandom(cg.RESUMABLE_FROM + 1000)
    d2 = cg.GoogleDriveStorage(auth, fake.transport, sleep=sleeps.append)
    d2.write("fumettario/v1/L1/blobs/grande.bin", big)
    assert d2.read("fumettario/v1/L1/blobs/grande.bin") == big
    d2.write("fumettario/v1/L1/blobs/grande.bin", big[::-1])
    assert cg.GoogleDriveStorage(auth, fake.transport, sleep=sleeps.append).read("fumettario/v1/L1/blobs/grande.bin") == big[::-1]
    assert any("/upload/session/" in c[1] for c in fake.calls)
    folder = [i for i, f in fake.files.items() if f["name"] == "blobs"][0]
    for k in range(2):
        fake.files[f"dup{k}"] = {"name": "doppio.txt", "parents": [folder], "mime": "text/plain", "data": f"v{k}".encode()}
    assert cg.GoogleDriveStorage(auth, fake.transport, sleep=sleeps.append).read("fumettario/v1/L1/blobs/doppio.txt") in (b"v0", b"v1")
    n += 1

    # 8. il motore di sincronizzazione completo su Drive: dati, immagini, modifiche, nessun rimbalzo
    fake.files.clear()  # Drive vuoto: le prove precedenti hanno lasciato una libreria finta
    A = nuovo(tmp, "A", True)
    B = nuovo(tmp, "B", False)
    cartA, cartB = tmp / "A" / "libraries" / "Prova", tmp / "B" / "libraries" / "Prova"
    c1 = ti.jpeg(1)
    ti.metti_copertina(A, cartA, "issue", 1, "cover_url", "Dylan Dog/Dylan Dog 1.jpg", c1)
    s = se.sync(A, cg.GoogleDriveStorage(auth, fake.transport, sleep=sleeps.append), "A", name="Prova")
    assert s["pushed"] == 13 and s["images_up"] == 1, s
    s = se.sync(B, cg.GoogleDriveStorage(auth, fake.transport, sleep=sleeps.append), "B", adopt=lib_id(A))
    assert s["applied"] == 13 and s["images_down"] == 1, s
    assert (cartB / "covers" / "Dylan Dog" / "Dylan Dog 1.jpg").read_bytes() == c1
    assert digest(A) == digest(B)
    for eng, dev in ((A, "A"), (B, "B")):
        s = se.sync(eng, cg.GoogleDriveStorage(auth, fake.transport, sleep=sleeps.append), dev)
        assert s["pushed"] == 0 and s["applied"] == 0 and s["images_down"] == 0 and s["images_up"] == 0, (dev, s)
    sql(B, "UPDATE issue SET title = 'Da Drive' WHERE number = '1' AND series_id = (SELECT id FROM series WHERE title = 'Tex')")
    se.sync(B, cg.GoogleDriveStorage(auth, fake.transport, sleep=sleeps.append), "B")
    se.sync(A, cg.GoogleDriveStorage(auth, fake.transport, sleep=sleeps.append), "A")
    assert sql(A, "SELECT title FROM issue WHERE number = '1' AND series_id = (SELECT id FROM series WHERE title = 'Tex')")[0][0] == "Da Drive"
    assert digest(A) == digest(B)
    n += 1

    # 10. molte immagini in parallelo su Drive: tutte caricate e riscaricate, nessuna cartella o file doppio, avanzamento
    fake.files.clear()
    A3 = nuovo(tmp, "A3", True)
    B3 = nuovo(tmp, "B3", False)
    cartA3, cartB3 = tmp / "A3" / "libraries" / "Prova", tmp / "B3" / "libraries" / "Prova"
    for k in range(30):
        sql(A3, "INSERT INTO issue (series_id, number) SELECT id, ? FROM series WHERE title = 'Dylan Dog'", (str(100 + k),))
        rid = sql(A3, "SELECT id FROM issue WHERE number = ?", (str(100 + k),))[0][0]
        ti.metti_copertina(A3, cartA3, "issue", rid, "cover_url", f"Dylan Dog/Dylan Dog {100 + k}.jpg", ti.jpeg(k, (50 + k, 80)))
    righe = []
    s = se.sync(A3, cg.GoogleDriveStorage(auth, fake.transport, sleep=sleeps.append), "A3", name="P3", workers=6, progress=righe.append)
    assert s["images_up"] == 30, s
    cartelle = [f["name"] for f in fake.files.values() if f["mime"] == cg.FOLDER]
    assert len(cartelle) == len(set(cartelle)), cartelle
    blobs = [f for f in fake.files.values() if f["name"].endswith(".jpg") and f["mime"] != cg.FOLDER]
    assert len({(f["parents"][0], f["name"]) for f in blobs}) == len(blobs) == (60 if se.Image is not None else 30)
    assert any("30/30" in r for r in righe), righe
    s = se.sync(B3, cg.GoogleDriveStorage(auth, fake.transport, sleep=sleeps.append), "B3", adopt=lib_id(A3), workers=6, progress=righe.append)
    assert s["images_down"] == 30, s
    assert len(list((cartB3 / "covers" / "Dylan Dog").glob("*.jpg"))) == 30
    assert digest(A3) == digest(B3)
    s = se.sync(A3, cg.GoogleDriveStorage(auth, fake.transport, sleep=sleeps.append), "A3", workers=6)
    assert s["images_up"] == 0 and s["pushed"] == 0, s
    n += 1

    # 9. scollegamento: revoca e cancellazione dei token, la configurazione resta
    auth.disconnect()
    assert fake.revoked == ["RT"] and not auth.connected and auth.configured
    again = cg.GoogleAuth(tmp / "g.json", transport=fake.transport)
    assert not again.connected and again.data["client_id"] == "client-id"
    n += 1

    print(f"OK: {n} prove superate")


if __name__ == "__main__":
    threading.current_thread().name = "prova"
    main()
