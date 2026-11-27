"""Lettura dei file da importare: XML di Comic Collector e testo semplice."""
import re
from datetime import date
from typing import Optional
from xml.etree.ElementTree import ParseError

from defusedxml import ElementTree as ET

# Ruoli di Comic Collector -> ruoli di Fumettario (se l'id non è qui, si usa l'etichetta del file)
ROLE_BY_ID = {
    "dfScripter": "Sceneggiatore",
    "dfPenciler": "Disegnatore",
    "dfInker": "Inchiostratore",
    "dfColorist": "Colorista",
    "dfLetterer": "Letterista",
    "dfCoverDesigner": "Artista copertina",
    "dfCoverColorist": "Colorista copertina",
    "dfUserRole1": "Soggettista",
}

# Elementi di <comic> che leggiamo
USED_TAGS = {
    "mainsection", "collectionstatus", "format", "publisher", "language",
    "purchaseprice", "purchasepricefloat", "coverprice", "coverpricefloat",
    "purchasedate", "publicationdate", "releasedate", "genres", "sections",
    "tradepaperback", "quantity", "readit", "readtimes", "readingdate",
    "coverfront", "series", "issuenr", "issueext", "isbn", "location", "owner", "notes",
    "condition", "estimatedvalue", "estimatedcurrency",
}
# Elementi che conosciamo e non importiamo di proposito
IGNORED_TAGS = {
    "id", "index", "dyncollectionstatus", "rare", "country", "tags", "links",
    "lastmodified", "dateadded", "thumbfilepath", "shoulduploadfrontcover",
    "shoulduploadbackcover", "bpcomicid", "bpcomiclastreceivedrevision", "bpseriesid",
    "wraparoundcover", "seriefirstletter", "fulltitle", "allcreators", "iskeycomic",
    "dynkeycomic", "signees", "keycategories", "slabbed", "dynslabbed", "solddate",
    "baggeddate", "submissiondate", "coverback", "issue", "collectionseriesissues",
}
# Elementi di <mainsection> (letti o ignorati di proposito)
MAIN_KNOWN = {
    "title", "subtitle", "plot", "myrating", "dynmyrating", "pagecount", "credits",
    "characters", "series", "color", "issuenr", "issueext", "issue", "bpcomicid", "notes",
}

SIZE_RE = re.compile(r"(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*cm", re.I)


def blank_comic() -> dict:
    return {
        "series": None, "number": None, "variant": None,
        "title": None, "subtitle": None, "plot": None,
        "pages": None, "barcode": None, "publisher": None,
        "format": None, "dimensions": None, "language": None, "color": None,
        "genres": [], "tpb": False,
        "pub_year": None, "pub_month": None, "pub_day": None,
        "cover_price": None, "cover_currency": "EUR",
        "creators": [], "characters": [], "stories": [], "cover_path": None,
        "status": "owned", "rating": None, "storage_box": None, "owner": None,
        "notes": None, "is_read": False, "times_read": 0, "read_date": None,
        "purchase_price": None, "purchase_currency": "EUR", "purchase_date": None,
        "condition": None, "estimated_value": None, "estimated_currency": "EUR",
        "quantity": 1,
    }


# ---------- Utilità ----------

def clean(text) -> Optional[str]:
    value = re.sub(r"[ \t\r\f\v]+", " ", text or "").strip()
    return value or None


def to_int(text) -> Optional[int]:
    try:
        return int(str(text).strip())
    except (TypeError, ValueError):
        return None


def parse_number(raw) -> Optional[float]:
    s = re.sub(r"\s", "", str(raw or ""))
    if not s:
        return None
    if "," in s and "." in s:
        s = s.replace(".", "").replace(",", ".")
    elif "," in s:
        s = s.replace(",", ".")
    elif re.fullmatch(r"\d{1,3}(\.\d{3})+", s):
        s = s.replace(".", "")  # 1.500 = millecinquecento (punto dei migliaia)
    try:
        return float(s)
    except ValueError:
        return None


def parse_price(display, number_text=None):
    """Importo e valuta da testi come '4.000,00 €' e '4000,00'."""
    value = parse_number(number_text) if number_text else None
    if value is None:
        found = re.search(r"\d[\d.,]*", display or "")
        value = parse_number(found.group()) if found else None
    text = display or ""
    currency = "EUR"
    if "$" in text:
        currency = "USD"
    elif re.search(r"₤|\blire\b|\blit\b|\bL\.", text, re.I):
        currency = "ITL"
    return value, currency


