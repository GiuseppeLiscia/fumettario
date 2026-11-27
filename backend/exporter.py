"""Esportazione della collezione in XML (struttura di Comic Collector) e in TXT."""
import re
import xml.etree.ElementTree as ET
from datetime import datetime

CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")

TXT_COLUMNS = [
    "Serie", "Numero", "Variant", "Titolo", "Sottotitolo", "Casa editrice", "Anno",
    "Codice a barre", "Formato", "Pagine", "Genere", "Lingua", "Colore",
    "Prezzo copertina", "Prezzo d'acquisto", "Condizione", "Valore stimato",
    "Stato", "Quantità", "Proprietario", "Storage Box", "Note", "Trama",
]
STATUS_LABELS = {"owned": "Nella collezione", "wishlist": "Lista desideri"}


# ---------- Utilità ----------

def it_number(value, decimals=2) -> str:
    text = f"{value:,.{decimals}f}"
    return text.replace(",", "X").replace(".", ",").replace("X", ".")


def money_display(value, currency):
    """4000 ITL -> '4.000 L.', 5.8 EUR -> '5,80 €' (la valuta si rilegge dal simbolo)."""
    if value is None:
        return None
    if currency == "ITL":
        return f"{it_number(value, 0)} L."
    if currency == "USD":
        return f"{it_number(value)} $"
    return f"{it_number(value)} €"


def money_float(value):
    return None if value is None else f"{value:.2f}".replace(".", ",")


def slash_date(d) -> str:
    return d.strftime("%d/%m/%Y")


# ---------- XML ----------

def sub(parent, tag, value=None):
    el = ET.SubElement(parent, tag)
    if value not in (None, ""):
        el.text = CONTROL.sub("", str(value))
    return el


def put(parent, tag, value):
    if value in (None, ""):
        return None
    return sub(parent, tag, value)


def put_named(parent, tag, value):
    if not value:
        return
    sub(ET.SubElement(parent, tag), "displayname", value)


def put_credits(parent, creators):
    if not creators:
        return
    block = ET.SubElement(parent, "credits")
    for index, c in enumerate(creators, 1):
        credit = ET.SubElement(block, "credit")
        sub(credit, "sequence", index)
        sub(credit, "role", c.role)
        person = ET.SubElement(credit, "person")
        sub(person, "displayname", c.name)
        put(person, "sortname", c.sort_name)


def put_characters(parent, characters):
    if not characters:
        return
    block = ET.SubElement(parent, "characters")
    for index, c in enumerate(characters, 1):
        item = ET.SubElement(block, "character")
        sub(item, "sequence", index)
        sub(item, "n", c.name)
        put(item, "sortname", c.sort_name)
        put(item, "realname", c.real_name)


def put_release(parent, issue):
    if not issue.pub_year:
        return
    el = ET.SubElement(parent, "releasedate")
    sub(ET.SubElement(el, "year"), "displayname", issue.pub_year)
    if issue.pub_month:
        sub(el, "month", issue.pub_month)
        if issue.pub_day:
            sub(el, "day", issue.pub_day)
            sub(el, "date", f"{issue.pub_day:02d}/{issue.pub_month:02d}/{issue.pub_year}")


def add_story(parent, story, creators, characters):
    el = ET.SubElement(parent, "section")
    put(el, "title", story.title)
    put(el, "plot", story.plot)
    put(el, "notes", story.notes)
    if story.rating:
        sub(el, "myrating", story.rating)
    sub(el, "startpage", story.start_page or 0)
    put(el, "pagecount", story.pages)
    put_named(el, "color", story.color)
    put_credits(el, creators)
    put_characters(el, characters)


