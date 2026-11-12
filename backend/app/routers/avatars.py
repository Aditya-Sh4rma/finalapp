"""Real Telegram profile-photo avatars for Mini App users.

Flow (Bot API only, no token ever leaves the server):
  1. getUserProfilePhotos(user_id)      -> latest file_id
  2. getFile(file_id)                   -> file_path
  3. stream https://api.telegram.org/file/bot<token>/<file_path> to a local
     disk cache and serve it as an image.

Access control: <img> tags cannot send Authorization headers, so the URL is
gated by a daily HMAC token (`me.avatar_token`) derived from the bot token.
Negative results are cached briefly; positive ones for hours — so normal
chat polling never triggers Telegram API calls.
"""
import asyncio
import glob as _glob
import hashlib
import hmac
import os
import tempfile
import time
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse

from backend.app.config import settings

router = APIRouter(prefix="/users", tags=["avatars"])

AVATAR_TTL = 6 * 3600          # successful lookups cached 6 h
NEG_TTL = 60               # "no photo / unavailable" cached 5 min
CACHE_DIR = os.path.join(tempfile.gettempdir(), "waifu_avatars")

_mem: dict[int, tuple[float, str | None]] = {}
_bg_tasks: set[int] = set()


def _avatar_token(user_id: int, day: str) -> str:
    key = settings.BOT_TOKEN.encode()
    return hmac.new(key, f"avatar:{user_id}:{day}".encode(), hashlib.sha256) \
        .hexdigest()[:24]


def avatar_token_for(user_id: int) -> str:
    return _avatar_token(user_id, datetime.now(timezone.utc).strftime("%Y%m%d"))


def _verify(user_id: int, tok: str | None) -> bool:
    if not tok or not settings.BOT_TOKEN:
        return False
    today = datetime.now(timezone.utc).strftime("%Y%m%d")
    yesterday = time.strftime("%Y%m%d", time.gmtime(time.time() - 86400))
    return any(hmac.compare_digest(tok, _avatar_token(user_id, d))
               for d in (today, yesterday))


def _mem_get(uid: int):
    hit = _mem.get(uid)
    if not hit:
        return None
    expires, path = hit
    if time.time() > expires:
        _mem.pop(uid, None)
        return None
    if path is not None and not os.path.exists(path):
        _mem.pop(uid, None)
        return None
    return path


async def _fetch_from_telegram(user_id: int) -> str | None:
    """ONE fetch pass (~<=6 s). Heavy retrying happens in the background
    thread spawned by the endpoint, never inside the HTTP request."""
    import httpx

    token = settings.GAME_BOT_TOKEN or settings.BOT_TOKEN
    base = f"https://api.telegram.org/bot{token}"
    try:
        async with httpx.AsyncClient(timeout=8) as cli:
            r = await cli.get(f"{base}/getUserProfilePhotos",
                              params={"user_id": user_id, "limit": 1})
            photos = r.json().get("result") or {}
            items = photos.get("photos") or []
            if not items:
                return None                      # genuinely no photo
            biggest = max(items[0], key=lambda p: p.get("width", 0))
            gf = await cli.get(f"{base}/getFile",
                               params={"file_id": biggest["file_id"]})
            file_path = (gf.json().get("result") or {}).get("file_path")
            if not file_path:
                return None

            # Telegram's CDN has a warm-up window after getFile: try briefly.
            import asyncio as _aio

            dl = None
            file_base = f"https://api.telegram.org/file/bot{token}"
            for delay in (0, 1, 2):
                if delay:
                    await _aio.sleep(delay)
                try:
                    dl = await cli.get(f"{file_base}/{file_path}")
                except httpx.HTTPError:
                    dl = None
                if dl is not None and dl.status_code == 200 \
                        and len(dl.content) >= 100:
                    break

        if dl is None or dl.status_code != 200 or len(dl.content) < 100:
            return None

        os.makedirs(CACHE_DIR, exist_ok=True)
        unique = biggest.get("file_unique_id", str(int(time.time())))
        path = os.path.join(CACHE_DIR, f"{user_id}_{unique}.jpg")

        # Remove old photos for this user (photo was changed)
        for old_file in _glob.glob(os.path.join(CACHE_DIR, f"{user_id}_*.jpg")):
            if old_file != path and os.path.exists(old_file):
                try: os.remove(old_file)
                except OSError: pass

        with open(path, "wb") as fh:
            fh.write(dl.content)
        return path
    except httpx.HTTPError:
        return None


