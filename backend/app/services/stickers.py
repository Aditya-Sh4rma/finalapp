"""Telegram sticker pack integration for Global Chat.

Automatically fetches ALL stickers from configured Telegram sticker sets
via Bot API getStickerSet(). Results cached in memory (24h TTL).

The cache is warmed in the BACKGROUND on app startup (see
start_background_refresh) so users never wait for the ~40s initial
Telegram fetch, and refreshed every 6h (stale entries are kept until a
refresh succeeds).

To add/remove packs, edit STICKER_PACKS list and restart.
"""
import asyncio
import logging
import time

import httpx

from backend.app.config import settings
from backend.app.sticker_config import PACKS_BY_NAME, STICKER_PACKS

logger = logging.getLogger(__name__)

# ---- in-memory cache ----
_SET_CACHE: dict[str, dict] = {}       # set_name -> {"title","count","stickers","expires"}
_FILE_CACHE: dict[str, tuple] = {}     # file_id -> (expires, bytes)
_NEG_CACHE: dict[str, float] = {}      # failed lookups

_POS_TTL = 24 * 3600   # 24h
_NEG_TTL = 300          # 5 min
_REFRESH_INTERVAL = 6 * 3600   # proactive refresh every 6h (TTL is the backstop)

_bg_task: asyncio.Task | None = None


def _token() -> str:
    return settings.GAME_BOT_TOKEN or settings.BOT_TOKEN


async def _fetch_from_telegram(set_name: str) -> dict | None:
    token = _token()
    if not token:
        return None

    try:
        async with httpx.AsyncClient(timeout=15) as cli:
            r = await cli.get(f"https://api.telegram.org/bot{token}/getStickerSet",
                              params={"name": set_name})
            data = r.json()
            if not data.get("ok"):
                return None

            result = data["result"]

            def _entry(st: dict) -> dict:
                is_vid = bool(st.get("is_video"))
                is_anim = bool(st.get("is_animated"))
                thumb = (st.get("thumbnail") or {}).get("file_id")
                if is_anim and not is_vid:
                    media = thumb or st["file_id"]
                else:
                    media = st["file_id"]
                preview = thumb or media
                return {
                    "id": st["file_id"],
                    "url": f"/api/v1/chat/stickers/file/{media}",
                    "preview_url": f"/api/v1/chat/stickers/file/{preview}",
                    "is_video": is_vid,
                    "is_animated": is_anim,
                }

            stickers_out = [_entry(st) for st in result.get("stickers", [])]

            return {
                "title": result.get("title", set_name),
                "count": len(stickers_out),
                "stickers": stickers_out,
                "expires": time.time() + _POS_TTL,
            }
    except Exception:
        return None


_PATH_TTL = 45 * 60
_PATH_CACHE: dict[str, tuple[float, str]] = {}
_PATH_LOCKS: dict[str, asyncio.Lock] = {}
_GETFILE_SEM = asyncio.Semaphore(6)


async def resolve_file_path(file_id: str) -> str | None:
    hit = _PATH_CACHE.get(file_id)
    if hit and time.time() < hit[0]:
        return hit[1]

    lock = _PATH_LOCKS.setdefault(file_id, asyncio.Lock())
    async with lock:
        hit = _PATH_CACHE.get(file_id)
        if hit and time.time() < hit[0]:
            return hit[1]

        token = _token()
        if not token:
            return None
        try:
            async with _GETFILE_SEM:
                async with httpx.AsyncClient(timeout=15) as cli:
                    r = await cli.get(f"https://api.telegram.org/bot{token}/getFile",
                                      params={"file_id": file_id})
                    fp = r.json().get("result", {}).get("file_path")
            if not fp:
                return None
            _PATH_CACHE[file_id] = (time.time() + _PATH_TTL, fp)
            return fp
        except Exception:
            return None


