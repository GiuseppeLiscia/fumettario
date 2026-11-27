"""Motore dei filtri (Cerca → Imposta Filtro): valuta alberi di condizioni AND/OR/NOT su un albo."""
import calendar
import re
from datetime import date
from typing import Optional

MAX_DEPTH = 8
MAX_NODES = 200

FIELD_TYPES = {
    "any": "any",
    "series": "text", "title": "text", "subtitle": "text", "plot": "text",
    "publisher": "text", "format": "text", "dimensions": "text", "language": "text",
    "color": "text", "variant": "text", "barcode": "text", "notes": "text",
    "condition": "text", "owner": "text", "storage_box": "text", "status": "text",
    "number": "issue_number",
    "genre": "list", "character": "list", "creator": "list", "story_title": "list",
    "pages": "number", "year": "number", "cover_price": "number",
    "purchase_price": "number", "estimated_value": "number", "rating": "number",
    "times_read": "number", "index": "number",
    "is_read": "bool", "tpb": "bool",
    "purchase_date": "date", "read_date": "date",
}
TEXT_OPS = {"contains", "equals", "not_equals", "starts", "ends", "empty", "not_empty"}
OPERATORS = {
    "text": TEXT_OPS,
    "list": TEXT_OPS,
    "any": {"contains", "equals", "not_equals", "starts", "ends"},
    "issue_number": TEXT_OPS | {"lt", "gt"},
    "number": {"equals", "not_equals", "lt", "gt", "empty", "not_empty"},
    "date": {"equals", "not_equals", "lt", "gt", "empty", "not_empty"},
    "bool": {"equals", "not_equals"},
}
NO_VALUE = {"empty", "not_empty"}
TRUE_WORDS = {"si", "sì", "yes", "true", "1", "vero"}
FALSE_WORDS = {"no", "false", "0", "falso"}


class FilterError(ValueError):
    pass


def field_type(field) -> str:
    if isinstance(field, str) and field.startswith("role:") and len(field) > 5:
        return "list"
    kind = FIELD_TYPES.get(field)
    if not kind:
        raise FilterError(f"Campo sconosciuto: {field}")
    return kind


# ---------- Validazione ----------

def validate(node, depth=0, counter=None) -> None:
    counter = counter if counter is not None else [0]
    counter[0] += 1
    if counter[0] > MAX_NODES or depth > MAX_DEPTH:
        raise FilterError("Il filtro è troppo complesso")
    if not isinstance(node, dict):
        raise FilterError("Filtro non valido")
    kind = node.get("type")
    if kind == "group":
        if node.get("op") not in ("AND", "OR"):
            raise FilterError("Operatore di gruppo non valido")
        children = node.get("children", [])
        if not isinstance(children, list):
            raise FilterError("Filtro non valido")
        for child in children:
            validate(child, depth + 1, counter)
    elif kind == "condition":
        ftype = field_type(node.get("field"))
        if node.get("op") not in OPERATORS[ftype]:
            raise FilterError(f"Confronto non valido per il campo {node.get('field')}")
    else:
        raise FilterError("Filtro non valido")


def fields_used(node) -> set:
    if node.get("type") == "group":
        used = set()
        for child in node.get("children", []):
            used |= fields_used(child)
        return used
    return {node["field"]}


# ---------- Confronti ----------

def to_float(raw) -> Optional[float]:
    s = re.sub(r"\s", "", str(raw or ""))
    if not s:
        return None
    if "," in s and "." in s:
        s = s.replace(".", "").replace(",", ".")
    elif "," in s:
        s = s.replace(",", ".")
    elif re.fullmatch(r"\d{1,3}(\.\d{3})+", s):
        s = s.replace(".", "")  # 1.600 = milleseicento (punto dei migliaia)
    try:
        return float(s)
    except ValueError:
        return None


def parse_date_range(raw):
    s = str(raw or "").strip()
    try:
        m = re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{4})", s)
        if m:
            d = date(int(m[3]), int(m[2]), int(m[1]))
            return d, d
        m = re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})", s)
        if m:
            d = date(int(m[1]), int(m[2]), int(m[3]))
            return d, d
        m = re.fullmatch(r"(\d{1,2})/(\d{4})", s)
        if m:
            y, mo = int(m[2]), int(m[1])
            return date(y, mo, 1), date(y, mo, calendar.monthrange(y, mo)[1])
        m = re.fullmatch(r"(\d{4})", s)
        if m:
            y = int(m[1])
            return date(y, 1, 1), date(y, 12, 31)
    except ValueError:
        return None
    return None


