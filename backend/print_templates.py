"""Modelli di stampa salvati dall'utente (data/print_templates.json)."""
import json
import secrets
from datetime import datetime, timezone
from pathlib import Path

MAX_TEMPLATES = 100
MAX_NAME = 60
MAX_BYTES = 20000
MAX_DEPTH = 6
MAX_ITEMS = 100
MAX_TEXT = 300
KINDS = ("list", "thumbs")


class TemplateError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def _check_json(value, depth=0):
    """Solo dati semplici: numeri, testi brevi, liste e oggetti poco profondi."""
    if depth > MAX_DEPTH:
        raise TemplateError("Impostazioni di stampa non valide")
    if value is None or isinstance(value, (bool, int, float)):
        return
    if isinstance(value, str):
        if len(value) > MAX_TEXT:
            raise TemplateError("Impostazioni di stampa non valide")
        return
    if isinstance(value, list):
        if len(value) > MAX_ITEMS:
            raise TemplateError("Impostazioni di stampa non valide")
        for item in value:
            _check_json(item, depth + 1)
        return
    if isinstance(value, dict):
        if len(value) > MAX_ITEMS:
            raise TemplateError("Impostazioni di stampa non valide")
        for key, item in value.items():
            if not isinstance(key, str) or not 0 < len(key) <= 40:
                raise TemplateError("Impostazioni di stampa non valide")
            _check_json(item, depth + 1)
        return
    raise TemplateError("Impostazioni di stampa non valide")


def validate_settings(settings) -> dict:
    if not isinstance(settings, dict) or settings.get("kind") not in KINDS:
        raise TemplateError("Impostazioni di stampa non valide")
    _check_json(settings)
    clean = {k: v for k, v in settings.items() if k != "scope"}  # cosa stampare non fa parte del modello
    if len(json.dumps(clean, ensure_ascii=False).encode("utf-8")) > MAX_BYTES:
        raise TemplateError("Impostazioni di stampa troppo grandi")
    return clean


def clean_name(raw) -> str:
    name = " ".join(str(raw or "").split())
    if not name:
        raise TemplateError("Indica un nome per il modello")
    if len(name) > MAX_NAME:
        raise TemplateError(f"Il nome è troppo lungo (massimo {MAX_NAME} caratteri)")
    return name


def _path(data_dir) -> Path:
    return Path(data_dir) / "print_templates.json"


def load_templates(data_dir) -> list:
    try:
        raw = json.loads(_path(data_dir).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    items = raw.get("templates") if isinstance(raw, dict) else None
    result = []
    for item in items if isinstance(items, list) else []:
        if isinstance(item, dict) and isinstance(item.get("id"), str) and isinstance(item.get("name"), str) and isinstance(item.get("settings"), dict):
            result.append({"id": item["id"], "name": item["name"], "saved_at": str(item.get("saved_at") or ""), "settings": item["settings"]})
    return result


def _write(data_dir, templates: list) -> None:
    folder = Path(data_dir)
    folder.mkdir(parents=True, exist_ok=True)
    tmp = folder / "print_templates.json.tmp"
    tmp.write_text(json.dumps({"templates": templates}, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(_path(data_dir))


def save_template(data_dir, name, settings, now=None) -> list:
    """Salva un modello; con lo stesso nome (senza distinguere le maiuscole) sostituisce quello esistente."""
    name = clean_name(name)
    settings = validate_settings(settings)
    stamp = (now or datetime.now(timezone.utc)).strftime("%Y-%m-%dT%H:%M:%SZ")
    templates = load_templates(data_dir)
    for item in templates:
        if item["name"].casefold() == name.casefold():
            item.update(name=name, settings=settings, saved_at=stamp)
            break
    else:
        if len(templates) >= MAX_TEMPLATES:
            raise TemplateError(f"Puoi salvare al massimo {MAX_TEMPLATES} modelli: elimina quelli che non usi")
        templates.append({"id": secrets.token_hex(6), "name": name, "saved_at": stamp, "settings": settings})
    templates.sort(key=lambda t: t["name"].casefold())
    _write(data_dir, templates)
    return templates


def delete_template(data_dir, template_id) -> list:
    templates = load_templates(data_dir)
    kept = [t for t in templates if t["id"] != str(template_id)]
    if len(kept) == len(templates):
        raise TemplateError("Modello non trovato", 404)
    _write(data_dir, kept)
    return kept