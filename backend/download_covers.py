import re

from sqlmodel import Session, select

from covers import LOCAL_PREFIX, covers_dir, download_cover, organize_cover, url_to_path
from db import bootstrap, ensure_user, get_engine, set_current_user
from models import Issue, Series

OLD_NAME = re.compile(r"[0-9a-f]{32}\.(jpg|png|webp)")

bootstrap()
set_current_user(1)
ensure_user(1)
with Session(get_engine()) as session:
    titles = {s.id: s.title for s in session.exec(select(Series)).all()}
    issues = session.exec(select(Issue).where(Issue.cover_url.is_not(None))).all()

    downloaded = moved = failed = 0
    for issue in issues:
        title = titles.get(issue.series_id, "")
        if issue.cover_url.startswith(LOCAL_PREFIX):
            new = organize_cover(issue.cover_url, title, issue.number, issue.id)
            if new != issue.cover_url:
                issue.cover_url = new
                moved += 1
        else:
            new = download_cover(issue.cover_url, title, issue.number, issue.id)
            if new:
                issue.cover_url = new
                downloaded += 1
            else:
                failed += 1
                print(f"  non scaricata: albo {issue.id} ({issue.cover_url})")
        session.add(issue)
    session.commit()

    used = {
        url_to_path(i.cover_url)
        for i in session.exec(select(Issue)).all()
        if i.cover_url
    }
    removed = 0
    if covers_dir().exists():
        for f in covers_dir().iterdir():
            if f.is_file() and OLD_NAME.fullmatch(f.name) and f.resolve() not in used:
                f.unlink()
                removed += 1

    print(
        f"Fatto: {downloaded} scaricate, {moved} spostate, "
        f"{failed} non riuscite, {removed} vecchi file eliminati"
    )