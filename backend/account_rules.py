"""Regole dell'account: profilo, password, accesso senza password e limite ai tentativi."""
import ipaddress
import math
import re
import time
from collections import deque
from pathlib import Path

USERNAME_MAX = 40
NAME_MAX = 60
EMAIL_MAX = 254
PASSWORD_MIN = 8
PASSWORD_MAX = 200
SHORT_SESSION_HOURS = 12  # durata della sessione se non si resta collegati
AVATAR_MAX_BYTES = 2 * 1024 * 1024
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]{2,}$")


class AccountError(ValueError):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


# ---------- Profilo ----------

def _squash(raw) -> str:
    return " ".join(str(raw or "").split())


def clean_username(raw) -> str:
    name = _squash(raw)
    if not name:
        raise AccountError("Indica un nome utente")
    if len(name) > USERNAME_MAX:
        raise AccountError(f"Il nome utente è troppo lungo (massimo {USERNAME_MAX} caratteri)")
    return name


def clean_display_name(raw):
    name = _squash(raw)
    if len(name) > NAME_MAX:
        raise AccountError(f"Il nome è troppo lungo (massimo {NAME_MAX} caratteri)")
    return name or None


def clean_email(raw):
    email = str(raw or "").strip()
    if not email:
        return None
    if len(email) > EMAIL_MAX or not EMAIL_RE.match(email):
        raise AccountError("Indirizzo email non valido")
    return email


def check_new_password(current: str, new: str) -> None:
    if len(new) < PASSWORD_MIN:
        raise AccountError(f"La nuova password deve avere almeno {PASSWORD_MIN} caratteri")
    if len(new) > PASSWORD_MAX:
        raise AccountError(f"La nuova password è troppo lunga (massimo {PASSWORD_MAX} caratteri)")
    if new == current:
        raise AccountError("La nuova password deve essere diversa da quella attuale")


# ---------- Accesso senza password (solo da questo computer) ----------

def _is_loopback(value) -> bool:
    text = str(value).strip().strip('"').strip("[]")
    if text.lower() == "localhost":
        return True
    try:
        ip = ipaddress.ip_address(text)
    except ValueError:
        return False
    if ip.version == 6 and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return ip.is_loopback


def is_local_request(client_host, headers) -> bool:
    """Vero solo se la richiesta arriva da questo computer e non da un proxy o da un tunnel (Cloudflare, ngrok…)."""
    if not client_host or not _is_loopback(client_host):
        return False
    lowered = {str(k).lower(): v for k, v in (headers or {}).items()}
    for name in ("x-forwarded-for", "x-real-ip", "cf-connecting-ip", "true-client-ip"):
        value = lowered.get(name)
        if value and not all(_is_loopback(part) for part in str(value).split(",")):
            return False
    forwarded = lowered.get("forwarded")
    if forwarded:
        for match in re.finditer(r'for="?\[?([^;,\]"]+)', str(forwarded), re.I):
            if not _is_loopback(match.group(1)):
                return False
    return True


def should_autologin(*, user_count, authenticated, require_password, local, blocked) -> bool:
    """Apertura senza password: un solo account che non la richiede, da questo computer, e senza una disconnessione esplicita."""
    return user_count == 1 and not authenticated and not require_password and local and not blocked


# ---------- Limite ai tentativi sbagliati ----------

class AttemptLimiter:
    def __init__(self, limit: int = 5, window: float = 600.0):
        self.limit, self.window = limit, window
        self._fails: dict = {}

    def _recent(self, key, now):
        queue = self._fails.setdefault(key, deque())
        while queue and now - queue[0] > self.window:
            queue.popleft()
        return queue

    def check(self, key, now=None) -> None:
        now = time.monotonic() if now is None else now
        queue = self._recent(key, now)
        if len(queue) >= self.limit:
            minutes = max(1, math.ceil((self.window - (now - queue[0])) / 60))
            unit = "minuto" if minutes == 1 else "minuti"
            raise AccountError(f"Troppi tentativi: riprova tra {minutes} {unit}", status=429)

    def fail(self, key, now=None) -> None:
        now = time.monotonic() if now is None else now
        self._recent(key, now).append(now)

    def reset(self, key) -> None:
        self._fails.pop(key, None)


# ---------- Spazio occupato ----------

def folder_size(path) -> int:
    total = 0
    path = Path(path)
    if not path.is_dir():
        return 0
    for item in path.rglob("*"):
        try:
            if item.is_file():
                total += item.stat().st_size
        except OSError:
            continue
    return total


def database_size(db_path) -> int:
    """Il file del database e gli eventuali file temporanei di SQLite."""
    base = Path(db_path)
    total = 0
    for item in (base, Path(f"{base}-wal"), Path(f"{base}-shm")):
        try:
            total += item.stat().st_size
        except OSError:
            pass
    return total


# ---------- Immagine del profilo ----------

def image_extension(data: bytes):
    """Estensione del file in base ai primi byte; None se non è un'immagine JPEG, PNG, WebP o GIF."""
    if data[:3] == b"\xff\xd8\xff":
        return ".jpg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return ".png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return ".gif"
    return None