from contextlib import asynccontextmanager
from db import init_db
from fastapi import FastAPI
from routers import accounts, series, issues, copies, images, lists, credits, stories, duplicate, databases, imports, exports, list_manager, filters, folders, loans, statistics, app_settings, profile, language, translate, print_api,users,gcd
import sys
from pathlib import Path
from routers import sync as cloud_sync
from security_headers import SecurityHeaders
from fastapi.staticfiles import StaticFiles

@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    yield


# nel programma installato la documentazione automatica dell'API non serve
docs = {"docs_url": None, "redoc_url": None, "openapi_url": None} if getattr(sys, "frozen", False) else {}
app = FastAPI(lifespan=lifespan, title="Fumettario", version="0.3.0", **docs)
app.add_middleware(SecurityHeaders)


@app.get("/api/health")
def health():
    return {"status": "ok"}


app.include_router(accounts.router)
app.include_router(users.router)
app.include_router(gcd.router)
app.include_router(series.router)
app.include_router(issues.router)
app.include_router(copies.router)
app.include_router(images.router)
app.include_router(lists.router)
app.include_router(credits.router)
app.include_router(stories.router)
app.include_router(duplicate.router)
app.include_router(databases.router)
app.include_router(imports.router)
app.include_router(exports.router)
app.include_router(list_manager.router)
app.include_router(filters.router)
app.include_router(folders.router)
app.include_router(loans.router)
app.include_router(statistics.router)
app.include_router(app_settings.router)
app.include_router(profile.router)
app.include_router(language.router)
app.include_router(translate.router)
app.include_router(print_api.router)
app.include_router(cloud_sync.router)

def frontend_dist() -> Path:
    # nel programma impacchettato i file stanno accanto all'eseguibile
    if getattr(sys, "frozen", False):
        return Path(sys._MEIPASS) / "frontend" / "dist"
    return Path(__file__).resolve().parent.parent / "frontend" / "dist"


# deve restare DOPO le rotte /api, altrimenti le copre
_dist = frontend_dist()
if _dist.is_dir():
    app.mount("/", StaticFiles(directory=_dist, html=True), name="site")