import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from backend.app.config import settings
from backend.app.utils import ApiError

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    import asyncio
    from contextlib import suppress

    from backend.app.db import connect, close
    from backend.app.tasks.scheduler import start_scheduler
    from backend.app.uno import rooms as uno_rooms

    await connect()
    # Purge any character-image cache entries produced before strict
    # per-post validation existed (guards against wrong-art caching).
    from backend.app.services import char_images as _ci

    try:
        import shutil as _shutil

        if os.path.isdir(_ci.CACHE_DIR):
            _shutil.rmtree(_ci.CACHE_DIR, ignore_errors=True)
            logger.info("character image cache purged (post-validation reset)")
    except Exception:
        pass
    # Warm sticker pack cache in the BACKGROUND so the first picker open is
    # instant and app startup is never blocked by the ~40s Telegram fetch.
    from backend.app.services import stickers as _stk

    sticker_task = _stk.start_background_refresh()

    task = start_scheduler()
    uno_sweeper = uno_rooms.start_sweeper()
    logger.info("%s started", settings.APP_NAME)
    yield
    task.cancel()
    sticker_task.cancel()
    uno_sweeper.cancel()
    with suppress(asyncio.CancelledError):
        await task
        await sticker_task
        await uno_sweeper
    await close()
    logger.info("shutdown complete")


app = FastAPI(title=settings.APP_NAME, lifespan=lifespan, docs_url=None, redoc_url=None)

from backend.app.routers import (  # noqa: E402
    auctions,
    avatars,
    chat,
    characters,
    harem,
    leaderboard,
    me,
    notifications,
    spin,
    trades,
)
from backend.app.uno.router import router as uno_router  # noqa: E402
from backend.app.brickstacker.router import router as brickstacker_router  # noqa: E402

PREFIX = settings.API_PREFIX
for router in (
    me.router,
    avatars.router,
    characters.router,
    harem.router,
    spin.router,
    auctions.router,
    trades.router,
    chat.router,
    notifications.router,
    leaderboard.router,
    uno_router,
    brickstacker_router,
):
    app.include_router(router, prefix=PREFIX)


@app.middleware("http")
async def no_cache_app_shell(request: Request, call_next):
    """HTML/JS/CSS must always revalidate - otherwise webviews may keep an
    old bundle (heuristic caching) and miss deployed fixes."""
    resp = await call_next(request)
    path = request.url.path
    if not path.startswith("/api"):
        ct = resp.headers.get("content-type", "")
        if any(x in ct for x in ("text/html", "javascript", "text/css")):
            # no-store: some webviews heuristically cache subresources and skip
            # revalidation even for no-cache, keeping stale bundles for days.
            resp.headers["Cache-Control"] = "no-store"
    return resp


@app.exception_handler(ApiError)
async def api_error_handler(request: Request, exc: ApiError):
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.detail, "code": exc.code},
    )


@app.get(f"{PREFIX}/healthz")
async def healthz():
    from backend.app.db import db as _db

    return {"ok": True, "db": _db.name if _db is not None else None}


FRONTEND_DIR = Path(__file__).resolve().parents[2] / "frontend"
if FRONTEND_DIR.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")
