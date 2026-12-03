"""Traduzione di testi lunghi (trame, note) con un servizio esterno.

Richiede internet. Il testo tradotto non viene salvato in nessuna tabella: lo scrive l'utente nel campo,
quindi non servono colonne per le lingue e si può supportare qualsiasi lingua del servizio scelto.
La configurazione (servizio e chiave) sta in data/translation.json e la chiave non lascia mai il server.
"""
import html
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

PROVIDERS = {"mymemory": "MyMemory", "deepl": "DeepL", "libretranslate": "LibreTranslate"}
DEFAULT_PROVIDER = "mymemory"
MAX_TEXT_CHARS = 20000
TIMEOUT = 25
MAX_RESPONSE_BYTES = 4 * 1024 * 1024
# lunghezza massima di un pezzo per servizio (MyMemory accetta 500 byte a richiesta)
CHUNK_LIMITS = {"mymemory": 450, "deepl": 4500, "libretranslate": 1500}
LANGUAGES = [
    ("it", "Italiano"), ("en", "Inglese"), ("fr", "Francese"), ("de", "Tedesco"), ("es", "Spagnolo"), ("pt", "Portoghese"),
    ("nl", "Olandese"), ("ru", "Russo"), ("ja", "Giapponese"), ("zh", "Cinese"), ("ko", "Coreano"), ("pl", "Polacco"),
    ("sv", "Svedese"), ("da", "Danese"), ("fi", "Finlandese"), ("cs", "Ceco"), ("el", "Greco"), ("tr", "Turco"),
    ("uk", "Ucraino"), ("ro", "Rumeno"), ("hu", "Ungherese"), ("ar", "Arabo"),
]
LANGUAGE_CODES = {code for code, _ in LANGUAGES}
DEFAULT_CONFIG = {
    "provider": DEFAULT_PROVIDER,
    "deepl_key": "",
    "libretranslate_url": "http://localhost:5000",
    "libretranslate_key": "",
    "mymemory_email": "",
}
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]{2,}$")


class TranslationError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


class ConnectionProblem(Exception):
    """Rete assente, servizio spento o troppo lento."""


# ---------- Codici di lingua ----------

def provider_code(provider: str, code: str, role: str) -> str:
    """Codice che il servizio si aspetta: DeepL vuole maiuscole e, in arrivo, EN-US / PT-PT al posto di EN / PT."""
    code = code.lower()
    if provider == "deepl":
        if role == "target":
            return {"en": "EN-US", "pt": "PT-PT"}.get(code, code.upper())
        return code.upper()
    return code


def check_language(code, allow_auto: bool) -> str:
    text = str(code or "").strip().lower()
    if allow_auto and text in ("", "auto"):
        return "auto"
    if text not in LANGUAGE_CODES:
        raise TranslationError("Lingua non supportata")
    return text


# ---------- Testi lunghi: pezzi che il servizio accetta ----------

def _size(text: str, by_bytes: bool) -> int:
    return len(text.encode("utf-8")) if by_bytes else len(text)


def _hard_split(text: str, limit: int, by_bytes: bool) -> list:
    """Spezza un testo più lungo del limite: preferisce uno spazio, mai a metà di un carattere.
    Restituisce coppie (parte, ciò che è stato tolto dopo il taglio), così il testo si ricostruisce identico."""
    parts = []
    while _size(text, by_bytes) > limit:
        cut = 0
        for i in range(1, len(text) + 1):
            if _size(text[:i], by_bytes) > limit:
                break
            cut = i
        cut = max(cut, 1)
        space = text.rfind(" ", 1, cut + 1)
        if space > 0 and space <= cut:
            cut = space
        rest = text[cut:]
        stripped = rest.lstrip()
        parts.append((text[:cut], rest[: len(rest) - len(stripped)]))
        text = stripped
    if text:
        parts.append((text, ""))
    return parts


