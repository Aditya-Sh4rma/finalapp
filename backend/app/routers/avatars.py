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
import hashlib
import hmac
import os
import tempfile
import time
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse

from backend.app.auth import TgUser, get_current_user
from backend.app.config import settings

router = APIRouter(prefix="/users", tags=["avatars"])

AVATAR_TTL = 6 * 3600          # successful lookups cached 6 h
NEG_TTL = 5 * 60               # "no photo / unavailable" cached 5 min
CACHE_DIR = os.path.join(tempfile.gettempdir(), "waifu_avatars")

_mem: dict[int, tuple[float, str | None]] = {}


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
    """Return local cache path of the user's current profile photo, or None."""
    import httpx

    base = f"https://api.telegram.org/bot{settings.BOT_TOKEN}"
    async with httpx.AsyncClient(timeout=12) as cli:
        r = await cli.get(f"{base}/getUserProfilePhotos",
                          params={"user_id": user_id, "limit": 1})
        photos = r.json().get("result") or {}
        items = photos.get("photos") or []
        if not items:
            return None
        biggest = max(items[0], key=lambda p: p.get("width", 0))
        gf = await cli.get(f"{base}/getFile",
                           params={"file_id": biggest["file_id"]})
        file_path = ((gf.json().get("result") or {}).get("file_path"))
        if not file_path:
            return None
        dl = await cli.get(f"{base}/{file_path}")  # full URL contains token
        if dl.status_code != 200 or len(dl.content) < 100:
            return None

        os.makedirs(CACHE_DIR, exist_ok=True)
        unique = biggest.get("file_unique_id", int(time.time()))
        path = os.path.join(CACHE_DIR, f"{user_id}_{unique}.jpg")
        with open(path, "wb") as fh:
            fh.write(dl.content)
        return path


@router.get("/{user_id}/avatar")
async def user_avatar(user_id: int, t: str = "", _: TgUser = Depends(get_current_user)):
    # Authenticated viewer + per-user signed param prevents enumeration.
    if not _verify(user_id, t):
        raise HTTPException(status_code=404, detail="Not found")

    cached = _mem_get(user_id)
    if cached:
        return FileResponse(cached, media_type="image/jpeg",
                            headers={"Cache-Control": "private, max-age=3600"})

    try:
        path = await _fetch_from_telegram(user_id)
    except Exception:
        path = None
    _mem[user_id] = (
        (time.time() + AVATAR_TTL) if path else (time.time() + NEG_TTL),
        path,
    )
    if not path:
        raise HTTPException(status_code=404, detail="No profile photo")

    return FileResponse(path, media_type="image/jpeg",
                        headers={"Cache-Control": "private, max-age=3600"})


def expose_avatar_token(profile: dict) -> dict:
    """Attach the daily avatar token to an authenticated /me payload."""
    profile["avatar_token"] = avatar_token_for(profile["id"])
    return profile