def normalize_barcode(raw) -> Optional[str]:
    text = clean(raw)
    if not text:
        return None
    digits = re.sub(r"\D", "", text)
    return digits if len(digits) >= 8 else text


def split_format(text):
    """'16x21 cm brossurato' -> ('Brossurato', '16 x 21 cm')."""
    text = clean(text)
    if not text:
        return None, None
    found = SIZE_RE.search(text)
    if not found:
        return text, None
    dims = f"{found.group(1)} x {found.group(2)} cm"
    rest = clean((text[: found.start()] + " " + text[found.end():]).strip(" ,;-"))
    return (rest[:1].upper() + rest[1:]) if rest else None, dims


def map_status(text) -> str:
    """'owned', 'wishlist' oppure 'missing' (presente nel programma ma non posseduto)."""
    t = (text or "").lower()
    if re.search(r"non\s+present|not\s+in", t):
        return "missing"
    if re.search(r"desider|wish|ordin", t):
        return "wishlist"
    return "owned"


def complete_date(y, m, d) -> Optional[date]:
    try:
        return date(y, m, d) if y and m and d else None
    except ValueError:
        return None


# ---------- XML di Comic Collector ----------

def text_of(el) -> Optional[str]:
    if el is None:
        return None
    inner = el.find("displayname")
    return clean(inner.text if inner is not None else el.text)


def flag(el) -> bool:
    if el is None:
        return False
    value = (el.attrib.get("boolvalue") or el.text or "").strip().lower()
    return value in {"1", "true", "si", "sì", "yes"}


def date_parts(el):
    """(anno, mese, giorno) da un elemento data di Comic Collector."""
    if el is None:
        return None, None, None
    y = to_int(text_of(el.find("year")))
    m = to_int(text_of(el.find("month")))
    d = to_int(text_of(el.find("day")))
    full = clean(el.findtext("date"))
    if full and not y:
        found = re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{4})", full)
        if found:
            d, m, y = int(found[1]), int(found[2]), int(found[3])
    if y is not None and not 1800 <= y <= 2100:
        y = None
    if m is not None and not 1 <= m <= 12:
        m = None
    if d is not None and not 1 <= d <= 31:
        d = None
    if m is None:
        d = None
    return y, m, d


def by_sequence(elements):
    return sorted(elements, key=lambda e: to_int(e.findtext("sequence")) or 0)


def parse_credits(el) -> list[dict]:
    out = []
    if el is None:
        return out
    for credit in by_sequence(el.findall("credit")):
        person = credit.find("person")
        name = clean(person.findtext("displayname")) if person is not None else None
        if not name:
            continue
        role_el = credit.find("role")
        role_id = clean(credit.findtext("roleid")) or (
            role_el.attrib.get("id") if role_el is not None else None
        )
        label = clean(role_el.text) if role_el is not None else None
        out.append(
            {
                "role": ROLE_BY_ID.get(role_id) or label or "Creatore",
                "name": name,
                "sort_name": clean(person.findtext("sortname")),
            }
        )
    return out


def parse_characters(el) -> list[dict]:
    out = []
    if el is None:
        return out
    for item in by_sequence(el.findall("character")):
        name = clean(item.findtext("n")) or clean(item.findtext("name")) or clean(
            item.findtext("displayname")
        )
        if not name:
            continue
        out.append(
            {
                "name": name,
                "sort_name": clean(item.findtext("sortname")),
                "real_name": clean(item.findtext("realname")),
            }
        )
    return out


def clamp_rating(value) -> Optional[int]:
    number = to_int(value)
    return number if number and 0 < number <= 10 else None


def parse_story(section) -> dict:
    return {
        "title": clean(section.findtext("title")),
        "plot": (section.findtext("plot") or "").strip() or None,
        "notes": (section.findtext("notes") or "").strip() or None,
        "rating": clamp_rating(section.findtext("myrating")),
        "start_page": to_int(section.findtext("startpage")) or 0,
        "pages": to_int(section.findtext("pagecount")),
        "color": text_of(section.find("color")),
        "creators": parse_credits(section.find("credits")),
        "characters": parse_characters(section.find("characters")),
    }


def tidy_titles(comic: dict) -> None:
    """Se il titolo è solo «Serie N° numero», usa il sottotitolo come titolo."""
    series, number, title = comic["series"], comic["number"], comic["title"]
    if series and number and title:
        pattern = rf"{re.escape(series)}\s*(?:n[°o.]?|nr\.?|#)?\s*{re.escape(number)}"
        if re.fullmatch(pattern, title, re.I):
            comic["title"], comic["subtitle"] = comic["subtitle"], None


