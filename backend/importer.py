"""Importazione di fumetti (da XML di Comic Collector o TXT) nel database aperto."""
import re
from datetime import datetime
from pathlib import Path

from sqlmodel import select

from covers import store_cover
from models import (
    Character,
    Copy,
    Creator,
    Issue,
    ListValue,
    Series,
    Story,
    StoryCharacter,
    StoryCreator,
)

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}
MAX_COVER_BYTES = 8 * 1024 * 1024
MAX_ROWS = 25
MAX_WARNINGS = 50
EURO_FROM_YEAR = 2002  # prima di questo anno i prezzi erano in lire

COLOR_ALIASES = {
    "colori": "A colori",
    "colore": "A colori",
    "a colori": "A colori",
    "bianco e nero": "Bianco e nero",
    "b/n": "Bianco e nero",
    "b&n": "Bianco e nero",
    "bn": "Bianco e nero",
}

class Importer:
    def __init__(self, session, options, dry):
        self.session = session
        self.options = options
        self.dry = dry
        self.report = {
            "found": 0,
            "created_series": 0,
            "created_issues": 0,
            "created_copies": 0,
            "added_to_existing": 0,
            "skipped": 0,
            "not_owned": 0,
            "covers_imported": 0,
            "covers_found": 0,
            "covers_missing": 0,
            "rows": [],
            "warnings": [],
        }

        self.lists = {}
        for item in session.exec(select(ListValue)).all():
            self.lists.setdefault(item.kind, {})[item.name.lower()] = item.name

        self.series = {s.title.lower(): s for s in session.exec(select(Series)).all()}
        by_id = {s.id: s for s in self.series.values()}
        self.known = {}  # titolo serie (minuscolo) -> albi già presenti
        for issue in session.exec(select(Issue)).all():
            series = by_id.get(issue.series_id)
            if series:
                self.known.setdefault(series.title.lower(), []).append(
                    {
                        "id": issue.id,
                        "number": issue.number,
                        "variant": issue.variant or None,
                        "title": issue.title or None,
                        "subtitle": issue.subtitle or None,
                    }
                )

    # ---------- Utilità ----------

    def warn(self, text):
        if len(self.report["warnings"]) < MAX_WARNINGS:
            self.report["warnings"].append(text)

    def list_value(self, kind, value):
        """Valore di un elenco (formato, genere…): riusa quello esistente o lo aggiunge."""
        value = re.sub(r"\s+", " ", (value or "").replace(",", " ")).strip()[:80]
        if not value:
            return None
        if kind == "color":
            value = COLOR_ALIASES.get(value.lower(), value)
        known = self.lists.setdefault(kind, {})
        existing = known.get(value.lower())
        if existing:
            return existing
        known[value.lower()] = value
        if not self.dry:
            self.session.add(ListValue(kind=kind, name=value))
        return value

    def currency(self, currency, year):
        if (
            currency == "EUR"
            and self.options["lire_before_2002"]
            and year
            and year < EURO_FROM_YEAR
        ):
            return "ITL"
        return currency

    def next_number(self, key):
        numbers = []
        for issue in self.known.get(key, []):
            found = re.match(r"\d+", issue["number"] or "")
            if found:
                numbers.append(int(found.group()))
        return str(max(numbers) + 1) if numbers else "1"

    def find_existing(self, key, number, derived, c):
        for issue in self.known.get(key, []):
            if derived:
                if issue["title"] == c["title"] and issue["subtitle"] == c["subtitle"]:
                    return issue
            elif issue["number"] == number and issue["variant"] == (c["variant"] or None):
                return issue
        return None

    # ---------- Un fumetto ----------

    def add(self, c):
        self.report["found"] += 1

        series_title, number, derived = c["series"], c["number"], False
        if not series_title:
            derived = True
            if self.options["no_series"] == "shared":
                series_title = "Senza serie"
            else:
                series_title = c["title"] or c["subtitle"] or "Senza titolo"
        elif not number:
            derived = True
        key = series_title.lower()

        existing = self.find_existing(key, number, derived, c)
        if existing:
            number = existing["number"]
        elif derived:
            number = self.next_number(key)

        row = {
            "series": series_title,
            "number": number,
            "title": c["title"] or c["subtitle"] or "",
            "action": "",
        }

        if c["status"] == "missing" and self.options["not_owned"] == "skip":
            row["action"] = "non presente nella collezione: saltato"
            self.report["not_owned"] += 1
        elif existing and existing.get("fresh"):
            row["action"] = "stesso albo del file: aggiunta una copia"
            self.create_copies(existing["id"], c)
        elif existing and self.options["on_duplicate"] == "skip":
            row["action"] = "già presente: saltato"
            self.report["skipped"] += 1
        elif existing:
            row["action"] = "già presente: aggiunta una copia"
            self.report["added_to_existing"] += 1
            self.create_copies(existing["id"], c)
        else:
            row["action"] = "nuovo"
            issue_id = self.create_issue(series_title, key, number, c)
            self.create_copies(issue_id, c)

        if len(self.report["rows"]) < MAX_ROWS:
            self.report["rows"].append(row)

    def create_issue(self, series_title, key, number, c):
        series = self.series.get(key)
        if series is None:
            self.report["created_series"] += 1
            series = Series(title=series_title)
            if not self.dry:
                self.session.add(series)
                self.session.flush()
            self.series[key] = series

        genres = [g for g in (self.list_value("genre", x) for x in c["genres"]) if g]
        fmt = self.list_value("format", c["format"])
        publisher = self.list_value("publisher", c["publisher"])
        language = self.list_value("language", c["language"])
        color = self.list_value("color", c["color"])
        self.report["created_issues"] += 1

        issue_id = None
        if self.dry:
            self.check_cover(c)
        else:
            issue = Issue(
                series_id=series.id,
                number=number,
                title=c["title"],
                subtitle=c["subtitle"],
                plot=c["plot"],
                genres=", ".join(genres) or None,
                pages=c["pages"],
                language=language,
                color=color,
                format=fmt,
                dimensions=c["dimensions"],
                publisher=publisher,
                tpb=c["tpb"],
                variant=c["variant"],
                pub_day=c["pub_day"],
                pub_month=c["pub_month"],
                pub_year=c["pub_year"],
                cover_price=c["cover_price"],
                cover_currency=self.currency(c["cover_currency"], c["pub_year"]),
                barcode=c["barcode"],
            )
            self.session.add(issue)
            self.session.flush()
            issue_id = issue.id
            self.add_credits(issue_id, c)
            self.add_stories(issue_id, c["stories"])
            self.import_cover(issue, series_title, c)

        self.known.setdefault(key, []).append(
            {
                "id": issue_id,
                "number": number,
                "variant": c["variant"] or None,
                "title": c["title"] or None,
                "subtitle": c["subtitle"] or None,
                "fresh": True,
            }
        )
        return issue_id

    def add_credits(self, issue_id, c):
        for item in c["creators"]:
            self.session.add(
                Creator(
                    issue_id=issue_id,
                    role=item["role"],
                    name=item["name"],
                    sort_name=item["sort_name"],
                )
            )
        for item in c["characters"]:
            self.session.add(
                Character(
                    issue_id=issue_id,
                    name=item["name"],
                    sort_name=item["sort_name"],
                    real_name=item["real_name"],
                )
            )

    def add_stories(self, issue_id, stories):
        now = datetime.now().replace(microsecond=0).isoformat()
        for position, s in enumerate(stories):
            story = Story(
                issue_id=issue_id,
                position=position,
                title=s["title"],
                start_page=s["start_page"],
                pages=s["pages"],
                color=self.list_value("color", s["color"]),
                rating=s["rating"],
                plot=s["plot"],
                notes=s["notes"],
                updated_at=now,
            )
            self.session.add(story)
            self.session.flush()
            for item in s["creators"]:
                self.session.add(
                    StoryCreator(
                        story_id=story.id,
                        role=item["role"],
                        name=item["name"],
                        sort_name=item["sort_name"],
                    )
                )
            for item in s["characters"]:
                self.session.add(
                    StoryCharacter(
                        story_id=story.id,
                        name=item["name"],
                        sort_name=item["sort_name"],
                        real_name=item["real_name"],
                    )
                )

    def create_copies(self, issue_id, c):
        status = "wishlist" if c["status"] == "missing" else c["status"]
        self.report["created_copies"] += c["quantity"]
        storage = self.list_value("storage_box", c["storage_box"])
        owner = self.list_value("owner", c["owner"])
        if self.dry:
            return
        purchase_year = c["purchase_date"].year if c["purchase_date"] else c["pub_year"]
        for _ in range(c["quantity"]):
            self.session.add(
                Copy(
                    issue_id=issue_id,
                    status=status,
                    rating=c["rating"],
                    notes=c["notes"],
                    storage_box=storage,
                    owner=owner,
                    is_read=c["is_read"],
                    times_read=c["times_read"],
                    read_date=c["read_date"],
                    condition=c["condition"],
                    estimated_value=c["estimated_value"],
                    estimated_currency=self.currency(c["estimated_currency"], purchase_year),
                    purchase_price=c["purchase_price"],
                    purchase_currency=self.currency(c["purchase_currency"], purchase_year),
                    purchase_date=c["purchase_date"],
                )
            )

    # ---------- Copertine ----------

    def cover_file(self, c):
        raw = c["cover_path"]
        if not raw or not self.options["covers"]:
            return None
        try:
            path = Path(raw)
            if (
                path.suffix.lower() in IMAGE_EXTS
                and path.is_file()
                and path.stat().st_size <= MAX_COVER_BYTES
            ):
                return path
        except (OSError, ValueError):
            pass
        return None

    def check_cover(self, c):
        if c["cover_path"] and self.options["covers"]:
            key = "covers_found" if self.cover_file(c) else "covers_missing"
            self.report[key] += 1

    def import_cover(self, issue, series_title, c):
        if not c["cover_path"] or not self.options["covers"]:
            return
        path = self.cover_file(c)
        if path is None:
            self.report["covers_missing"] += 1
            return
        url = store_cover(path.read_bytes(), series_title, issue.number, issue.id, None, "front")
        if url:
            issue.cover_url = url
            self.report["covers_imported"] += 1
        else:
            self.warn(f"Copertina non valida (non è JPEG, PNG o WebP): {path.name}")


def import_comics(session, comics, options, dry):
    importer = Importer(session, options, dry)
    for comic in comics:
        importer.add(comic)
    if not dry:
        session.commit()
    return importer.report