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


async def resolve_image(character_id: int, message_id: int | None,
                        character_name: str | None = None) -> str | None:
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

    path = await _scrape_and_cache(character_id, message_id,
                                   character_name)
    if path:
        _mem[character_id] = (time.time() + POS_TTL, path)
        return path

    _mem[character_id] = (time.time() + NEG_TTL, None)
    return None


async def _scrape_and_cache(character_id: int, message_id: int | None,
                            character_name: str | None = None) -> str | None:
    """Scrape ONLY the requested post's artwork from the channel embed.

    t.me/s/<channel>/<id> renders a WINDOW of neighbouring posts, so naive
    whole-page scraping grabbed another character's image (the reported
    mismatch). We isolate the exact data-post block for message_id and
    additionally require the character name to appear in its caption."""
    import asyncio as _aio

    if not message_id:
        return None
    url = f"https://t.me/s/{_channel()}/{message_id}"
    channel_tag = f"{_channel()}/{message_id}"

    try:
        async with httpx.AsyncClient(timeout=20, follow_redirects=True,
                                     headers=_UA) as cli:
            html = None
            for attempt in range(3):
                try:
                    r = await cli.get(url)
                    if r.status_code == 200:
                        html = r.text
                        break
                except httpx.HTTPError:
                    pass
                await _aio.sleep(0.6 * (attempt + 1))
            if html is None:
                return None

            # Isolate THIS post's block: split on data-post markers.
            marker = 'data-post="'
            block = None
            parts = html.split(marker)
            for part in parts[1:]:
                if part.startswith(channel_tag):
                    end = part.find(marker)
                    block = part[:end if end != -1 else len(part)]
                    break
            if block is None:
                return None                      # this exact post not rendered

            # Identity guard: the upload caption always contains the name.
            if character_name:
                def norm(s):
                    return re.sub(r"[^a-z0-9\u4e00-\u9fff]", "",
                                  s.lower())
                cap_norm = norm(re.sub(r"<[^>]+>", " ", block))
                name_norm = norm(character_name)
                if name_norm and name_norm not in cap_norm:
                    return None                  # would be a WRONG image

            matches = _CDN_RE.findall(block)
            if not matches:
                return None

            img = None
            for attempt in range(4):
                try:
                    img = await cli.get(matches[0])
                except httpx.HTTPError:
                    img = None
                if (img is not None and img.status_code == 200
                        and len(img.content) > 1000
                        and img.content[:3] in (b"\xff\xd8\xff", b"\x89PNG")):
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
