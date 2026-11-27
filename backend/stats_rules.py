"""Statistiche della collezione: dati per i grafici (si contano gli albi posseduti, salvo dove indicato)."""
import math

TOP = 15
MAX_YEAR_SPAN = 100  # oltre questo intervallo si mostrano solo gli anni che hanno albi
CURRENCY_ORDER = {"EUR": 0, "USD": 1, "ITL": 2}


def _clean(name) -> str:
    return " ".join(str(name or "").split())


def _ranking(counter: dict, display: dict, top: int) -> dict:
    items = sorted(
        ({"name": display[key], "count": n} for key, n in counter.items()),
        key=lambda i: (-i["count"], i["name"].casefold()),
    )
    return {"items": items[:top], "total_items": len(items)}


def _bar_statistics(rows, credits_by_issue, characters_by_issue, top: int) -> dict:
    """I cinque grafici a barre calcolati sugli albi indicati."""

    def tally(names_of):
        counter: dict = {}
        display: dict = {}
        for row in rows:
            seen = set()
            for raw in names_of(row):
                name = _clean(raw)
                key = name.casefold()
                if not name or key in seen:  # una persona o un personaggio conta una volta per albo
                    continue
                seen.add(key)
                counter[key] = counter.get(key, 0) + 1
                display.setdefault(key, name)
        return counter, display

    series = _ranking(*tally(lambda r: [r["series"]]), top)
    publishers = _ranking(*tally(lambda r: [r["publisher"]]), top)
    publishers["missing"] = sum(1 for r in rows if not _clean(r["publisher"]))
    credits = _ranking(*tally(lambda r: credits_by_issue.get(r["issue_id"], ())), top)
    characters = _ranking(*tally(lambda r: characters_by_issue.get(r["issue_id"], ())), top)

    # anni: tutti, in ordine; senza buchi se l'intervallo è ragionevole
    per_year: dict = {}
    for row in rows:
        year = row["year"]
        if isinstance(year, int) and year > 0:
            per_year[year] = per_year.get(year, 0) + 1
    if per_year and max(per_year) - min(per_year) <= MAX_YEAR_SPAN:
        span = range(min(per_year), max(per_year) + 1)
    else:
        span = sorted(per_year)
    years = {
        "items": [{"name": str(y), "count": per_year.get(y, 0)} for y in span],
        "total_items": len(per_year),
        "missing": sum(1 for r in rows if not (isinstance(r["year"], int) and r["year"] > 0)),
    }
    return {
        "series": series,
        "publishers": publishers,
        "years": years,
        "credits": credits,
        "characters": characters,
    }


def build_statistics(rows, credits_by_issue, characters_by_issue, top: int = TOP) -> dict:
    """rows: un dizionario per copia con status, series, publisher, year, purchase_price, purchase_currency, issue_id.

    I grafici a barre sono calcolati due volte: solo sugli albi posseduti e, in «with_wishlist»,
    anche con quelli della lista desideri (la finestra sceglie quale mostrare con la casella «Includi la lista desideri»).
    """
    owned = [r for r in rows if r["status"] == "owned"]
    result = _bar_statistics(owned, credits_by_issue, characters_by_issue, top)
    with_wishlist = _bar_statistics(
        [r for r in rows if r["status"] in ("owned", "wishlist")], credits_by_issue, characters_by_issue, top
    )

    status = {
        "owned": len(owned),
        "wishlist": sum(1 for r in rows if r["status"] == "wishlist"),
    }

    # spesa: somma dei prezzi d'acquisto degli albi posseduti, per valuta
    prices: dict = {}
    unpriced = 0
    for row in owned:
        price = row["purchase_price"]
        if price is None:
            unpriced += 1
            continue
        currency = _clean(row["purchase_currency"]).upper() or "EUR"
        prices.setdefault(currency, []).append(float(price))
    currencies = []
    for currency in sorted(prices, key=lambda c: (CURRENCY_ORDER.get(c, 99), c)):
        values = prices[currency]
        total = round(math.fsum(values), 2)
        currencies.append(
            {
                "currency": currency,
                "total": total,
                "albums": len(values),
                "average": round(total / len(values), 2),
            }
        )
    spending = {"currencies": currencies, "unpriced": unpriced, "owned": len(owned)}

    result.update({"status": status, "spending": spending, "with_wishlist": with_wishlist})
    return result