def add_comic(parent, item):
    issue, copy, series = item["issue"], item["copy"], item["series"]
    comic = ET.SubElement(parent, "comic")

    main = ET.SubElement(comic, "mainsection")
    put(main, "title", issue.title)
    put(main, "subtitle", issue.subtitle)
    put(main, "plot", issue.plot)
    put(main, "notes", copy.notes)
    if copy.rating:
        sub(main, "myrating", copy.rating)
    put(main, "pagecount", issue.pages)
    put_named(main, "series", series.title)
    put(main, "issuenr", issue.number)
    put(main, "issueext", issue.variant)
    put_named(main, "color", issue.color)
    put_credits(main, item["creators"])
    put_characters(main, item["characters"])

    sub(comic, "collectionstatus", STATUS_LABELS.get(copy.status, "Nella collezione"))
    put(comic, "isbn", issue.barcode)
    put_named(comic, "location", copy.storage_box)
    put_named(comic, "owner", copy.owner)
    put_named(comic, "publisher", issue.publisher)
    put_named(comic, "language", issue.language)
    shape = " ".join(x for x in (issue.format, issue.dimensions) if x)
    put_named(comic, "format", shape)
    if issue.tpb:
        el = sub(comic, "tradepaperback", "Si")
        el.set("boolvalue", "1")
    put_release(comic, issue)

    if issue.genres:
        genres = ET.SubElement(comic, "genres")
        for name in (g.strip() for g in issue.genres.split(",")):
            if name:
                sub(ET.SubElement(genres, "genre"), "displayname", name)

    sub(comic, "quantity", 1)
    sub(comic, "readit", "Si" if copy.is_read else "No")
    sub(comic, "readtimes", copy.times_read or 0)
    if copy.read_date:
        sub(ET.SubElement(comic, "readingdate"), "date", slash_date(copy.read_date))

    if copy.purchase_price is not None:
        sub(comic, "purchaseprice", money_display(copy.purchase_price, copy.purchase_currency))
        sub(comic, "purchasepricefloat", money_float(copy.purchase_price))
    if issue.cover_price is not None:
        sub(comic, "coverprice", money_display(issue.cover_price, issue.cover_currency))
        sub(comic, "coverpricefloat", money_float(issue.cover_price))
    if copy.purchase_date:
        sub(ET.SubElement(comic, "purchasedate"), "date", slash_date(copy.purchase_date))

    # Campi propri di Fumettario
    put(comic, "condition", copy.condition)
    if copy.estimated_value is not None:
        sub(comic, "estimatedvalue", money_float(copy.estimated_value))
        sub(comic, "estimatedcurrency", copy.estimated_currency or "EUR")

    if item["stories"]:
        sections = ET.SubElement(comic, "sections")
        for story, creators, characters in item["stories"]:
            add_story(sections, story, creators, characters)

    put(comic, "coverfront", item.get("cover_path"))


def build_xml(items, db_name: str) -> bytes:
    root = ET.Element(
        "comicinfo",
        {
            "creationdate": datetime.now().strftime("%d/%m/%Y %H:%M:%S"),
            "generator": "Fumettario",
            "database": CONTROL.sub("", db_name),
        },
    )
    comics = ET.SubElement(root, "comiclist")
    for item in items:
        add_comic(comics, item)
    ET.indent(root)
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)


# ---------- TXT ----------

def txt_cell(value) -> str:
    if value is None:
        return ""
    return re.sub(r"\s+", " ", CONTROL.sub("", str(value))).strip()


def build_txt(items, db_name: str) -> bytes:
    stamp = datetime.now().strftime("%d/%m/%Y %H:%M")
    lines = [
        f"# Fumettario - database «{txt_cell(db_name)}» - esportato il {stamp}",
        "\t".join(TXT_COLUMNS),
    ]
    for item in items:
        issue, copy, series = item["issue"], item["copy"], item["series"]
        row = [
            series.title,
            issue.number,
            issue.variant,
            issue.title,
            issue.subtitle,
            issue.publisher,
            issue.pub_year,
            issue.barcode,
            " ".join(x for x in (issue.format, issue.dimensions) if x),
            issue.pages,
            issue.genres,
            issue.language,
            issue.color,
            money_display(issue.cover_price, issue.cover_currency),
            money_display(copy.purchase_price, copy.purchase_currency),
            copy.condition,
            money_display(copy.estimated_value, copy.estimated_currency),
            STATUS_LABELS.get(copy.status, "Nella collezione"),
            1,
            copy.owner,
            copy.storage_box,
            copy.notes,
            issue.plot,
        ]
        lines.append("\t".join(txt_cell(v) for v in row))
    return ("\ufeff" + "\n".join(lines) + "\n").encode("utf-8")