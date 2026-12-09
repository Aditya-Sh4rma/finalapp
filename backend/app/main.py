import logging
import mimetypes
import os
import re
import time
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from backend.app.config import settings
from backend.app.utils import ApiError

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)
# Telegram API calls embed the bot token in their URL; never log them.
logging.getLogger("httpx").setLevel(logging.WARNING)


class _AccessLogRedactor(logging.Filter):
    """Strip credential-bearing query strings from Uvicorn access logs.

    WebSocket and pagehide beacons used to carry initData in the URL. Even
    after the transport fix, old clients/proxies may still send it, so never
    persist those values to disk.
    """

    _MARKERS = ("/music/ws?", "/leave-beacon?")
    _KEYS = ("token=", "dev_key=", "hash=", "signature=")

    @classmethod
    def _redact(cls, value: str) -> str:
        if not isinstance(value, str) or "?" not in value:
            return value
        if not any(marker in value for marker in cls._MARKERS):
            query = value.split("?", 1)[1]
            if not any(key in query for key in cls._KEYS):
                return value
        return value.split("?", 1)[0] + "?<redacted>"

    def filter(self, record):
        args = record.args
        if isinstance(args, tuple):
            record.args = tuple(
                self._redact(a) if isinstance(a, str) else a for a in args)
        elif isinstance(args, dict):
            record.args = {
                k: self._redact(v) if isinstance(v, str) else v
                for k, v in args.items()
            }
        return True


# Uvicorn logs ordinary HTTP requests via ``uvicorn.access`` but WebSocket
# handshakes via ``uvicorn.error``; both must be scrubbed.
for _uvicorn_logger in ("uvicorn.access", "uvicorn.error"):
    logging.getLogger(_uvicorn_logger).addFilter(_AccessLogRedactor())

# ---------------------------------------------------------------------------
# In-process IP rate limiting (no external dependency).
# ---------------------------------------------------------------------------
_RATE_WINDOW_SECONDS = 60.0
_RATE_GENERAL_LIMIT = 120
_RATE_SEARCH_LIMIT = 20
_RATE_BUCKETS: dict[str, deque] = defaultdict(deque)
_RATE_BUCKET_SWEEP_AT = 4096

_RATE_EXEMPT_RE = re.compile(
    r"^/api/v1/(?:"
    r"healthz"
    r"|telegram/webhook"
    r"|users/[^/]+/avatar"
    r"|characters/[^/]+/image"
    r"|chat/stickers/file/.*"
    r"|music/stream/.*"
    r"|(?:mafia|music)/ws"
    r")$"
)


def _rate_limit_for(path: str) -> int | None:
    if not path.startswith("/api"):
        return None
    if _RATE_EXEMPT_RE.match(path):
        return None
    if path == f"{settings.API_PREFIX}/users/search":
        return _RATE_SEARCH_LIMIT
    return _RATE_GENERAL_LIMIT


def _client_ip(request: Request) -> str:
    peer = request.client.host if request.client else "unknown"
    if peer in ("127.0.0.1", "::1") or peer.startswith("127."):
        forwarded = request.headers.get("x-forwarded-for", "")
        if forwarded:
            return forwarded.split(",", 1)[0].strip()
    return peer


def _prune_bucket(bucket: deque, now: float) -> None:
    cutoff = now - _RATE_WINDOW_SECONDS
    while bucket and bucket[0] <= cutoff:
        bucket.popleft()


def _retry_after(bucket: deque, now: float) -> int:
    if not bucket:
        return 1
    return max(1, int(bucket[0] + _RATE_WINDOW_SECONDS - now) + 1)


def _rate_limited(retry_after: int) -> JSONResponse:
    return JSONResponse(
        status_code=429,
        content={"detail": "Too many requests", "code": "RATE_LIMITED"},
        headers={"Retry-After": str(retry_after)},
    )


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
    from backend.app.music import player as music_player
    music_watchdog = music_player.start_advance_watchdog()
    logger.info("%s started", settings.APP_NAME)
    yield
    task.cancel()
    sticker_task.cancel()
    music_sweeper.cancel()
    music_watchdog.cancel()
    with suppress(asyncio.CancelledError):
        await task
        await sticker_task
        await music_sweeper
        await music_watchdog
    from backend.app.music import downloader as music_downloader
    await music_downloader.close_http()
    await close()
    logger.info("shutdown complete")


# Avatar/banner uploads accept up to 8 MB (media.MAX_UPLOAD_BYTES); leave
# room for multipart framing while still capping unauthenticated bodies.
MAX_API_BODY_BYTES = 9 * 1024 * 1024

# Python's mimetypes table is OS-dependent; slim server images often do not
# know WebP. Register it so /assets/home/home-bg.webp is served as image/webp.
mimetypes.add_type("image/webp", ".webp")

app = FastAPI(
    title=settings.APP_NAME,
    lifespan=lifespan,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)

# The Mini App is same-origin; only its own public origin may use CORS.
app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.APP_BASE_URL] if settings.APP_BASE_URL else [],
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
    max_age=600,
)

# Text assets are ~60-75% smaller on the wire. Audio/images/fonts and range
# responses are excluded by Starlette's defaults.
app.add_middleware(GZipMiddleware, minimum_size=1024)