@router.get("/{user_id}/avatar")
async def user_avatar(user_id: int, t: str = ""):
    # NOTE: intentionally no Authorization dependency - <img> tags cannot send
    # headers. The daily per-user HMAC token below IS the authorization
    # (unforgeable without the bot token, scoped to one id), so enumeration is
    # not possible and no bot-token material is ever exposed.
    if not settings.BOT_TOKEN:
        raise HTTPException(status_code=404, detail="Not found")
    if not _verify(user_id, t):
        raise HTTPException(status_code=404, detail="Not found")

    # Stale-while-revalidate: a previously fetched photo is served instantly
    # even during Telegram CDN flap windows (refresh happens in background).
    import glob as _glob

    stale = sorted(_glob.glob(os.path.join(CACHE_DIR, f"{user_id}_*.jpg")),
                   key=os.path.getmtime)
    fresh_mem = _mem_get(user_id)
    if fresh_mem:
        return FileResponse(fresh_mem, media_type="image/jpeg",
                            headers={"Cache-Control": "private, max-age=1800"})
    if stale and not (user_id in _bg_tasks):
        stale_path = stale[-1]
        _mem[user_id] = (time.time() + 60, stale_path)   # re-check in 60 s
        import asyncio as _aio
        import threading as _threading

        def _refresh():
            async def inner():
                try:
                    p = await _fetch_from_telegram(user_id)
                except Exception:
                    p = None
                if p:
                    _mem[user_id] = (time.time() + AVATAR_TTL, p)

            _threading.Thread(
                target=lambda: asyncio.run(inner()), daemon=True
            ).start()

        _threading.Thread(target=_refresh, daemon=True).start()
        return FileResponse(stale_path, media_type="image/jpeg",
                            headers={"Cache-Control": "private, max-age=600"})

    cached = _mem_get(user_id)
    if cached:
        return FileResponse(cached, media_type="image/jpeg",
                            headers={"Cache-Control": "private, max-age=3600"})

    # Serve stale-while-revalidate: existing cached photo served instantly
    import glob as _glob

    cached_files = sorted(
        _glob.glob(os.path.join(CACHE_DIR, f"{user_id}_*.jpg")),
        key=os.path.getmtime, reverse=True
    )
    if cached_files:
        stale_path = cached_files[0]
        # Background refresh (non-blocking): fetches latest photo from Telegram
        if user_id not in _bg_tasks:
            _bg_tasks.add(user_id)
            import asyncio as _aio
            import threading as _th

            def _refresh():
                async def inner():
                    p = await _fetch_from_telegram(user_id)
                    if p:
                        _mem[user_id] = (time.time() + AVATAR_TTL, p)
                    else:
                        _bg_tasks.discard(user_id)
                _th.Thread(
                    target=lambda: asyncio.run(inner()),
                    daemon=True
                ).start()

            _th.Thread(target=_refresh, daemon=True).start()
        return FileResponse(stale_path, media_type="image/jpeg",
                            headers={"Cache-Control": "private, max-age=600"})

    try:
        path = await _fetch_from_telegram(user_id)
    except Exception:
        path = None
    if path:
        _mem[user_id] = (time.time() + AVATAR_TTL, path)
        return FileResponse(path, media_type="image/jpeg",
                            headers={"Cache-Control": "private, max-age=3600"})

    _mem[user_id] = (time.time() + NEG_TTL, None)

    if user_id not in _bg_tasks:
        _bg_tasks.add(user_id)

        def _runner():
            import asyncio as _aio

            async def inner():
                deadline = time.time() + 300
                while time.time() < deadline:
                    await _aio.sleep(12)
                    try:
                        p2 = await _fetch_from_telegram(user_id)
                    except Exception:
                        continue
                    if p2:
                        _mem[user_id] = (time.time() + AVATAR_TTL, p2)
                        break
            _aio.run(inner())
            _bg_tasks.discard(user_id)

        import threading as _threading
        _threading.Thread(target=_runner, daemon=True).start()

    raise HTTPException(status_code=404, detail="Not ready yet")


def expose_avatar_token(profile: dict) -> dict:
    """Attach the daily avatar token to an authenticated /me payload."""
    profile["avatar_token"] = avatar_token_for(profile["id"])
    return profile
