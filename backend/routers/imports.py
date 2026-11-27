from fastapi import APIRouter, Depends, HTTPException, Request
from sqlmodel import Session

from auth import get_current_user
from db import get_session
from import_parsers import parse_clz_xml, parse_txt
from importer import import_comics

router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])

MAX_IMPORT_FILE = 100 * 1024 * 1024


def decode_text(raw: bytes) -> str:
    for encoding in ("utf-8-sig", "cp1252"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw.decode("latin-1", errors="replace")


@router.post("/import")
async def import_file(
    request: Request,
    kind: str,
    dry: bool = False,
    on_duplicate: str = "skip",
    no_series: str = "title",
    lire_before_2002: bool = True,
    covers: bool = True,
    not_owned: str = "skip",
    session: Session = Depends(get_session),
):
    if kind not in ("xml", "txt"):
        raise HTTPException(status_code=400, detail="Tipo di file non supportato")
    if (
        on_duplicate not in ("skip", "copy")
        or no_series not in ("title", "shared")
        or not_owned not in ("skip", "wishlist")
    ):
        raise HTTPException(status_code=400, detail="Opzione non valida")

    raw = await request.body()
    if not raw:
        raise HTTPException(status_code=400, detail="Il file è vuoto")
    if len(raw) > MAX_IMPORT_FILE:
        raise HTTPException(status_code=413, detail="File troppo grande (massimo 100 MB)")

    try:
        if kind == "xml":
            comics, info = parse_clz_xml(raw)
        else:
            comics, info = parse_txt(decode_text(raw))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    options = {
        "on_duplicate": on_duplicate,
        "no_series": no_series,
        "lire_before_2002": lire_before_2002,
        "covers": covers,
        "not_owned": not_owned,
    }
    if info.get("generator") == "Fumettario":
        options["lire_before_2002"] = False  # le valute sono già esplicite nel file
    try:
        report = import_comics(session, comics, options, dry)
    except Exception as exc:
        session.rollback()
        raise HTTPException(status_code=500, detail=f"Importazione interrotta: {exc}") from exc

    report["unknown_tags"] = info["unknown_tags"]
    report["generator"] = info.get("generator")
    report["warnings"] = (info["warnings"] + report["warnings"])[:50]
    return report