def _tokens(body: str, limit: int, by_bytes: bool) -> list:
    """Frasi di una riga con gli spazi che le separano; le frasi troppo lunghe sono spezzate."""
    sentences = []
    for piece in re.split(r"((?<=[.!?…])\s+)", body):
        if sentences and sentences[-1][1] is None and piece.isspace():
            sentences[-1] = (sentences[-1][0], piece)
        elif piece:
            sentences.append((piece, None))
    tokens = []
    for sentence, sep in sentences:
        if _size(sentence, by_bytes) > limit:
            pieces = _hard_split(sentence, limit, by_bytes)
            tokens += pieces[:-1] + [(pieces[-1][0], sep or "")]
        else:
            tokens.append((sentence, sep or ""))
    return tokens


def split_chunks(text: str, limit: int, by_bytes: bool = False) -> list:
    """Divide il testo in coppie (pezzo, spazi che seguono): nessun pezzo supera il limite, i capoversi restano separati
    e unendo `pezzo + spazi` di tutte le coppie si ricostruisce esattamente il testo."""
    if not text:
        return []
    if not text.strip():
        return [("", text)]
    pairs = []
    lead = text[: len(text) - len(text.lstrip())]
    if lead:
        pairs.append(("", lead))
    for match in re.finditer(r"([^\n]*)(\n*)", text.lstrip()):
        line, newlines = match.group(1), match.group(2)
        if not line and not newlines:
            continue
        body = line.rstrip()
        trailing = line[len(body):] + newlines
        indent = body[: len(body) - len(body.lstrip())]  # gli spazi a inizio riga separano, non fanno parte di un pezzo
        if indent:
            if pairs:
                pairs[-1] = (pairs[-1][0], pairs[-1][1] + indent)
            else:
                pairs.append(("", indent))
            body = body.lstrip()
        chunks, current, current_sep = [], "", ""
        for token, sep in _tokens(body, limit, by_bytes):
            if not current:
                current, current_sep = token, sep
            elif _size(current + current_sep + token, by_bytes) <= limit:
                current, current_sep = current + current_sep + token, sep
            else:
                chunks.append((current, current_sep))
                current, current_sep = token, sep
        if current:
            chunks.append((current, trailing))
        elif chunks:
            chunks[-1] = (chunks[-1][0], chunks[-1][1] + trailing)
        else:
            pairs.append(("", trailing))
            continue
        pairs += chunks
    return pairs


# ---------- Rete ----------

class UrllibHttp:
    """Richieste con la sola libreria standard (nessuna dipendenza in più)."""

    def _send(self, request):
        try:
            with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
                status, raw = response.status, response.read(MAX_RESPONSE_BYTES)
        except urllib.error.HTTPError as exc:
            status, raw = exc.code, exc.read(MAX_RESPONSE_BYTES)
        except (urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:
            raise ConnectionProblem(str(exc)) from exc
        try:
            return status, json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return status, {}

    def get_json(self, url, params, headers=None):
        request = urllib.request.Request(f"{url}?{urllib.parse.urlencode(params)}", headers={"User-Agent": "Fumettario/0.3.0", **(headers or {})})
        return self._send(request)

    def post_json(self, url, payload, headers=None):
        request = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json", "User-Agent": "Fumettario/0.3.0", **(headers or {})},
            method="POST",
        )
        return self._send(request)


def _check_status(name: str, status: int, data) -> None:
    if status == 200:
        return
    detail = ""
    if isinstance(data, dict):
        detail = str(data.get("error") or data.get("message") or data.get("detail") or "")[:160]
    if status in (401, 403):
        raise TranslationError(f"{name}: chiave non valida o non autorizzata. Controlla «Impostazioni traduzione».", 502)
    if status in (429, 456):
        raise TranslationError(f"{name}: limite di traduzioni raggiunto. Riprova più tardi o cambia servizio.", 502)
    if status >= 500:
        raise TranslationError(f"{name} non è disponibile in questo momento. Riprova più tardi.", 502)
    raise TranslationError(f"{name} ha rifiutato la richiesta ({status}){': ' + detail if detail else ''}", 502)


