"""Immagini aggiuntive delle storie (la principale resta in stories.image_url)."""
from sqlalchemy import text


def ensure_gallery(engine) -> None:
    with engine.begin() as db:
        db.execute(text("CREATE TABLE IF NOT EXISTS story_extra_images "
                        "(id INTEGER PRIMARY KEY AUTOINCREMENT, story_id INTEGER NOT NULL, image_url TEXT NOT NULL)"))
        # eliminando la storia spariscono anche le righe, da qualunque parte arrivi l'eliminazione
        db.execute(text("CREATE TRIGGER IF NOT EXISTS story_extra_images_ad AFTER DELETE ON stories BEGIN "
                        "DELETE FROM story_extra_images WHERE story_id = OLD.id; END"))


def copy_gallery(session, old_id: int, new_id: int) -> None:
    """Duplica le immagini aggiuntive: file nuovi, così eliminarne una non tocca l'originale."""
    # importato qui: story_images dipende da db, che a sua volta importa questo modulo
    from story_images import save_extra_image, story_image_file

    rows = session.execute(text("SELECT image_url FROM story_extra_images WHERE story_id = :s ORDER BY id"), {"s": old_id}).all()
    for (url,) in rows:
        image = story_image_file(url)
        if image:
            session.execute(text("INSERT INTO story_extra_images (story_id, image_url) VALUES (:s, :u)"),
                            {"s": new_id, "u": save_extra_image(new_id, image.read_bytes())})
