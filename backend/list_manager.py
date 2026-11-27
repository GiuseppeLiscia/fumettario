"""Gestione delle liste (Modifica → Gestisci Liste): elenco, aggiunta, modifica, unione ed eliminazione."""
import re

from covers import organize_cover

LABELS = {
    "publisher": "Casa Editrice",
    "character": "Personaggio",
    "creator": "Riconoscimenti",
    "series": "Serie",
    "color": "Colore",
    "format": "Formato",
    "genre": "Genere",
    "language": "Linguaggio",
    "owner": "Proprietario",
    "storage_box": "Storage Box",
    "borrower": "Prestato a",
}

# Elenchi di valori: dove vengono usati
VALUE_USAGE = {
    "publisher": [("issue", "publisher")],
    "format": [("issue", "format")],
    "language": [("issue", "language")],
    "color": [("issue", "color"), ("stories", "color")],
    "owner": [("copies", "owner")],
    "storage_box": [("copies", "storage_box")],
    "borrower": [("loans", "borrower")],
}

# Nomi che esistono solo se usati negli albi
PEOPLE = {
    "creator": {"tables": [("creators", "issue_id"), ("story_creators", "story_id")], "by_role": True},
    "character": {"tables": [("characters", "issue_id"), ("story_characters", "story_id")], "by_role": False},
}


class ListError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status


def suggest_sort(name: str) -> str:
    parts = name.strip().split()
    if len(parts) < 2:
        return name.strip()
    return f"{parts[-1]}, {' '.join(parts[:-1])}"


def clean_name(kind: str, raw) -> str:
    text = re.sub(r"\s+", " ", str(raw or "")).strip()
    if kind in VALUE_USAGE or kind == "genre":
        text = re.sub(r"\s+", " ", text.replace(",", " ")).strip()
    if not text:
        raise ListError("Il nome non può essere vuoto")
    return text[:200] if kind in ("series", *PEOPLE) else text[:80]


def run(conn, sql, params=()):
    return conn.exec_driver_sql(sql, params)


# ---------- Generi (salvati come testo separato da virgole) ----------

def replace_genre(conn, mapping: dict) -> None:
    """mapping: genere -> nuovo nome, oppure None per toglierlo."""
    rows = run(conn, "SELECT id, genres FROM issue WHERE genres IS NOT NULL AND genres != ''").fetchall()
    for issue_id, value in rows:
        tokens = [t.strip() for t in value.split(",") if t.strip()]
        updated = []
        for token in tokens:
            new = mapping.get(token, token)
            if new and new not in updated:
                updated.append(new)
        if updated != tokens:
            run(conn, "UPDATE issue SET genres = ? WHERE id = ?", (", ".join(updated) or None, issue_id))


def genre_counts(conn) -> dict:
    counts: dict = {}
    for (value,) in run(conn, "SELECT genres FROM issue WHERE genres IS NOT NULL AND genres != ''").fetchall():
        for name in {g.strip() for g in value.split(",") if g.strip()}:
            counts[name] = counts.get(name, 0) + 1
    return counts


# ---------- Elenco ----------

def usage_counts(conn, kind) -> dict:
    counts: dict = {}
    for table, column in VALUE_USAGE[kind]:
        rows = run(
            conn,
            f"SELECT {column}, COUNT(*) FROM {table} "
            f"WHERE {column} IS NOT NULL AND {column} != '' GROUP BY {column}",
        ).fetchall()
        for name, n in rows:
            counts[name] = counts.get(name, 0) + n
    return counts


def stored_names(conn, kind) -> list:
    return [r[0] for r in run(conn, "SELECT name FROM list_values WHERE kind = ?", (kind,)).fetchall()]


def sort_items(items):
    return sorted(items, key=lambda i: i["name"].lower())


def list_items(conn, kind: str) -> list:
    if kind in VALUE_USAGE or kind == "genre":
        counts = genre_counts(conn) if kind == "genre" else usage_counts(conn, kind)
        names = set(stored_names(conn, kind)) | set(counts)
        return sort_items([{"name": n, "used": counts.get(n, 0)} for n in names])
    if kind == "series":
        rows = run(
            conn,
            "SELECT s.title, COUNT(i.id) FROM series s "
            "LEFT JOIN issue i ON i.series_id = s.id GROUP BY s.id, s.title",
        ).fetchall()
        return sort_items([{"name": t, "used": n} for t, n in rows])
    if kind in PEOPLE:
        counts: dict = {}
        for table, _ in PEOPLE[kind]["tables"]:
            for name, n in run(conn, f"SELECT name, COUNT(*) FROM {table} GROUP BY name").fetchall():
                counts[name] = counts.get(name, 0) + n
        return sort_items([{"name": n, "used": c} for n, c in counts.items()])
    raise ListError("Elenco sconosciuto", 404)


def names_of(conn, kind) -> list:
    return [i["name"] for i in list_items(conn, kind)]


def ensure_stored(conn, kind, name) -> None:
    if not run(conn, "SELECT 1 FROM list_values WHERE kind = ? AND name = ?", (kind, name)).fetchall():
        run(conn, "INSERT INTO list_values (kind, name) VALUES (?, ?)", (kind, name))


# ---------- Serie ----------

def series_id(conn, title):
    rows = run(conn, "SELECT id FROM series WHERE title = ?", (title,)).fetchall()
    if not rows:
        raise ListError("Serie non trovata", 404)
    return rows[0][0]