# ---------- Servizi ----------

def _deepl(cfg, chunks, source, target, http):
    key = cfg.get("deepl_key", "")
    if not key:
        raise TranslationError("Per usare DeepL serve una chiave API: inseriscila in «Impostazioni traduzione».")
    base = "https://api-free.deepl.com" if key.endswith(":fx") else "https://api.deepl.com"
    headers = {"Authorization": f"DeepL-Auth-Key {key}"}
    out, detected = [], None
    for start in range(0, len(chunks), 50):
        batch = chunks[start:start + 50]
        payload = {"text": batch, "target_lang": provider_code("deepl", target, "target"), "preserve_formatting": True}
        if source != "auto":
            payload["source_lang"] = provider_code("deepl", source, "source")
        status, data = http.post_json(f"{base}/v2/translate", payload, headers)
        _check_status("DeepL", status, data)
        items = data.get("translations") if isinstance(data, dict) else None
        if not isinstance(items, list) or len(items) != len(batch):
            raise TranslationError("DeepL ha dato una risposta non valida.", 502)
        out += [str(item.get("text", "")) for item in items]
        if detected is None and items[0].get("detected_source_language"):
            detected = str(items[0]["detected_source_language"]).lower()
    return out, detected


def _libretranslate(cfg, chunks, source, target, http):
    url = str(cfg.get("libretranslate_url") or "").rstrip("/")
    if not url:
        raise TranslationError("Indica l'indirizzo del server LibreTranslate in «Impostazioni traduzione».")
    out, detected = [], None
    for chunk in chunks:
        payload = {"q": chunk, "source": source, "target": provider_code("libretranslate", target, "target"), "format": "text"}
        if cfg.get("libretranslate_key"):
            payload["api_key"] = cfg["libretranslate_key"]
        status, data = http.post_json(f"{url}/translate", payload)
        _check_status("LibreTranslate", status, data)
        text = data.get("translatedText") if isinstance(data, dict) else None
        if not isinstance(text, str):
            raise TranslationError("LibreTranslate ha dato una risposta non valida.", 502)
        out.append(text)
        found = data.get("detectedLanguage")
        if detected is None and isinstance(found, dict) and found.get("language"):
            detected = str(found["language"]).lower()
    return out, detected


def _mymemory(cfg, chunks, source, target, http):
    out, detected = [], None
    for chunk in chunks:
        params = {"q": chunk, "langpair": f"{'Autodetect' if source == 'auto' else source}|{target}"}
        if cfg.get("mymemory_email"):
            params["de"] = cfg["mymemory_email"]
        status, data = http.get_json("https://api.mymemory.translated.net/get", params)
        _check_status("MyMemory", status, data)
        body = data.get("responseData") if isinstance(data, dict) else None
        text = body.get("translatedText") if isinstance(body, dict) else None
        if not isinstance(text, str):
            raise TranslationError("MyMemory ha dato una risposta non valida.", 502)
        if "MYMEMORY WARNING" in text.upper() or str(data.get("responseStatus")) == "429":
            raise TranslationError("MyMemory: limite giornaliero di traduzioni raggiunto. Indica la tua email in «Impostazioni traduzione» per averne di più, oppure cambia servizio.", 502)
        if str(data.get("responseStatus", 200)) not in ("200", "None"):
            raise TranslationError(f"MyMemory non ha tradotto il testo: {str(data.get('responseDetails') or '')[:120]}".rstrip(": "), 502)
        out.append(html.unescape(text))
        found = body.get("detectedLanguage")
        if detected is None and isinstance(found, str) and found:
            detected = found.split("-")[0].lower()
    return out, detected


SERVICES = {"mymemory": _mymemory, "deepl": _deepl, "libretranslate": _libretranslate}