async def fetch_sticker_set(set_name: str) -> dict | None:
    key = f"set:{set_name}"
    hit = _SET_CACHE.get(key)
    if hit and time.time() < hit["expires"]:
        return hit

    neg = _NEG_CACHE.get(key)
    if neg and time.time() < neg:
        return None

    entry = await _fetch_from_telegram(set_name)
    if entry:
        _SET_CACHE[key] = entry
        return entry

    _NEG_CACHE[key] = time.time() + _NEG_TTL
    return None


def start_background_refresh() -> asyncio.Task:
    global _bg_task
    if _bg_task is None or _bg_task.done():
        _bg_task = asyncio.create_task(_warm_and_refresh_loop())
    return _bg_task


async def _warm_and_refresh_loop():
    for p in STICKER_PACKS:
        await fetch_sticker_set(p["set_name"])
    warmed = {p["set_name"]: (_SET_CACHE.get(f"set:{p['set_name']}") or {}).get("count")
              for p in STICKER_PACKS}
    logger.info("sticker cache warmed: %s", warmed)

    for p in STICKER_PACKS:
        entry = _SET_CACHE.get(f"set:{p['set_name']}") or {}
        for s in entry.get("stickers", []):
            await resolve_file_path(s["url"].rsplit("/", 1)[-1])
            if s["preview_url"] != s["url"]:
                await resolve_file_path(s["preview_url"].rsplit("/", 1)[-1])
    logger.info("sticker media paths pre-resolved (%d)", len(_PATH_CACHE))

    while True:
        await asyncio.sleep(_REFRESH_INTERVAL)
        for p in STICKER_PACKS:
            key = f"set:{p['set_name']}"
            fresh = await _fetch_from_telegram(p["set_name"])
            if fresh:
                _SET_CACHE[key] = fresh
            await asyncio.sleep(3)


async def get_sticker_file_bytes(file_path: str) -> bytes | None:
    token = _token()
    url = f"https://api.telegram.org/file/bot{token}/{file_path}"
    try:
        async with httpx.AsyncClient(timeout=15) as cli:
            r = await cli.get(url)
            if r.status_code == 200 and len(r.content) > 100:
                return r.content
    except Exception:
        pass
    return None


def _cached_match(sticker_id: str) -> dict | None:
    for p in STICKER_PACKS:
        entry = _SET_CACHE.get(f"set:{p['set_name']}")
        if not entry or time.time() >= entry["expires"]:
            continue
        for s in entry.get("stickers", []):
            if s["id"] == sticker_id:
                return {"pack": p, "entry": entry, "sticker": s}
    return None


async def find_sticker(sticker_id: str) -> dict | None:
    """Find a sticker across the configured packs, using the warm cache first."""
    if not sticker_id:
        return None
    match = _cached_match(sticker_id)
    if match:
        return match
    for p in STICKER_PACKS:
        entry = await fetch_sticker_set(p["set_name"])
        if not entry:
            continue
        for s in entry.get("stickers", []):
            if s["id"] == sticker_id:
                return {"pack": p, "entry": entry, "sticker": s}
    return None


def validate_sticker(sticker_id: str, pack_id: str | None = None) -> bool:
    py = PACKS_BY_NAME.get(pack_id) if pack_id else None
    packs = [py] if py else STICKER_PACKS
    for p in packs:
        entry = _SET_CACHE.get(f"set:{p['set_name']}")
        if entry and time.time() < entry["expires"]:
            for s in entry.get("stickers", []):
                if s["id"] == sticker_id:
                    return True
    return False


def get_all_packs_summary() -> list[dict]:
    out = []
    for p in STICKER_PACKS:
        entry = _SET_CACHE.get(f"set:{p['set_name']}")
        fresh = bool(entry and time.time() < entry["expires"])
        count = entry["count"] if fresh else "?"
        out.append({
            "id": p["set_name"],
            "title": p.get("title") or (entry.get("title") if fresh else None) or p["set_name"],
            "count": count,
            "premium": bool(p.get("premium")),
        })
    return out
