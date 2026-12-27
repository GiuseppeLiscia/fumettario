"""Applica ai file esistenti le modifiche di «immagini senza file» (aggiunta al passo 5).

Uso, dalla cartella del progetto (quella che contiene backend, frontend e locales):
    python applica_passo5b.py
Copia prima i file nuovi/sostituiti; questo script modifica solo api.js, account.css e en_US.json.
Ogni file modificato viene copiato come <nome>.prima-passo5b. Se un punto non si trova, o le modifiche sono
già applicate, si ferma senza toccare nulla.
"""
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path.cwd()

TRANSLATIONS = {
    "Mostra quali": "Show which",
    "Togli i riferimenti": "Remove the references",
    "Sì, togli": "Yes, remove",
    "No": "No",
    "Copertina": "Cover",
    "Retro": "Back cover",
    "Immagine della storia": "Story image",
    "Questo toglie soltanto l'indicazione dell'immagine mancante, anche sugli altri dispositivi: nessun file viene cancellato.": "This only removes the reference to the missing image, on your other devices too: no file is deleted.",
    "riferimenti tolti. Sincronizza per aggiornare anche gli altri dispositivi.": "references removed. Sync to update your other devices too.",
}
API_ANCHOR = "  syncCancel: () => request('/api/sync/cancel', { method: 'POST' }),\n"
API_NEW = """  syncMissing: () => request('/api/sync/missing'),
  syncClearMissing: () => request('/api/sync/missing/clear', { method: 'POST' }),
"""
CSS_NEW = "\n.acc-list { margin: .25rem 0; padding-left: 1.2rem; max-height: 12rem; overflow: auto; }\n"


def read(path: Path):
    raw = path.read_bytes().decode("utf-8")
    return raw.replace("\r\n", "\n"), "\r\n" in raw


def main() -> None:
    files = {"api": ROOT / "frontend/src/api.js", "css": ROOT / "frontend/src/styles/account.css", "loc": ROOT / "locales/en_US.json"}
    for path in [*files.values(), ROOT / "frontend/src/components/CloudPanel.jsx"]:
        if not path.is_file():
            raise SystemExit(f"Manca il file: {path}")
    if "syncMissing" in files["api"].read_text(encoding="utf-8"):
        raise SystemExit("Le modifiche sembrano già applicate. Nessun file è stato modificato.")
    if "syncMissing" not in (ROOT / "frontend/src/components/CloudPanel.jsx").read_text(encoding="utf-8"):
        raise SystemExit("Copia prima il nuovo CloudPanel.jsx. Nessun file è stato modificato.")
    api, crlf_api = read(files["api"])
    css, crlf_css = read(files["css"])
    loc, crlf_loc = read(files["loc"])
    if api.count(API_ANCHOR) != 1:
        raise SystemExit("api.js: non trovo la riga di syncCancel (hai applicato il passo 5?). Nessun file è stato modificato.")
    strings = json.loads(loc)["strings"]
    missing = {k: v for k, v in TRANSLATIONS.items() if k not in strings}
    end = loc.rstrip().rfind("}")
    inner_end = loc.rfind("}", 0, end)
    body = "".join(f",\n    {json.dumps(k, ensure_ascii=False)}: {json.dumps(v, ensure_ascii=False)}" for k, v in missing.items())
    new_loc = loc[:inner_end].rstrip() + body + "\n  }\n}\n" if missing else loc
    check = json.loads(new_loc)
    if any(check["strings"].get(k) != v for k, v in {**strings, **missing}.items()):
        raise SystemExit("Le traduzioni esistenti sarebbero cambiate: mi fermo. Nessun file è stato modificato.")
    out = {"api": (api.replace(API_ANCHOR, API_NEW + API_ANCHOR), crlf_api),
           "css": (css.rstrip("\n") + "\n" + CSS_NEW, crlf_css), "loc": (new_loc, crlf_loc)}
    for key, path in files.items():
        shutil.copy2(path, path.with_name(path.name + ".prima-passo5b"))
        text, crlf = out[key]
        path.write_bytes((text.replace("\n", "\r\n") if crlf else text).encode("utf-8"))
        print(f"Modificato: {path.relative_to(ROOT)}")
    print(f"Traduzioni aggiunte: {len(missing)}")


if __name__ == "__main__":
    main()