def first_text(*pairs):
    """Primo testo non vuoto tra (elemento, nome) dati in ordine."""
    for parent, name in pairs:
        if parent is not None:
            value = text_of(parent.find(name))
            if value:
                return value
    return None


def parse_comic(c) -> dict:
    out = blank_comic()
    main = c.find("mainsection")
    if main is None:
        main = c

    out["title"] = clean(main.findtext("title"))
    out["subtitle"] = clean(main.findtext("subtitle"))
    out["plot"] = (main.findtext("plot") or "").strip() or None
    out["pages"] = to_int(main.findtext("pagecount"))
    out["rating"] = clamp_rating(main.findtext("myrating"))
    out["color"] = text_of(main.find("color"))
    out["creators"] = parse_credits(main.find("credits"))
    out["characters"] = parse_characters(main.find("characters"))

    out["series"] = first_text((main, "series"), (c, "series"))
    out["number"] = first_text((main, "issuenr"), (c, "issuenr"))
    out["variant"] = first_text((main, "issueext"), (c, "issueext"))
    out["barcode"] = normalize_barcode(first_text((c, "isbn"), (main, "isbn"), (c, "barcode")))
    out["publisher"] = text_of(c.find("publisher"))
    out["language"] = text_of(c.find("language"))
    out["format"], out["dimensions"] = split_format(text_of(c.find("format")))
    out["storage_box"] = text_of(c.find("location"))
    out["owner"] = text_of(c.find("owner"))
    out["notes"] = (main.findtext("notes") or c.findtext("notes") or "").strip() or None
    out["status"] = map_status(text_of(c.find("collectionstatus")))
    out["tpb"] = flag(c.find("tradepaperback"))
    out["quantity"] = max(1, min(99, to_int(c.findtext("quantity")) or 1))
    out["is_read"] = flag(c.find("readit"))
    out["times_read"] = to_int(c.findtext("readtimes")) or 0

    genres_el = c.find("genres")
    if genres_el is not None:
        out["genres"] = [g for g in (text_of(x) for x in genres_el) if g]

    release = c.find("releasedate")
    y, m, d = date_parts(release if release is not None else c.find("publicationdate"))
    out["pub_year"], out["pub_month"], out["pub_day"] = y, m, d

    out["cover_price"], out["cover_currency"] = parse_price(
        text_of(c.find("coverprice")), text_of(c.find("coverpricefloat"))
    )
    out["purchase_price"], out["purchase_currency"] = parse_price(
        text_of(c.find("purchaseprice")), text_of(c.find("purchasepricefloat"))
    )
    out["purchase_date"] = complete_date(*date_parts(c.find("purchasedate")))
    out["read_date"] = complete_date(*date_parts(c.find("readingdate")))

    sections = c.find("sections")
    if sections is not None:
        out["stories"] = [parse_story(s) for s in sections.findall("section")]
    out["condition"] = text_of(c.find("condition"))
    out["estimated_value"] = parse_number(c.findtext("estimatedvalue"))
    out["estimated_currency"] = (clean(c.findtext("estimatedcurrency")) or "EUR").upper()
    if out["estimated_currency"] not in {"EUR", "ITL", "USD"}:
        out["estimated_currency"] = "EUR"
    out["cover_path"] = clean(c.findtext("coverfront"))
    tidy_titles(out)
    return out


def parse_clz_xml(raw: bytes):
    try:
        root = ET.fromstring(raw)
    except (ParseError, ValueError) as exc:
        raise ValueError("Il file XML non è valido o contiene costrutti non ammessi") from exc

    items = root.findall("./comiclist/comic") or list(root.iter("comic"))
    if not items:
        raise ValueError("Nel file XML non ci sono fumetti riconoscibili (cerco gli elementi <comic>)")

    unknown: dict[str, int] = {}
    comics = []
    for c in items:
        for child in c:
            if child.tag not in USED_TAGS and child.tag not in IGNORED_TAGS:
                unknown[child.tag] = unknown.get(child.tag, 0) + 1
        main = c.find("mainsection")
        for child in (main if main is not None else []):
            if child.tag not in MAIN_KNOWN:
                name = f"mainsection/{child.tag}"
                unknown[name] = unknown.get(name, 0) + 1
        comics.append(parse_comic(c))
    return comics, {
        "unknown_tags": unknown,
        "warnings": [],
        "generator": root.attrib.get("generator"),
    }