def lead_int(text) -> Optional[int]:
    m = re.match(r"\s*(\d+)", str(text or ""))
    return int(m.group(1)) if m else None


def test_text(op, actual, value, cs) -> bool:
    a = "" if actual is None else str(actual)
    if op == "empty":
        return a.strip() == ""
    if op == "not_empty":
        return a.strip() != ""
    if not cs:
        a, value = a.lower(), value.lower()
    if op == "contains":
        return value in a
    if op == "equals":
        return a == value
    if op == "not_equals":
        return a != value
    if op == "starts":
        return a.startswith(value)
    if op == "ends":
        return a.endswith(value)
    return False


def test_many(op, items, value, cs) -> bool:
    """Campi con più valori (generi, creatori…): basta un elemento; «diverso» = nessun elemento uguale."""
    if op == "empty":
        return len(items) == 0
    if op == "not_empty":
        return len(items) > 0
    if op == "not_equals":
        return not any(test_text("equals", i, value, cs) for i in items)
    return any(test_text(op, i, value, cs) for i in items)


def test_number(op, actual, value) -> bool:
    if op == "empty":
        return actual is None
    if op == "not_empty":
        return actual is not None
    target = to_float(value)
    if target is None:
        return False
    if actual is None:
        return op == "not_equals"
    actual = float(actual)
    return {
        "equals": actual == target,
        "not_equals": actual != target,
        "lt": actual < target,
        "gt": actual > target,
    }[op]


def test_date(op, actual, value) -> bool:
    if op == "empty":
        return actual is None
    if op == "not_empty":
        return actual is not None
    span = parse_date_range(value)
    if span is None:
        return False
    if actual is None:
        return op == "not_equals"
    start, end = span
    return {
        "equals": start <= actual <= end,
        "not_equals": not (start <= actual <= end),
        "lt": actual < start,
        "gt": actual > end,
    }[op]


def test_bool(op, actual, value) -> bool:
    word = str(value or "").strip().lower()
    wanted = True if word in TRUE_WORDS else False if word in FALSE_WORDS else None
    if wanted is None:
        return False
    return (bool(actual) == wanted) if op == "equals" else (bool(actual) != wanted)


def any_values(rec) -> list:
    out = []
    for key in ("series", "title", "subtitle", "plot", "publisher", "format", "dimensions",
                "language", "color", "variant", "barcode", "notes", "condition", "owner",
                "storage_box", "status", "number"):
        if rec.get(key):
            out.append(str(rec[key]))
    for key in ("genre", "character", "creator", "story_title"):
        out.extend(rec.get(key, []))
    for key in ("pages", "year", "cover_price", "purchase_price", "estimated_value"):
        if rec.get(key) is not None:
            out.append(str(rec[key]))
    return out


# ---------- Valutazione ----------

def eval_condition(cond, rec, cs) -> Optional[bool]:
    """True/False, oppure None se la condizione non è compilata (non limita nulla)."""
    field, op = cond["field"], cond["op"]
    value = str(cond.get("value") or "")
    if op not in NO_VALUE and not value.strip():
        return None
    ftype = field_type(field)

    if ftype == "any":
        result = test_many(op, any_values(rec), value, cs)
    elif ftype == "list":
        if field.startswith("role:"):
            items = rec.get("roles", {}).get(field[5:].lower(), [])
        else:
            items = rec.get(field, [])
        result = test_many(op, items, value, cs)
    elif ftype == "text":
        result = test_text(op, rec.get(field), value, cs)
    elif ftype == "issue_number":
        if op in ("lt", "gt"):
            a, b = lead_int(rec.get("number")), lead_int(value)
            result = a is not None and b is not None and (a < b if op == "lt" else a > b)
        else:
            result = test_text(op, rec.get("number"), value, cs)
    elif ftype == "number":
        result = test_number(op, rec.get(field), value)
    elif ftype == "date":
        result = test_date(op, rec.get(field), value)
    else:
        result = test_bool(op, rec.get(field), value)
    return (not result) if cond.get("not") else result


