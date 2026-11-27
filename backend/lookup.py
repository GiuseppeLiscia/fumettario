import time
import os
import re
from typing import Optional

import httpx

GOOGLE_KEY = os.getenv("GOOGLE_BOOKS_API_KEY")
HEADERS = {"User-Agent": "Fumettario/0.1 (uso personale)"}
TIMEOUT = httpx.Timeout(5.0, connect=3.0)
DEADLINE = 12.0

def clean_code(raw: str) -> str:
    return re.sub(r"\D", "", raw or "")


def from_google(client: httpx.Client, code: str) -> Optional[dict]:
    params = {"q": f"isbn:{code}", "country": "IT", "maxResults": 1}
    if GOOGLE_KEY:
        params["key"] = GOOGLE_KEY
    resp = client.get("https://www.googleapis.com/books/v1/volumes", params=params)
    resp.raise_for_status()
    items = resp.json().get("items") or []
    if not items:
        return None
    info = items[0].get("volumeInfo", {})
    title = info.get("title")
    if not title:
        return None
    if info.get("subtitle"):
        title = f"{title}: {info['subtitle']}"
    links = info.get("imageLinks") or {}
    cover = links.get("thumbnail") or links.get("smallThumbnail")
    return {
        "title": title,
        "authors": ", ".join(info.get("authors", [])) or None,
        "publisher": info.get("publisher"),
        "cover_url": cover.replace("http://", "https://") if cover else None,
        "source": "Google Books",
    }


def from_open_library(client: httpx.Client, code: str) -> Optional[dict]:
    resp = client.get(f"https://openlibrary.org/isbn/{code}.json")
    if resp.status_code == 404:
        return None
    resp.raise_for_status()
    edition = resp.json()
    title = edition.get("title")
    if not title:
        return None
    if edition.get("subtitle"):
        title = f"{title}: {edition['subtitle']}"

    authors = []
    for ref in edition.get("authors", [])[:3]:
        try:
            r = client.get(f"https://openlibrary.org{ref['key']}.json")
            if r.status_code == 200 and r.json().get("name"):
                authors.append(r.json()["name"])
        except (httpx.HTTPError, ValueError, KeyError):
            pass

    covers = [c for c in edition.get("covers", []) if isinstance(c, int) and c > 0]
    return {
        "title": title,
        "authors": ", ".join(authors) or None,
        "publisher": ", ".join(edition.get("publishers", [])) or None,
        "cover_url": (
            f"https://covers.openlibrary.org/b/id/{covers[0]}-L.jpg" if covers else None
        ),
        "source": "Open Library",
    }


def lookup_barcode(raw: str) -> Optional[dict]:
    code = clean_code(raw)
    if len(code) not in (10, 13):
        return None
    start = time.monotonic()
    with httpx.Client(timeout=TIMEOUT, headers=HEADERS, follow_redirects=True) as client:
        for source in (from_google, from_open_library):
            if time.monotonic() - start > DEADLINE:
                break
            try:
                result = source(client, code)
            except (httpx.HTTPError, ValueError):
                continue
            if result:
                return result
    return None

def split_periodical(code: str):
    """Periodici: prefisso 977 (13 cifre) più un eventuale codice aggiuntivo di 2 o 5 cifre."""
    if code.startswith("977") and len(code) in (13, 15, 18):
        return code[:13], code[13:]
    return None


def suggest_number(addon: str) -> Optional[str]:
    if len(addon) == 5 and addon[1:].isdigit():
        number = int(addon[1:])
        return str(number) if number > 0 else None
    return None