def translate_text(cfg: dict, text, source, target, http=None) -> dict:
    text = text if isinstance(text, str) else ""
    if not text.strip():
        raise TranslationError("Non c'è nessun testo da tradurre")
    if len(text) > MAX_TEXT_CHARS:
        raise TranslationError(f"Il testo è troppo lungo (massimo {MAX_TEXT_CHARS} caratteri)")
    src = check_language(source, allow_auto=True)
    dst = check_language(target, allow_auto=False)
    if src == dst:
        raise TranslationError("La lingua di origine e quella di destinazione sono uguali")
    provider = cfg.get("provider") if cfg.get("provider") in PROVIDERS else DEFAULT_PROVIDER
    pairs = split_chunks(text, CHUNK_LIMITS[provider], by_bytes=(provider == "mymemory"))
    chunks = [chunk for chunk, _ in pairs if chunk.strip()]
    try:
        translated, detected = SERVICES[provider](cfg, chunks, src, dst, http or UrllibHttp())
    except ConnectionProblem as exc:
        raise TranslationError("Servizio di traduzione non raggiungibile: la traduzione richiede una connessione a internet.", 502) from exc
    queue = iter(translated)
    result = "".join((next(queue) if chunk.strip() else chunk) + sep for chunk, sep in pairs)
    return {"text": result, "detected_source": detected, "provider": provider}


# ---------- Configurazione (data/translation.json) ----------

def load_config(data_dir) -> dict:
    try:
        raw = json.loads((Path(data_dir) / "translation.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raw = {}
    raw = raw if isinstance(raw, dict) else {}
    cfg = dict(DEFAULT_CONFIG)
    for key in cfg:
        if isinstance(raw.get(key), str):
            cfg[key] = raw[key]
    if cfg["provider"] not in PROVIDERS:
        cfg["provider"] = DEFAULT_PROVIDER
    return cfg


def save_config(data_dir, cfg: dict) -> None:
    folder = Path(data_dir)
    folder.mkdir(parents=True, exist_ok=True)
    tmp = folder / "translation.json.tmp"
    tmp.write_text(json.dumps({k: cfg[k] for k in DEFAULT_CONFIG}, indent=2, ensure_ascii=False), encoding="utf-8")
    try:
        os.chmod(tmp, 0o600)  # contiene una chiave: solo per l'utente (dove il sistema lo permette)
    except OSError:
        pass
    tmp.replace(folder / "translation.json")


def public_view(cfg: dict) -> dict:
    """Quello che il browser può vedere: mai le chiavi, solo se ci sono."""
    return {
        "provider": cfg["provider"],
        "providers": [{"id": key, "name": name} for key, name in PROVIDERS.items()],
        "deepl_key_set": bool(cfg["deepl_key"]),
        "libretranslate_url": cfg["libretranslate_url"],
        "libretranslate_key_set": bool(cfg["libretranslate_key"]),
        "mymemory_email": cfg["mymemory_email"],
    }


def apply_update(cfg: dict, update: dict) -> dict:
    """Aggiorna solo i campi presenti; una chiave vuota la cancella, un campo assente la lascia com'è."""
    new = dict(cfg)
    if update.get("provider") is not None:
        if update["provider"] not in PROVIDERS:
            raise TranslationError("Servizio di traduzione non valido")
        new["provider"] = update["provider"]
    for field in ("deepl_key", "libretranslate_key"):
        value = update.get(field)
        if value is not None:
            value = str(value).strip()
            if len(value) > 200 or re.search(r"\s", value):
                raise TranslationError("La chiave API non è valida")
            new[field] = value
    if update.get("libretranslate_url") is not None:
        url = str(update["libretranslate_url"]).strip().rstrip("/")
        parsed = urllib.parse.urlparse(url)
        if url and (parsed.scheme not in ("http", "https") or not parsed.netloc or len(url) > 300):
            raise TranslationError("L'indirizzo del server deve iniziare con http:// o https://")
        new["libretranslate_url"] = url
    if update.get("mymemory_email") is not None:
        email = str(update["mymemory_email"]).strip()
        if email and (len(email) > 254 or not EMAIL_RE.match(email)):
            raise TranslationError("Indirizzo email non valido")
        new["mymemory_email"] = email
    return new