def eval_node(node, rec, cs) -> Optional[bool]:
    if node["type"] == "condition":
        return eval_condition(node, rec, cs)
    results = [r for r in (eval_node(c, rec, cs) for c in node.get("children", [])) if r is not None]
    if not results:
        return None
    result = all(results) if node["op"] == "AND" else any(results)
    return (not result) if node.get("not") else result


def compile_filter(raw: dict) -> dict:
    root = raw.get("root") if isinstance(raw, dict) else None
    validate(root)
    if root.get("type") != "group":
        raise FilterError("Filtro non valido")
    return {"root": root, "case_sensitive": bool(raw.get("case_sensitive"))}


def matches(flt: dict, rec: dict) -> bool:
    result = eval_node(flt["root"], rec, flt["case_sensitive"])
    return True if result is None else result


# ---------- Dati di un albo ----------

def split_genres(text):
    return [g.strip() for g in (text or "").split(",") if g.strip()]


def build_record(copy, issue, series, extras) -> dict:
    iid = issue.id
    roles: dict = {}
    names = []
    for role, name in extras["creators"].get(iid, []):
        roles.setdefault(role.lower(), []).append(name)
        names.append(name)
    return {
        "series": series.title, "title": issue.title, "subtitle": issue.subtitle,
        "plot": issue.plot, "publisher": issue.publisher, "format": issue.format,
        "dimensions": issue.dimensions, "language": issue.language, "color": issue.color,
        "variant": issue.variant, "barcode": issue.barcode, "number": issue.number,
        "notes": copy.notes, "condition": copy.condition, "owner": copy.owner,
        "storage_box": copy.storage_box,
        "status": "Posseduto" if copy.status == "owned" else "Lista desideri",
        "status_raw": copy.status,
        "loan_to": extras.get("loans", {}).get(copy.id),
        "genre": split_genres(issue.genres),
        "character": extras["characters"].get(iid, []),
        "creator": names,
        "roles": roles,
        "story_title": extras["stories"].get(iid, []),
        "pages": issue.pages, "year": issue.pub_year, "cover_price": issue.cover_price,
        "purchase_price": copy.purchase_price, "estimated_value": copy.estimated_value,
        "rating": copy.rating or None, "times_read": copy.times_read or 0, "index": copy.id,
        "is_read": copy.is_read, "tpb": issue.tpb,
        "purchase_date": copy.purchase_date, "read_date": copy.read_date,
    }
# ---------- Cartelle (Visualizza → Cartelle) ----------

NONE_KEY = "__none__"
FOLDER_SIMPLE = {"series", "publisher", "format", "color", "owner", "storage_box"}
FOLDER_KEYS = FOLDER_SIMPLE | {"year", "genre", "character", "status", "loan"}
STATUS_FOLDER = {"owned": "Nella collezione", "wishlist": "Lista desideri"}


def valid_folder(by) -> bool:
    return by in FOLDER_KEYS or (isinstance(by, str) and by.startswith("role:") and len(by) > 5)


def folder_fields(by) -> set:
    """Dati aggiuntivi da caricare per raggruppare per questo criterio."""
    if by == "character":
        return {"character"}
    if by == "loan":
        return {"loan"}
    if by == "loan":
        return {"loan"}
    if isinstance(by, str) and by.startswith("role:"):
        return {by}
    return set()


def unique(items) -> list:
    return list(dict.fromkeys(i for i in items if i))


def folder_values(rec, by) -> list:
    """Cartelle in cui compare un albo per il criterio scelto (vuoto = «[Nessuno]»)."""
    if by == "year":
        return [str(rec["year"])] if rec.get("year") else []
    if by in FOLDER_SIMPLE:
        value = str(rec.get(by) or "").strip()
        return [value] if value else []
    if by == "genre":
        return unique(rec.get("genre", []))
    if by == "character":
        return unique(rec.get("character", []))
    if by == "status":
        return [STATUS_FOLDER.get(rec.get("status_raw"), "Nella collezione")]
    if by == "loan":
        return [rec["loan_to"]] if rec.get("loan_to") else []  # solo chi ha ancora il fumetto
    if isinstance(by, str) and by.startswith("role:"):
        return unique(rec.get("roles", {}).get(by[5:].lower(), []))
    raise FilterError("Cartella sconosciuta")


def folder_sort_key(by):
    return (lambda n: int(n)) if by == "year" else (lambda n: n.lower())