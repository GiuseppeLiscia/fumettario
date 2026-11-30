"""Protezione dell'accesso: limite ai tentativi sbagliati, per nome utente e per indirizzo."""
from account_rules import AccountError, AttemptLimiter
from fastapi import HTTPException

PER_USER = AttemptLimiter(limit=5, window=600.0)  # 5 errori ogni 10 minuti per ogni nome utente
PER_ADDRESS = AttemptLimiter(limit=30, window=600.0)  # 30 errori ogni 10 minuti da uno stesso indirizzo


def client_address(host, headers) -> str:
    """Indirizzo di chi sta accedendo. Dietro a un tunnel (Cloudflare…) la richiesta arriva da
    127.0.0.1: in quel caso si legge l'indirizzo vero dalle intestazioni del tunnel."""
    lowered = {str(k).lower(): v for k, v in (headers or {}).items()}
    forwarded = lowered.get("cf-connecting-ip") or str(lowered.get("x-forwarded-for") or "").split(",")[0].strip()
    return forwarded or host or "sconosciuto"


def _keys(address: str, username: str):
    return (PER_USER, f"u:{(username or '').strip().lower()}"), (PER_ADDRESS, f"a:{address}")


def check_attempts(address: str, username: str) -> None:
    """Da chiamare PRIMA di controllare la password: blocca se ci sono stati troppi errori."""
    try:
        for limiter, key in _keys(address, username):
            limiter.check(key)
    except AccountError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc)) from exc


def record_failure(address: str, username: str) -> None:
    for limiter, key in _keys(address, username):
        limiter.fail(key)


def record_success(address: str, username: str) -> None:
    (user_limiter, user_key), _ = _keys(address, username)
    user_limiter.reset(user_key)  # un accesso riuscito azzera gli errori di quell'utente