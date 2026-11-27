from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import SQLModel

import print_templates as store
from auth import get_current_user
from db import user_dir

router = APIRouter(prefix="/api/print", dependencies=[Depends(get_current_user)])


class TemplateIn(SQLModel):
    name: str
    settings: dict


def _fail(exc: store.TemplateError):
    raise HTTPException(status_code=exc.status, detail=str(exc)) from exc


@router.get("/templates")
def list_templates():
    return store.load_templates(user_dir())


@router.post("/templates")
def save_template(data: TemplateIn):
    try:
        return store.save_template(user_dir(), data.name, data.settings)
    except store.TemplateError as exc:
        _fail(exc)


@router.delete("/templates/{template_id}")
def delete_template(template_id: str):
    try:
        return store.delete_template(user_dir(), template_id)
    except store.TemplateError as exc:
        _fail(exc)