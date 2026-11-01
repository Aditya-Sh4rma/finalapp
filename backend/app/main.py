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
    from backend.app.music import rooms as music_rooms

    await connect()
    from backend.app.services import media as _media

    if not _media.is_configured():
        logger.warning(
            "B2 profile media is not configured: avatar/banner uploads are disabled"
        )
    from backend.app.services import char_images as _ci

    try:
        import shutil as _shutil

        if os.path.isdir(_ci.CACHE_DIR):
            _shutil.rmtree(_ci.CACHE_DIR, ignore_errors=True)
            logger.info("character image cache purged (post-validation reset)")
    except Exception:
        pass
    from backend.app.services import stickers as _stk

    sticker_task = _stk.start_background_refresh()

    task = start_scheduler()
    music_sweeper = music_rooms.start_sweeper()
    logger.info("%s started", settings.APP_NAME)
    yield
    task.cancel()
    sticker_task.cancel()
    music_sweeper.cancel()
    with suppress(asyncio.CancelledError):
        await task
        await sticker_task
        await music_sweeper
    await close()
    logger.info("shutdown complete")


app = FastAPI(title=settings.APP_NAME, lifespan=lifespan, docs_url=None, redoc_url=None)

from backend.app.routers import (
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
from backend.app.routers import social  # noqa: E402
from backend.app.brickstacker.router import router as brickstacker_router  # noqa: E402
from backend.app.mines.router import router as mines_router  # noqa: E402
from backend.app.routers.streak import router as streak_router  # noqa: E402
from backend.app.music.router import router as music_router  # noqa: E402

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
    social.router,
    brickstacker_router,
    mines_router,
    streak_router,
    music_router,
):
    app.include_router(router, prefix=PREFIX)


@app.middleware("http")
async def no_cache_app_shell(request: Request, call_next):
    resp = await call_next(request)
    path = request.url.path
    if not path.startswith("/api"):
        ct = resp.headers.get("content-type", "")
        if any(x in ct for x in ("text/html", "javascript", "text/css")):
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
