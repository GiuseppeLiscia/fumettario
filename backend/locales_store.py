"""Lingue dell'interfaccia: file JSON in <progetto>/locales/ e preferenza dell'utente in data/user_config.json."""
import json
import re
from pathlib import Path

DEFAULT_LANGUAGE = "it-IT"  # lingua dei testi originali dell'interfaccia
MAX_FILE_BYTES = 2 * 1024 * 1024
MAX_KEY_LENGTH = 800
STEM_RE = re.compile(r"^[A-Za-z]{2,3}([_-][A-Za-z0-9]{2,8})*$")  # it_IT, en_US, zh_Hans, fr


def normalize_code(value):
    """«en_US» o «en-us» → «en-US»; None se non è un codice di lingua valido."""
    text = str(value or "").strip()
    if not STEM_RE.match(text):
        return None
    first, *rest = re.split(r"[_-]", text)
    parts = [first.lower()]
    for part in rest:
        if len(part) == 2 and part.isalpha():
            parts.append(part.upper())          # regione: US, IT
        elif len(part) == 4 and part.isalpha():
            parts.append(part.capitalize())     # scrittura: Hans
        else:
            parts.append(part)
    return "-".join(parts)


def _read(path: Path):
    try:
        if path.stat().st_size > MAX_FILE_BYTES:
            return None
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    meta = data.get("_meta") if isinstance(data.get("_meta"), dict) else {}
    raw = data.get("strings") if isinstance(data.get("strings"), dict) else {}
    # si tengono solo le coppie «testo originale → traduzione»; le voci vuote contano come non tradotte
    strings = {
        k: v
        for k, v in raw.items()
        if isinstance(k, str) and isinstance(v, str) and v != "" and 0 < len(k) <= MAX_KEY_LENGTH
    }
    return meta, strings


def _files(locales_dir):
    folder = Path(locales_dir)
    if not folder.is_dir():
        return {}
    found = {}
    for path in sorted(folder.glob("*.json")):
        code = normalize_code(path.stem)
        if code and path.is_file() and code not in found:
            found[code] = path
    return found


def list_languages(locales_dir) -> list:
    """Lingue disponibili: una per ogni file valido nella cartella (basta aggiungere un file)."""
    result = []
    for code, path in _files(locales_dir).items():
        loaded = _read(path)
        if loaded is None:
            continue
        meta, strings = loaded
        name = str(meta.get("name") or code)[:60]
        result.append(
            {
                "code": code,
                "name": name,
                "nativeName": str(meta.get("nativeName") or name)[:60],
                "locale": str(meta.get("locale") or code)[:20],
                "source": code == DEFAULT_LANGUAGE,
                "count": len(strings),
            }
        )
    result.sort(key=lambda x: (not x["source"], x["name"].casefold()))
    return result


def load_language(locales_dir, code):
    """Contenuto di una lingua; si cerca tra i file della cartella, mai componendo un percorso con il testo ricevuto."""
    wanted = normalize_code(code)
    path = _files(locales_dir).get(wanted) if wanted else None
    loaded = _read(path) if path else None
    if loaded is None:
        return None
    meta, strings = loaded
    return {"code": wanted, "locale": str(meta.get("locale") or wanted)[:20], "strings": strings}


# ---------- Preferenza dell'utente ----------

def load_config(data_dir) -> dict:
    try:
        data = json.loads((Path(data_dir) / "user_config.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = {}
    code = normalize_code(data.get("language")) if isinstance(data, dict) else None
    return {"language": code or DEFAULT_LANGUAGE}


def save_config(data_dir, language) -> dict:
    folder = Path(data_dir)
    folder.mkdir(parents=True, exist_ok=True)
    try:
        current = json.loads((folder / "user_config.json").read_text(encoding="utf-8"))
        current = current if isinstance(current, dict) else {}
    except (OSError, ValueError):
        current = {}
    current["language"] = normalize_code(language) or DEFAULT_LANGUAGE
    tmp = folder / "user_config.json.tmp"
    tmp.write_text(json.dumps(current, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(folder / "user_config.json")
    return {"language": current["language"]}