# ---------- Testo semplice (TXT) ----------

HEADERS = {
    "serie": "series", "series": "series",
    "numero": "number", "n": "number", "n.": "number", "nr": "number",
    "uscita": "number", "uscita n.": "number", "issue": "number",
    "variant": "variant", "titolo": "title", "title": "title", "sottotitolo": "subtitle",
    "trama": "plot", "casa editrice": "publisher", "editore": "publisher",
    "anno": "year", "codice a barre": "barcode", "barcode": "barcode",
    "isbn": "barcode", "ean": "barcode",
    "prezzo": "cover_price", "prezzo copertina": "cover_price",
    "prezzo d'acquisto": "purchase_price", "prezzo acquisto": "purchase_price",
    "condizione": "condition", "valore stimato": "estimated_value",
    "note": "notes", "stato": "status", "quantità": "quantity", "quantita": "quantity",
    "formato": "format", "pagine": "pages", "num. pagine": "pages",
    "proprietario": "owner", "storage box": "storage_box",
    "genere": "genres", "generi": "genres", "lingua": "language", "colore": "color",
}

FREE_LINE = re.compile(
    r"^(?P<series>.+?)\s+(?:#|n\.?\s*|nr\.?\s*)?(?P<number>\d+[A-Za-z]?)"
    r"(?:\s*[-–—:]\s*(?P<title>.+))?$"
)


def apply_field(comic: dict, key: str, value) -> None:
    value = clean(value)
    if not value:
        return
    if key in {"series", "number", "variant", "title", "subtitle", "publisher", "notes",
               "owner", "storage_box", "language", "color"}:
        comic[key] = value
    elif key == "plot":
        comic["plot"] = value
    elif key == "year":
        year = to_int(value)
        if year and 1800 <= year <= 2100:
            comic["pub_year"] = year
    elif key == "barcode":
        comic["barcode"] = normalize_barcode(value)
    elif key == "cover_price":
        comic["cover_price"], comic["cover_currency"] = parse_price(value)
    elif key == "purchase_price":
        comic["purchase_price"], comic["purchase_currency"] = parse_price(value)
    elif key == "condition":
        comic["condition"] = value
    elif key == "estimated_value":
        comic["estimated_value"], comic["estimated_currency"] = parse_price(value)
    elif key == "status":
        comic["status"] = map_status(value)
    elif key == "quantity":
        comic["quantity"] = max(1, min(99, to_int(value) or 1))
    elif key == "format":
        comic["format"], comic["dimensions"] = split_format(value)
    elif key == "pages":
        comic["pages"] = to_int(value)
    elif key == "genres":
        comic["genres"] = [g for g in (clean(x) for x in re.split(r"[,/]", value)) if g]


def parse_txt(text: str):
    text = text.lstrip("\ufeff")
    generator = "Fumettario" if re.search(r"^\s*#\s*Fumettario", text, re.M) else None
    lines = [
        line.strip()
        for line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    ]
    lines = [line for line in lines if line and not line.startswith("#")]
    if not lines:
        raise ValueError("Il file di testo è vuoto")

    warnings: list[str] = []
    comics: list[dict] = []
    delimiter = next((d for d in ("\t", ";", "|") if d in lines[0]), None)

    if delimiter:
        cells = [c.strip().lower() for c in lines[0].split(delimiter)]
        mapped = [HEADERS.get(c) for c in cells]
        if sum(m is not None for m in mapped) >= 2:
            columns, body = mapped, lines[1:]
        else:
            columns, body = ["series", "number", "title"], lines
        for line in body:
            parts = line.split(delimiter)
            comic = blank_comic()
            for index, key in enumerate(columns):
                if key and index < len(parts):
                    apply_field(comic, key, parts[index])
            if not comic["series"] and not comic["title"]:
                warnings.append(f"Riga ignorata (senza serie né titolo): {line[:60]}")
                continue
            comics.append(comic)
    else:
        for line in lines:
            found = FREE_LINE.match(line)
            if not found:
                warnings.append(f"Riga non riconosciuta (serve «Serie numero»): {line[:60]}")
                continue
            comic = blank_comic()
            comic["series"] = clean(found["series"])
            comic["number"] = found["number"]
            comic["title"] = clean(found["title"])
            comics.append(comic)

    if not comics:
        raise ValueError("Nel file di testo non ci sono righe riconoscibili")
    return comics, {"unknown_tags": {}, "warnings": warnings, "generator": generator}