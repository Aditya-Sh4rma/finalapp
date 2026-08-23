"""Character image resolver.

The stored `img_url` values (graph.org) are dead upstream, but EVERY character
document carries `message_id` — the post in the game's public media channel
where the original artwork was sent. That channel's web preview exposes the
live cdn.telesco.pe URL, so the ORIGINAL image is recoverable without touching
any character document.

Pipeline per character (disk-cached, scraped at most once until expiry):
  t.me/s/<channel>/<message_id>  ->  cdn.telesco.pe/file/<token>  ->  local file
"""
import os
import re
import tempfile
import time

import httpx

from backend.app.config import settings
CACHE_DIR = os.path.join(tempfile.gettempdir(), "waifu_char_images")
POS_TTL = 7 * 24 * 3600      # resolved artwork cached 7 days
NEG_TTL = 30 * 60            # failed resolution retried after 30 min
_UA = {"User-Agent": "Mozilla/5.0 (Linux; Android 13)"}

_CDN_RE = re.compile(r"https://cdn\d*\.telesco\.pe/file/[A-Za-z0-9_\-/.]+")

_mem: dict[int, tuple[float, str | None]] = {}


def _channel() -> str:
    return settings.TELEGRAM_CHANNEL.strip("@") or "bot_Updates_Smr"


async def resolve_image(character_id: int, message_id: int | None) -> str | None:
    """Return a local file path containing the character's artwork, or None."""
    hit = _mem.get(character_id)
    if hit:
        expires, path = hit
        if time.time() > expires:
            _mem.pop(character_id)
        elif path and os.path.exists(path):
            return path
        elif path is None:
            return None

    # stale memory entry -> drop through to disk check anyway
    direct = os.path.join(CACHE_DIR, f"{character_id}.jpg")
    if os.path.exists(direct) and (time.time() - os.path.getmtime(direct)) < POS_TTL:
        _mem[character_id] = (time.time() + POS_TTL, direct)
        return direct

    path = await _scrape_and_cache(character_id, message_id)
    if path:
        _mem[character_id] = (time.time() + POS_TTL, path)
        return path

    _mem[character_id] = (time.time() + NEG_TTL, None)
    return None


async def _scrape_and_cache(character_id: int, message_id: int | None) -> str | None:
    if not message_id:
        return None
    import asyncio as _aio

    url = f"https://t.me/s/{_channel()}/{message_id}"
    try:
        async with httpx.AsyncClient(timeout=20, follow_redirects=True,
                                     headers=_UA) as cli:
            r = None
            for attempt in range(3):
                r = await cli.get(url)
                matches = _CDN_RE.findall(r.text) if r.status_code == 200 else []
                if matches:
                    break
                await _aio.sleep(0.6 * (attempt + 1))
            if r is None or r.status_code != 200 or not matches:
                return None
            img = None
            for attempt in range(4):
                img = await cli.get(matches[0])
                if (img.status_code == 200 and len(img.content) > 1000 and
                        img.content[:3] in (b"\xff\xd8\xff", b"\x89PNG")):
                    break
                img = None
                await _aio.sleep(0.8 * (attempt + 1))
            if img is None:
                return None
            os.makedirs(CACHE_DIR, exist_ok=True)
            path = os.path.join(CACHE_DIR, f"{character_id}.jpg")
            tmp = path + f".{time.time_ns()}.tmp"
            with open(tmp, "wb") as fh:
                fh.write(img.content)
            os.replace(tmp, path)
            return path
    except Exception:
        return None


def cache_stats() -> dict:
    total = size = 0
    if os.path.isdir(CACHE_DIR):
        for f in os.listdir(CACHE_DIR):
            total += 1
            size += os.path.getsize(os.path.join(CACHE_DIR, f))
    return {"cached_images": total, "bytes": size}
