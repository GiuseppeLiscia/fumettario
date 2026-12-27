import re
from pathlib import Path
from typing import Optional
from uuid import uuid4

from covers import detect_ext, version_of
from db import library_dir

URL_PREFIX = "/api/story-images/"


def story_dir() -> Path:
    return library_dir() / "story_images"


def story_image_path(name: str) -> Optional[Path]:
    if not re.fullmatch(r"\d+(-[0-9a-f]+)?\.(jpg|png|webp)", name):
        return None
    return story_dir() / name


def remove_story_image(url: Optional[str]) -> None:
    if not url or not url.startswith(URL_PREFIX):
        return
    path = story_image_path(url[len(URL_PREFIX):].split("?", 1)[0])
    if path and path.is_file():
        path.unlink()


def save_story_image(story_id: int, data: bytes, old_url: Optional[str]) -> Optional[str]:
    ext = detect_ext(data)
    if not ext:
        return None
    story_dir().mkdir(parents=True, exist_ok=True)
    remove_story_image(old_url)
    name = f"{story_id}{ext}"
    (story_dir() / name).write_bytes(data)
    return f"{URL_PREFIX}{name}?v={version_of(data)}"


def story_image_file(url: Optional[str]) -> Optional[Path]:
    if not url or not url.startswith(URL_PREFIX):
        return None
    path = story_image_path(url[len(URL_PREFIX):].split("?", 1)[0])
    return path if path and path.is_file() else None

def save_extra_image(story_id: int, data: bytes) -> Optional[str]:
    ext = detect_ext(data)
    if not ext:
        return None
    story_dir().mkdir(parents=True, exist_ok=True)
    name = f"{story_id}-{uuid4().hex[:12]}{ext}"
    (story_dir() / name).write_bytes(data)
    return f"{URL_PREFIX}{name}"