@app.middleware("http")
async def limit_api_body(request: Request, call_next):
    if not request.url.path.startswith("/api"):
        return await call_next(request)

    declared = request.headers.get("content-length")
    if declared is not None:
        try:
            size = int(declared)
        except ValueError:
            return JSONResponse(
                status_code=400,
                content={"detail": "Invalid Content-Length",
                         "code": "BAD_REQUEST"},
            )
        if size > MAX_API_BODY_BYTES:
            return JSONResponse(
                status_code=413,
                content={"detail": "Request body too large",
                         "code": "BODY_TOO_LARGE"},
            )
        return await call_next(request)

    if request.method in ("POST", "PUT", "PATCH"):
        body = b""
        async for chunk in request.stream():
            body += chunk
            if len(body) > MAX_API_BODY_BYTES:
                return JSONResponse(
                    status_code=413,
                    content={"detail": "Request body too large",
                             "code": "BODY_TOO_LARGE"},
                )
        # Starlette's Request.body() reads this cache, so downstream route
        # handlers still see the exact bytes.
        request._body = body
    return await call_next(request)


@app.middleware("http")
async def rate_limit_requests(request: Request, call_next):
    path = request.url.path
    limit = _rate_limit_for(path)
    if limit is None:
        return await call_next(request)

    now = time.monotonic()
    is_search = path == f"{settings.API_PREFIX}/users/search"
    ip = _client_ip(request)
    general = _RATE_BUCKETS[f"general:{ip}"]
    _prune_bucket(general, now)
    search = _RATE_BUCKETS[f"search:{ip}"] if is_search else None
    if search is not None:
        _prune_bucket(search, now)

    if len(general) >= _RATE_GENERAL_LIMIT:
        general.extend([now, now])
        if search is not None:
            search.extend([now, now])
        return _rate_limited(_retry_after(general, now))
    if search is not None and len(search) >= _RATE_SEARCH_LIMIT:
        general.extend([now, now])
        search.extend([now, now])
        return _rate_limited(_retry_after(search, now))

    general.append(now)
    if search is not None:
        search.append(now)

    response = await call_next(request)
    if response.status_code in (401, 429):
        general.append(now)
        if search is not None:
            search.append(now)

    if len(_RATE_BUCKETS) > _RATE_BUCKET_SWEEP_AT:
        for key in [k for k, bucket in _RATE_BUCKETS.items() if not bucket]:
            _RATE_BUCKETS.pop(key, None)

    return response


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
from backend.app.routers import admin as admin_router  # noqa: E402
from backend.app.routers import admin_tasks as admin_tasks_router  # noqa: E402
from backend.app.routers import tasks as tasks_router  # noqa: E402
from backend.app.routers import premium as premium_router  # noqa: E402
from backend.app.routers import stars as stars_router  # noqa: E402
from backend.app.routers import telegram as telegram_router  # noqa: E402
from backend.app.routers.announcements import router as announcements_router  # noqa: E402
from backend.app.brickstacker.router import router as brickstacker_router  # noqa: E402
from backend.app.mines.router import router as mines_router  # noqa: E402
from backend.app.pacman.router import router as pacman_router  # noqa: E402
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
    announcements_router,
    notifications.router,
    leaderboard.router,
    social.router,
    brickstacker_router,
    mines_router,
    pacman_router,
    streak_router,
    music_router,
    tasks_router.router,
    admin_router.router,
    admin_tasks_router.router,
    premium_router.router,
    stars_router.router,
    telegram_router.router,
):
    app.include_router(router, prefix=PREFIX)


@app.middleware("http")
async def asset_cache_headers(request: Request, call_next):
    """Long-cache versioned assets, keep the HTML shell fresh.

    JS/CSS references already carry a version query (`?v=...`), so repeat
    launches can reuse the whole module graph instead of downloading it again.
    Anything unversioned stays revalidatable / uncached.
    """
    resp = await call_next(request)
    path = request.url.path
    if request.method != "GET" or path.startswith("/api"):
        return resp

    ct = resp.headers.get("content-type", "")
    is_text_asset = "javascript" in ct or "text/css" in ct
    if request.query_params.get("v") and (is_text_asset or path.startswith("/fonts/")):
        resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    elif path.startswith("/fonts/"):
        resp.headers["Cache-Control"] = "public, max-age=2592000"
    elif is_text_asset:
        resp.headers["Cache-Control"] = "no-cache"
    elif "text/html" in ct:
        resp.headers["Cache-Control"] = "no-store"
    return resp


@app.middleware("http")
async def security_headers(request: Request, call_next):
    resp = await call_next(request)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "no-referrer")
    # Telegram Web embeds Mini Apps in an iframe on web.telegram.org; a plain
    # X-Frame-Options: DENY would break that client. frame-ancestors limits
    # framing without disabling the Telegram webview.
    resp.headers.setdefault(
        "Content-Security-Policy",
        "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org",
    )
    return resp


@app.exception_handler(ApiError)
async def api_error_handler(request: Request, exc: ApiError):
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.detail, "code": exc.code},
    )


@app.get(f"{PREFIX}/healthz")
async def healthz():
    return {"ok": True}


FRONTEND_DIR = Path(__file__).resolve().parents[2] / "frontend"
if FRONTEND_DIR.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")