def organize_series_covers(conn, sid, title) -> None:
    rows = run(conn, "SELECT id, number, cover_url, back_cover_url FROM issue WHERE series_id = ?", (sid,)).fetchall()
    for issue_id, number, front, back in rows:
        new_front = organize_cover(front, title, number, issue_id, "front") if front else front
        new_back = organize_cover(back, title, number, issue_id, "back") if back else back
        if (new_front, new_back) != (front, back):
            run(conn, "UPDATE issue SET cover_url = ?, back_cover_url = ? WHERE id = ?", (new_front, new_back, issue_id))


# ---------- Creatori e personaggi ----------

def sort_rule(kind, name):
    return suggest_sort(name) if kind == "creator" else name


def rename_people(conn, kind, old, new) -> None:
    for table, _ in PEOPLE[kind]["tables"]:
        run(
            conn,
            f"UPDATE {table} SET sort_name = ? WHERE name = ? "
            "AND (sort_name IS NULL OR sort_name = '' OR sort_name = ?)",
            (sort_rule(kind, new), old, sort_rule(kind, old)),
        )
        run(conn, f"UPDATE {table} SET name = ? WHERE name = ?", (new, old))


def dedupe_people(conn, kind, name) -> None:
    for table, parent in PEOPLE[kind]["tables"]:
        group = f"{parent}, name" + (", role" if PEOPLE[kind]["by_role"] else "")
        run(
            conn,
            f"DELETE FROM {table} WHERE name = ? AND id NOT IN "
            f"(SELECT MIN(id) FROM {table} WHERE name = ? GROUP BY {group})",
            (name, name),
        )


# ---------- Operazioni ----------

def add_item(conn, kind: str, name: str) -> str:
    if kind in PEOPLE:
        raise ListError("I nomi dei creatori e dei personaggi si aggiungono dalla scheda dei fumetti")
    name = clean_name(kind, name)
    if any(n.lower() == name.lower() for n in names_of(conn, kind)):
        raise ListError("Esiste già un elemento con questo nome", 409)
    if kind == "series":
        run(conn, "INSERT INTO series (title) VALUES (?)", (name,))
    else:
        run(conn, "INSERT INTO list_values (kind, name) VALUES (?, ?)", (kind, name))
    return name


def rename_item(conn, kind: str, old: str, new: str) -> str:
    names = names_of(conn, kind)
    if old not in names:
        raise ListError("Elemento non trovato", 404)
    new = clean_name(kind, new)
    if new == old:
        return new
    if any(n.lower() == new.lower() and n != old for n in names):
        raise ListError("Esiste già un elemento con questo nome: per riunirli usa «Unisci»", 409)

    if kind == "series":
        sid = series_id(conn, old)
        run(conn, "UPDATE series SET title = ? WHERE id = ?", (new, sid))
        organize_series_covers(conn, sid, new)
    elif kind in PEOPLE:
        rename_people(conn, kind, old, new)
    else:
        if kind == "genre":
            replace_genre(conn, {old: new})
        else:
            for table, column in VALUE_USAGE[kind]:
                run(conn, f"UPDATE {table} SET {column} = ? WHERE {column} = ?", (new, old))
        run(conn, "UPDATE list_values SET name = ? WHERE kind = ? AND name = ?", (new, kind, old))
        ensure_stored(conn, kind, new)
    return new


def delete_values(conn, kind: str, names: list) -> None:
    """Elimina valori, persone o serie senza albi (le serie con albi le gestisce il router)."""
    for name in names:
        if kind == "series":
            run(conn, "DELETE FROM series WHERE title = ?", (name,))
        elif kind in PEOPLE:
            for table, _ in PEOPLE[kind]["tables"]:
                run(conn, f"DELETE FROM {table} WHERE name = ?", (name,))
        else:
            if kind == "genre":
                replace_genre(conn, {name: None})
            elif kind == "borrower":
                run(conn, "DELETE FROM loans WHERE borrower = ?", (name,))  # i prestiti non possono restare senza nome
            else:
                for table, column in VALUE_USAGE[kind]:
                    run(conn, f"UPDATE {table} SET {column} = NULL WHERE {column} = ?", (name,))
            run(conn, "DELETE FROM list_values WHERE kind = ? AND name = ?", (kind, name))


def merge_items(conn, kind: str, names: list, target: str) -> None:
    names = list(dict.fromkeys(names))
    if len(names) < 2 or target not in names:
        raise ListError("Scegli almeno due elementi e quello da mantenere")
    existing = set(names_of(conn, kind))
    if any(n not in existing for n in names):
        raise ListError("Elemento non trovato", 404)
    sources = [n for n in names if n != target]

    if kind == "series":
        tid = series_id(conn, target)
        for source in sources:
            sid = series_id(conn, source)
            run(conn, "UPDATE issue SET series_id = ? WHERE series_id = ?", (tid, sid))
            run(conn, "DELETE FROM series WHERE id = ?", (sid,))
        organize_series_covers(conn, tid, target)
    elif kind in PEOPLE:
        for source in sources:
            rename_people(conn, kind, source, target)
        dedupe_people(conn, kind, target)
    else:
        if kind == "genre":
            replace_genre(conn, {s: target for s in sources})
        else:
            for table, column in VALUE_USAGE[kind]:
                for source in sources:
                    run(conn, f"UPDATE {table} SET {column} = ? WHERE {column} = ?", (target, source))
        for source in sources:
            run(conn, "DELETE FROM list_values WHERE kind = ? AND name = ?", (kind, source))
        ensure_stored(conn, kind, target)