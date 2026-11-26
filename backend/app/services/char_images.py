"""Character image resolver.

Stored graph.org URLs are dead upstream, but every character document carries
`message_id` — its original post in the game's public media channel. That
channel embed still serves the ORIGINAL artwork via cdn.telesco.pe.

Pipeline per character (disk-cached; scraped at most once per TTL window):
  t.me/s/<channel>/<message_id>
    -> isolate THIS post's data-post block
    -> caption must contain the character name (NFKC-normalized,
       order-insensitive for combined names like 'A & B')
    -> first cdn.telesco.pe URL inside that block -> local file
"""
import asyncio
import os
import re
import tempfile
import time
import unicodedata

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


def _norm(s: str) -> str:
    s = unicodedata.normalize("NFKC", s or "").lower()
    return re.sub(r"[^a-z0-9\u4e00-\u9fff]", "", s)


def _name_in_caption(name: str, block_html: str) -> bool:
    """Identity guard. Supports combined names like 'Heitarou & Tivey'.

    Order-insensitive: full concatenation in either direction, or any single
    name segment (>=4 alnum chars) found in the normalized caption."""
    cap = _norm(re.sub(r"<[^>]+>", " ", block_html))
    raw = unicodedata.normalize("NFKC", name or "").lower()
    segs = [_norm(x) for x in re.split(r"[&/]|,|\band\b", raw)]
    segs = [s for s in segs if s]
    if not segs:
        return True
    if "".join(segs) in cap or "".join(reversed(segs)) in cap:
        return True
    return any(len(s) >= 4 and s in cap for s in segs)


async def resolve_image(character_id: int, message_id: int | None,
                        character_name: str | None = None) -> str | None:
    """Return local cached path of this character's ORIGINAL artwork."""
    hit = _mem.get(character_id)
    if hit:
        expires, path = hit
        if time.time() > expires:
            _mem.pop(character_id)
        elif path and os.path.exists(path):
            return path
        elif path is None:
            return None

    direct = os.path.join(CACHE_DIR, f"{character_id}.jpg")
    if os.path.exists(direct) and (time.time() - os.path.getmtime(direct)) < POS_TTL:
        _mem[character_id] = (time.time() + POS_TTL, direct)
        return direct

    path = await _scrape_and_cache(character_id, message_id, character_name)
    if path:
        _mem[character_id] = (time.time() + POS_TTL, path)
        return path

    _mem[character_id] = (time.time() + NEG_TTL, None)
    return None


async def _scrape_and_cache(character_id: int, message_id: int | None,
                            character_name: str | None) -> str | None:
    """Scrape ONLY the requested post's artwork from the channel embed.

    t.me/s/<channel>/<id> renders a WINDOW of neighbouring posts; naive
    whole-page scraping grabbed another character's image. We isolate the
    exact data-post block for message_id and require the character name to
    appear in its caption before accepting/caching anything."""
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
                await asyncio.sleep(0.6 * (attempt + 1))
            if html is None:
                return None

            marker = 'data-post="'
            parts = html.split(marker)
            block = None
            for part in parts[1:]:
                if part.startswith(channel_tag):
                    end = part.find(marker)
                    block = part[:end if end != -1 else len(part)]
                    break
            if block is None:
                return None                      # exact post not rendered

            if character_name and not _name_in_caption(character_name, block):
                return None                      # would be a WRONG image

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
                await asyncio.sleep(0.8 * (attempt + 1))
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


async def web_variant(original: str, character_id: int, width: int = 800) -> str | None:
    """Return a cached WebP resized to `width` for the detail hero.

    Falls back to None when Pillow cannot decode the source; callers then
    serve the original JPEG.
    """
    if not original or not os.path.exists(original):
        return None
    width = max(64, min(1600, int(width or 800)))
    out_dir = os.path.join(CACHE_DIR, "variants")
    target = os.path.join(out_dir, f"{int(character_id)}-w{width}.webp")
    try:
        if (os.path.exists(target)
                and os.path.getmtime(target) >= os.path.getmtime(original)):
            return target
    except OSError:
        pass

    def _work() -> str:
        from PIL import Image, ImageOps

        os.makedirs(out_dir, exist_ok=True)
        tmp = target + ".tmp"
        with Image.open(original) as src:
            img = ImageOps.exif_transpose(src)
            # Small sources stay as the original JPEG: re-encoding them
            # only removes detail without saving meaningful bytes.
            if img.width <= width:
                return None
            height = max(1, round(img.height * (width / img.width)))
            img = img.resize((width, height), Image.LANCZOS)
            if img.mode in ("RGBA", "LA"):
                bg = Image.new("RGB", img.size, (20, 12, 16))
                alpha = img.getchannel("A")
                bg.paste(img.convert("RGB"), mask=alpha)
                img = bg
            elif img.mode != "RGB":
                img = img.convert("RGB")
            img.save(tmp, "WEBP", quality=90, method=6)
        os.replace(tmp, target)
        return target

    try:
        return await asyncio.to_thread(_work)
    except Exception:
        return None
