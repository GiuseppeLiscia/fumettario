"""Prove di sync_service.py (impostazioni, cartella sincronizzata, accesso a Google, lavoro in background)
con il solo sqlite3 e un finto Google. Esegui da backend/:  python test_sync_service.py"""
import json
import os
import tempfile
import threading
import time
import urllib.request
from pathlib import Path

import cloud_google as cg
import sync_schema as ss
import sync_service as svc
from test_cloud_google import FakeGoogle
from test_sync_engine import digest, nuovo, sql


def attendi(user_id, stati=("done", "error", "cancelled"), secondi=30):
    fine = time.time() + secondi
    while time.time() < fine:
        job = svc.job_for(user_id)
        if job is not None and job.state in stati:
            return job
        time.sleep(0.02)
    raise AssertionError("il lavoro non è terminato")


def main():
    tmp = Path(tempfile.mkdtemp(prefix="fumettario-svc-"))
    data_dir, udir = tmp / "data", tmp / "data" / "users" / "1"
    udir.mkdir(parents=True)
    n = 0
    for var in ("FUMETTARIO_GOOGLE_CLIENT_ID", "FUMETTARIO_GOOGLE_CLIENT_SECRET"):
        os.environ.pop(var, None)
    svc.BUILTIN_FILE = tmp / "non-esiste.json"

    # 1. impostazioni e nome del dispositivo
    assert svc.load_settings(udir) == {"provider": "", "folder": ""}
    svc.save_settings(udir, "folder", "C:\\x")
    assert svc.load_settings(udir) == {"provider": "folder", "folder": "C:\\x"}
    (udir / "cloud" / "settings.json").write_text('{"provider": "boh"}')
    assert svc.load_settings(udir)["provider"] == ""
    try:
        svc.save_settings(udir, "dropbox")
        raise AssertionError("servizio non valido accettato")
    except ValueError:
        pass
    n += 1

    # 2. cartella sincronizzata: deve esistere, essere assoluta, scrivibile e fuori dai dati dell'app
    cart = tmp / "OneDrive"
    cart.mkdir()
    for brutto, parola in (("", "cartella"), ("relativa/cartella", "percorso completo"), (str(tmp / "manca"), "non esiste"),
                           (str(data_dir / "users"), "fuori dai dati")):
        try:
            svc.validate_folder(brutto, data_dir)
            raise AssertionError(f"accettata: {brutto!r}")
        except ValueError as exc:
            assert parola in str(exc), (brutto, str(exc))
    assert svc.validate_folder(f' "{cart}" ', data_dir) == cart.resolve()
    assert not list(cart.iterdir())  # il file di prova non resta
    n += 1

    # 3. ID client: incorporato (variabile o file), proprio, ritorno a quello incorporato
    assert svc.builtin_client() is None and not svc.google_auth(udir).configured
    (tmp / "cloud_client.json").write_text(json.dumps({"client_id": "incorporato.apps.googleusercontent.com", "client_secret": "s"}))
    svc.BUILTIN_FILE = tmp / "cloud_client.json"
    assert svc.builtin_client()["client_id"] == "incorporato.apps.googleusercontent.com"
    auth = svc.google_auth(udir)
    assert auth.configured and auth.data["client_id"].startswith("incorporato") and not auth.data.get("custom_client")
    svc.set_custom_client(udir, "mio.apps.googleusercontent.com", "segreto")
    auth = svc.google_auth(udir)
    assert auth.data["client_id"] == "mio.apps.googleusercontent.com" and auth.data["custom_client"]
    for brutto in ("", "con spazi", "x" * 300):
        try:
            svc.set_custom_client(udir, brutto)
            raise AssertionError("ID client non valido accettato")
        except ValueError:
            pass
    svc.clear_custom_client(udir)
    assert svc.google_auth(udir).data["client_id"].startswith("incorporato")
    os.environ["FUMETTARIO_GOOGLE_CLIENT_ID"] = "da-ambiente"
    assert svc.builtin_client() == {"client_id": "da-ambiente", "client_secret": None}
    del os.environ["FUMETTARIO_GOOGLE_CLIENT_ID"]
    # cambiare ID client fa decadere i permessi dell'altro progetto
    a = cg.GoogleAuth(udir / "cloud" / "google.json")
    a.data.update({"client_id": "vecchio", "refresh_token": "RT"})
    a._save()
    svc.set_custom_client(udir, "nuovo")
    assert not svc.google_auth(udir).connected
    svc.clear_custom_client(udir)
    n += 1

    # 4. sincronizzazione in background con una cartella sincronizzata: due librerie dello stesso cloud
    svc.save_settings(udir, "folder", str(cart))
    A = nuovo(tmp, "A", True)
    B = nuovo(tmp, "B", False)
    lib = ss.library_id  # per leggere l'identificatore
    job = svc.start_job(1, udir, data_dir, A.path, "Principale")
    job = attendi(1)
    assert job.state == "done" and job.stats["pushed"] >= 13 and job.error == "", job.public()
    st = svc.library_state(A.path)
    assert st["synced_before"] and st["cloud_label"] == "folder" and abs(st["last_sync"] - time.time() * 1000) < 60_000
    libs = svc.list_cloud_libraries(svc.make_storage(udir))
    assert len(libs) == 1 and libs[0]["name"] == "Principale" and libs[0]["devices"] == [svc.device_for(A.path)]
    # una libreria nuova non può unirsi di nascosto a quella esistente...
    svc.start_job(1, udir, data_dir, B.path, "Telefono")
    job = attendi(1)
    assert job.state == "error" and "altra libreria" in job.error, job.public()
    # ... si collega scegliendola
    try:
        svc.start_job(1, udir, data_dir, B.path, "Telefono", "adopt", "non-un-id")
        raise AssertionError("ID non valido accettato")
    except ValueError:
        pass
    svc.start_job(1, udir, data_dir, B.path, "Telefono", "adopt", libs[0]["library_id"])
    job = attendi(1)
    assert job.state == "done" and job.stats["applied"] >= 13 and job.stats["full_resync"], job.public()
    assert digest(A) == digest(B)
    # ... oppure come libreria nuova nello stesso cloud
    C = nuovo(tmp, "C", True)
    svc.start_job(1, udir, data_dir, C.path, "Altra", "new")
    assert attendi(1).state == "done"
    assert len(svc.list_cloud_libraries(svc.make_storage(udir))) == 2
    n += 1

    # 4b. il nome del dispositivo è unico per database, stabile, e cambia se il database cambia posto
    da, db_, dc = svc.device_for(A.path), svc.device_for(B.path), svc.device_for(C.path)
    assert len({da, db_, dc}) == 3 and da == svc.device_for(A.path) and len(da) <= 40
    assert all(c.isalnum() or c in "-_" for c in da)
    import shutil
    copia = tmp / "copia" / "libraries" / "Principale"
    copia.mkdir(parents=True)
    shutil.copy(A.path, copia / "comics.db")
    assert svc.device_for(copia / "comics.db") != da
    assert svc.library_state(A.path)["device"] == da
    n += 1

    # 5. un lavoro alla volta; si può annullare
    avviato, libero = threading.Event(), threading.Event()
    originale = svc.se.sync

    def lenta(engine, storage, device, adopt=None, name=None, progress=None, workers=0):
        avviato.set()
        while not libero.is_set():
            progress("Immagini caricate nel cloud: 1/9")
            time.sleep(0.01)
        return {k: 0 for k in svc.PUBLIC_STATS} | {"library_id": "x"}

    svc.se.sync = lenta
    try:
        svc.start_job(1, udir, data_dir, A.path, "Principale")
        assert avviato.wait(5)
        for utente, db in ((1, B.path), (2, A.path)):  # stesso account o stesso database
            try:
                svc.start_job(utente, udir, data_dir, db, "X")
                raise AssertionError("doveva rifiutare un secondo lavoro")
            except svc.Busy:
                pass
        assert svc.job_for(1).message == "Immagini caricate nel cloud: 1/9"
        assert svc.cancel_job(1) and svc.job_for(1).message == "Annullamento in corso…"
        assert attendi(1).state == "cancelled"
        assert not svc.cancel_job(1)
        libero.set()
        avviato.clear()
        svc.start_job(1, udir, data_dir, A.path, "Principale")  # dopo l'annullamento si può ripartire
        assert attendi(1).state == "done"
    finally:
        svc.se.sync = originale
    n += 1

    # 6. errori che l'utente può capire: Google non collegato, cartella sparita, servizio non scelto
    svc.save_settings(udir, "google")
    svc.start_job(1, udir, data_dir, A.path, "Principale")
    job = attendi(1)
    assert job.state == "error" and "non è collegato" in job.error
    svc.save_settings(udir, "folder", str(tmp / "sparita"))
    svc.start_job(1, udir, data_dir, A.path, "Principale")
    assert "non esiste più" in attendi(1).error
    svc.save_settings(udir, "")
    svc.start_job(1, udir, data_dir, A.path, "Principale")
    assert "Nessun servizio" in attendi(1).error
    n += 1

    # 7. accesso a Google (finto): in attesa, poi collegato; poi la sincronizzazione parla con Drive
    fake = FakeGoogle()
    svc.set_custom_client(udir, "client-id", "client-secret")
    auth = svc.google_auth(udir, fake.transport)
    assert svc.login_state(1) == {"state": "idle", "error": ""}
    url = svc.start_login(1, auth)
    assert url.startswith(cg.AUTH_URL) and svc.login_state(1)["state"] == "waiting"
    import urllib.parse
    q = {k: v[0] for k, v in urllib.parse.parse_qs(urllib.parse.urlsplit(url).query).items()}
    fake.challenge = q["code_challenge"]
    urllib.request.urlopen(f"{q['redirect_uri']}/?code=abc&state={q['state']}", timeout=5)
    for _ in range(200):
        if svc.login_state(1)["state"] == "idle":
            break
        time.sleep(0.02)
    assert svc.login_state(1)["state"] == "idle" and svc.google_auth(udir).connected
    svc.save_settings(udir, "google")
    D = nuovo(tmp, "D", True)
    svc.start_job(1, udir, data_dir, D.path, "Principale", "auto", None, fake.transport)
    job = attendi(1)
    assert job.state == "done" and job.stats["pushed"] >= 13, job.public()
    assert [f["name"] for f in fake.files.values() if f["name"] == "library.json"]
    # accesso annullato: errore leggibile
    auth2 = svc.google_auth(udir, fake.transport)
    cg.LOGIN_FAIL = None
    url = svc.start_login(1, auth2)
    q = {k: v[0] for k, v in urllib.parse.parse_qs(urllib.parse.urlsplit(url).query).items()}
    urllib.request.urlopen(f"{q['redirect_uri']}/?error=access_denied&state={q['state']}", timeout=5)
    for _ in range(200):
        if svc.login_state(1)["state"] == "error":
            break
        time.sleep(0.02)
    assert "annullato" in svc.login_state(1)["error"]
    n += 1

    # 8. lo stato pubblico non contiene segreti
    pubblico = json.dumps(svc.job_for(1).public())
    assert "client-secret" not in pubblico and "RT" not in pubblico
    n += 1

    # 9. immagini senza file: elenco e rimozione (rifiutata se c'è una sincronizzazione su quel database)
    sql(A, "UPDATE issue SET cover_url = '/api/covers/X/manca.jpg?v=1' WHERE id = 1")
    dettagli = svc.missing_details(A.path)
    assert len(dettagli) == 1 and dettagli[0]["series"] == "Dylan Dog" and dettagli[0]["field"] == "cover"
    svc._running_dbs.add(str(A.path))
    try:
        svc.clear_missing(A.path)
        raise AssertionError("doveva rifiutare durante una sincronizzazione")
    except svc.Busy:
        pass
    finally:
        svc._running_dbs.discard(str(A.path))
    assert svc.clear_missing(A.path) == 1 and svc.missing_details(A.path) == []
    n += 1

    print(f"OK: {n} prove superate")


if __name__ == "__main__":
    main()
