"""Telegram sticker pack integration for Global Chat.

Sticker metadata is cached in memory (24h TTL). Sticker bytes are downloaded
once from Telegram and kept on local disk, so repeat views never touch the
Bot API and browsers/CDNs can cache the immutable URL for a year.

The metadata cache is warmed in the BACKGROUND on app startup (see
start_background_refresh) so users never wait for the ~40s initial Telegram
fetch, and refreshed every 6h (stale entries are kept until a refresh
succeeds).

To add/remove packs, edit STICKER_PACKS list and restart.
"""
import asyncio
import hashlib
import logging
import os
import re
import stat
import threading
import time
import uuid
import weakref
from pathlib import Path

import httpx

from backend.app.config import settings
from backend.app.sticker_config import PACKS_BY_NAME, STICKER_PACKS

logger = logging.getLogger(__name__)
# Telegram file URLs embed the bot token. Suppress httpx's request logging in
# case this module is used outside the main app (which also sets this level).
logging.getLogger("httpx").setLevel(logging.WARNING)

# ---- in-memory cache ----
_SET_CACHE: dict[str, dict] = {}       # set_name -> {"title","count","stickers","expires"}
_NEG_CACHE: dict[str, float] = {}      # failed metadata lookups
_MEDIA_IDS: set[str] = set()           # file_ids/preview_ids from configured packs
# Media referenced by existing global messages. Old messages can use packs
# that have since been removed from STICKER_PACKS, but they are still safe:
# only URLs stored by the validated send endpoint can appear here.
_MESSAGE_MEDIA: set[str] = set()
_MESSAGE_MEDIA_AT = 0.0
_MESSAGE_MEDIA_TTL = 600
_MESSAGE_MEDIA_TIMEOUT = 5.0
_MESSAGE_MEDIA_LOCK = asyncio.Lock()
_STICKER_URL_MARKER = "/chat/stickers/file/"
_WARMED_AT: float | None = None
_WARM_TASK: asyncio.Task | None = None
_SET_LOCKS: dict[str, asyncio.Lock] = {}

_POS_TTL = 24 * 3600   # 24h
_NEG_TTL = 300          # 5 min
_REFRESH_INTERVAL = 6 * 3600   # proactive refresh every 6h (TTL is the backstop)

_bg_task: asyncio.Task | None = None

# ---- sticker byte disk cache ----
CACHE_CONTROL = "public, max-age=31536000, immutable"
MAX_FILE_BYTES = 4 * 1024 * 1024


def _cache_dir() -> Path:
    raw = Path(settings.STICKER_CACHE_DIR or "sticker_cache").expanduser()
    if not raw.is_absolute():
        raw = Path.cwd() / raw
    return raw


CACHE_DIR = _cache_dir()
CACHE_MAX_BYTES = max(0, int(settings.STICKER_CACHE_MAX_BYTES))
CACHE_MAX_FILES = max(0, int(settings.STICKER_CACHE_MAX_FILES))

# Extensions we are willing to serve. Keeping this allowlist tight means even
# a compromised/odd Telegram response can never turn the proxy into an
# arbitrary-content endpoint (nosniff is also set globally).
_MEDIA_TYPES = {
    ".webp": "image/webp",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webm": "video/webm",
    ".mp4": "video/mp4",
    ".tgs": "application/octet-stream",
}

_MEDIA_PATH_RE = re.compile(
    r"^(?:photos|stickers|thumbnails|videos|animations|documents)/"
    r"[A-Za-z0-9][A-Za-z0-9._-]*\.(?:webp|png|jpe?g|gif|webm|mp4|tgs)$",
    re.IGNORECASE,
)
_FILE_ID_RE = re.compile(r"^[A-Za-z0-9_=-]{1,512}$")

# Weak locks keep single-flight behaviour without letting a flood of unique
# (possibly bogus) resources grow process memory forever.
_CACHE_LOCKS: weakref.WeakValueDictionary[str, asyncio.Lock] = (
    weakref.WeakValueDictionary())
_CACHE_SWEEP_LOCK = asyncio.Lock()
_CACHE_SWEEP_AT = 0.0
_CACHE_WRITES = 0
_MEDIA_NEG_CACHE: dict[str, float] = {}
_MEDIA_NEG_TTL = 300
_MEDIA_NEG_MAX = 4096
_DOWNLOAD_SEM = asyncio.Semaphore(4)

# Files currently being sent to a client. Pruning skips them so an eviction
# can never delete a file between FileResponse construction and its os.open().
_CACHE_PINS: dict[str, int] = {}
_PIN_LOCK = threading.Lock()


def _token() -> str:
    return settings.GAME_BOT_TOKEN or settings.BOT_TOKEN


def valid_media_path(path: str) -> bool:
    """Only Telegram's own relative media paths may reach the file endpoint."""
    return bool(_MEDIA_PATH_RE.fullmatch(path or ""))


def valid_file_id(value: str) -> bool:
    """Telegram file ids are URL-safe base64; never allow path syntax."""
    return bool(_FILE_ID_RE.fullmatch(value or ""))


def media_type_for(path: str | os.PathLike[str]) -> str:
    return _MEDIA_TYPES.get(Path(path).suffix.lower(), "application/octet-stream")


def _remember_media(entry: dict) -> None:
    for sticker in entry.get("stickers", []):
        for url in (sticker.get("url"), sticker.get("preview_url")):
            if not url:
                continue
            file_id = str(url).rsplit("/", 1)[-1]
            if valid_file_id(file_id):
                _MEDIA_IDS.add(file_id)


async def _refresh_message_media() -> None:
    """Learn which sticker URLs existing messages use.

    This preserves old stickers from packs that are no longer configured
    without turning the anonymous proxy into a general Telegram file fetcher.
    The query runs at most once per TTL, even when the database is down.
    """
    global _MESSAGE_MEDIA, _MESSAGE_MEDIA_AT
    async with _MESSAGE_MEDIA_LOCK:
        now = time.monotonic()
        if _MESSAGE_MEDIA_AT and now - _MESSAGE_MEDIA_AT < _MESSAGE_MEDIA_TTL:
            return
        media: set[str] = set()
        try:
            from backend.app.db import global_messages
            query = {"message_type": "sticker", "deleted": {"$ne": True}}

            async def _query():
                return (
                    await global_messages.distinct("sticker_url", query),
                    await global_messages.distinct("sticker_id", query),
                )

            urls, ids = await asyncio.wait_for(
                _query(), timeout=_MESSAGE_MEDIA_TIMEOUT)
            for value in urls or []:
                if not isinstance(value, str) \
                        or _STICKER_URL_MARKER not in value:
                    continue
                suffix = value.split(_STICKER_URL_MARKER, 1)[1]
                if valid_file_id(suffix) or valid_media_path(suffix):
                    media.add(suffix)
            for value in ids or []:
                if isinstance(value, str) and valid_file_id(value):
                    media.add(value)
        except Exception:
            # Fail closed: a database hiccup must not widen the allowlist.
            pass
        _MESSAGE_MEDIA = media
        _MESSAGE_MEDIA_AT = time.monotonic()


async def _warm_metadata() -> None:
    global _WARMED_AT
    await asyncio.gather(
        _refresh_message_media(),
        *(fetch_sticker_set(p["set_name"]) for p in STICKER_PACKS),
        return_exceptions=True,
    )
    _WARMED_AT = time.monotonic()


async def ensure_warm(timeout: float = 10.0) -> None:
    """Load the configured pack ids once, without letting a request hang.

    The shared task also means an anonymous cache miss cannot fan out into
    repeated Telegram calls; at worst it waits for the one warm-up.
    """
    global _WARM_TASK
    if _WARMED_AT is not None:
        return
    if _WARM_TASK is None or _WARM_TASK.done():
        _WARM_TASK = asyncio.create_task(_warm_metadata())
    try:
        await asyncio.wait_for(asyncio.shield(_WARM_TASK), timeout=timeout)
    except Exception:
        pass


async def is_allowed_media(resource: str) -> bool:
    """Allow downloads only for known sticker media.

    Without this an anonymous caller could use the bot token to proxy any
    file_id the bot can see. Allowed media comes from the configured packs or
    from sticker URLs already stored in global chat messages; the sticker
    picker and startup warmer populate the former, and a short-lived DB query
    populates the latter.
    """
    if not (valid_file_id(resource) or valid_media_path(resource)):
        return False
    if resource in _MEDIA_IDS or resource in _MESSAGE_MEDIA:
        return True
    if _WARMED_AT is None:
        await ensure_warm()
    # Tests/other callers may have populated the metadata cache directly.
    for entry in _SET_CACHE.values():
        _remember_media(entry)
    if resource in _MEDIA_IDS or resource in _MESSAGE_MEDIA:
        return True
    if time.monotonic() - _MESSAGE_MEDIA_AT >= _MESSAGE_MEDIA_TTL:
        await _refresh_message_media()
    return resource in _MESSAGE_MEDIA


async def _fetch_from_telegram(set_name: str) -> dict | None:
    token = _token()
    if not token:
        return None

    try:
        async with httpx.AsyncClient(timeout=8) as cli:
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
                if not valid_file_id(media) or not valid_file_id(preview):
                    raise ValueError("unsafe Telegram file id")
                return {
                    "id": st["file_id"],
                    "url": f"/api/v1/chat/stickers/file/{media}",
                    "preview_url": f"/api/v1/chat/stickers/file/{preview}",
                    "is_video": is_vid,
                    "is_animated": is_anim,
                }

            stickers_out = [_entry(st) for st in result.get("stickers", [])]
            entry = {
                "title": result.get("title", set_name),
                "count": len(stickers_out),
                "stickers": stickers_out,
                "expires": time.time() + _POS_TTL,
            }
            _remember_media(entry)
            return entry
    except Exception:
        return None


_PATH_TTL = 45 * 60
_PATH_CACHE: dict[str, tuple[float, str]] = {}
_PATH_LOCKS: weakref.WeakValueDictionary[str, asyncio.Lock] = (
    weakref.WeakValueDictionary())
_GETFILE_SEM = asyncio.Semaphore(6)


async def resolve_file_path(file_id: str) -> str | None:
    if not valid_file_id(file_id):
        return None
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
            if not fp or not valid_media_path(fp):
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

    lock = _SET_LOCKS.setdefault(key, asyncio.Lock())
    async with lock:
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
    # Clean up crash leftovers / enforce the cap before accepting traffic.
    await prune_cache(force=True)

    await ensure_warm()
    warmed = {p["set_name"]: (_SET_CACHE.get(f"set:{p['set_name']}") or {}).get("count")
              for p in STICKER_PACKS}
    logger.info("sticker cache warmed: %s (%d media ids)",
                warmed, len(_MEDIA_IDS))

    while True:
        await asyncio.sleep(_REFRESH_INTERVAL)
        for p in STICKER_PACKS:
            key = f"set:{p['set_name']}"
            fresh = await _fetch_from_telegram(p["set_name"])
            if fresh:
                _SET_CACHE[key] = fresh
            await asyncio.sleep(3)


def _cache_key(resource: str) -> str:
    return hashlib.sha256(resource.encode("utf-8", "surrogatepass")).hexdigest()


def pin_cached(resource: str) -> str:
    """Mark a cache entry as in use by an in-flight response."""
    key = _cache_key(resource)
    with _PIN_LOCK:
        _CACHE_PINS[key] = _CACHE_PINS.get(key, 0) + 1
    return key


def unpin_cached(key: str) -> None:
    with _PIN_LOCK:
        left = _CACHE_PINS.get(key, 0) - 1
        if left > 0:
            _CACHE_PINS[key] = left
        else:
            _CACHE_PINS.pop(key, None)


def get_cached_sticker(resource: str) -> tuple[Path, str] | None:
    """Return (path, media_type) for a previously cached resource.

    The filename is a hash of the resource, never user input, so a crafted
    file id/path cannot escape CACHE_DIR. Symlinks are never followed.
    """
    key = _cache_key(resource)
    shard = CACHE_DIR / key[:2]
    try:
        entries = list(os.scandir(shard))
    except OSError:
        return None

    for entry in entries:
        if not entry.name.startswith(key + "."):
            continue
        suffix = entry.name[len(key):].lower()
        media_type = _MEDIA_TYPES.get(suffix)
        if not media_type:
            continue
        try:
            if not entry.is_file(follow_symlinks=False):
                continue
            st = entry.stat(follow_symlinks=False)
        except OSError:
            continue
        # A truncated/oversized cache file is treated as a miss and removed.
        if st.st_size < 50 or st.st_size > MAX_FILE_BYTES:
            try:
                os.unlink(entry.path)
            except OSError:
                pass
            continue
        return Path(entry.path), media_type
    return None


def _cache_target(resource: str, file_path: str) -> tuple[Path, str] | None:
    suffix = Path(file_path).suffix.lower()
    if suffix not in _MEDIA_TYPES:
        return None
    key = _cache_key(resource)
    return CACHE_DIR / key[:2] / f"{key}{suffix}", suffix


async def _download_telegram_file(file_path: str, destination: Path) -> bool:
    """Stream one Telegram file into `destination`, enforcing a hard cap.

    The URL is built only from a validated relative media path. Redirects are
    disabled so the bot token cannot be forwarded to another host.
    """
    if not valid_media_path(file_path):
        return False
    token = _token()
    if not token:
        return False

    url = f"https://api.telegram.org/file/bot{token}/{file_path}"
    try:
        timeout = httpx.Timeout(20.0, connect=5.0)
        async with httpx.AsyncClient(
                timeout=timeout, follow_redirects=False) as cli:
            async with cli.stream("GET", url) as response:
                if response.status_code != 200:
                    return False

                ctype = (response.headers.get("content-type") or "")
                ctype = ctype.split(";", 1)[0].strip().lower()
                if ctype.startswith("text/") or ctype in {
                    "application/xhtml+xml", "application/xml",
                    "application/javascript", "image/svg+xml",
                }:
                    return False

                declared = response.headers.get("content-length")
                if declared is not None:
                    try:
                        declared_n = int(declared)
                    except ValueError:
                        return False
                    if declared_n <= 0 or declared_n > MAX_FILE_BYTES:
                        return False

                total = 0
                fd = os.open(
                    destination,
                    os.O_WRONLY | os.O_CREAT | os.O_EXCL,
                    0o600,
                )
                with os.fdopen(fd, "wb") as fh:
                    async for chunk in response.aiter_bytes():
                        total += len(chunk)
                        if total > MAX_FILE_BYTES:
                            return False
                        fh.write(chunk)
                return total >= 50
    except Exception:
        # Never log the URL: it contains the bot token. HTTPX/uvicorn access
        # logging is already configured to avoid credential-bearing paths.
        return False


async def fetch_and_cache_sticker(resource: str,
                                  file_path: str) -> Path | None:
    """Download a sticker to disk once, then reuse it forever.

    Locks are per resource so a burst of requests for the same new sticker
    causes one Telegram download, not one per viewer.
    """
    if not valid_media_path(file_path):
        return None

    cached = get_cached_sticker(resource)
    if cached:
        return cached[0]

    key = _cache_key(resource)
    neg = _MEDIA_NEG_CACHE.get(key)
    if neg and time.time() < neg:
        return None

    lock = _CACHE_LOCKS.setdefault(key, asyncio.Lock())
    async with lock:
        cached = get_cached_sticker(resource)
        if cached:
            return cached[0]

        neg = _MEDIA_NEG_CACHE.get(key)
        if neg and time.time() < neg:
            return None

        target_info = _cache_target(resource, file_path)
        if not target_info:
            return None
        target, _ = target_info

        try:
            os.makedirs(target.parent, mode=0o700, exist_ok=True)
        except OSError:
            return None

        tmp = target.parent / f".{key}.{uuid.uuid4().hex}.part"
        try:
            async with _DOWNLOAD_SEM:
                ok = await _download_telegram_file(file_path, tmp)
            if not ok:
                if len(_MEDIA_NEG_CACHE) >= _MEDIA_NEG_MAX:
                    _MEDIA_NEG_CACHE.clear()
                _MEDIA_NEG_CACHE[key] = time.time() + _MEDIA_NEG_TTL
                return None
            try:
                os.replace(tmp, target)
            except OSError:
                return None
            _MEDIA_NEG_CACHE.pop(key, None)
            await _after_cache_write()
            return target
        finally:
            try:
                tmp.unlink()
            except FileNotFoundError:
                pass
            except OSError:
                pass


async def _after_cache_write() -> None:
    global _CACHE_WRITES
    _CACHE_WRITES += 1
    if _CACHE_WRITES % 64 == 0:
        await prune_cache()


def _walk_cache():
    if not CACHE_DIR.is_dir():
        return
    now = time.time()
    for root, _dirs, files in os.walk(CACHE_DIR, followlinks=False):
        for name in files:
            path = Path(root) / name
            try:
                st = path.stat(follow_symlinks=False)
            except OSError:
                continue
            # Remove abandoned .part files from a crash, but never count them.
            if name.startswith("."):
                if name.endswith(".part") and now - st.st_mtime > 3600:
                    try:
                        path.unlink()
                    except OSError:
                        pass
                continue
            if not stat.S_ISREG(st.st_mode):
                continue
            yield path, st.st_size, st.st_mtime


def _prune_cache_sync() -> dict:
    max_files = CACHE_MAX_FILES or None
    max_bytes = CACHE_MAX_BYTES or None
    entries = list(_walk_cache())
    total_files = len(entries)
    total_bytes = sum(size for _, size, _ in entries)
    removed = 0
    if not entries:
        return {"files": 0, "bytes": 0, "removed": 0}

    over_files = max_files is not None and total_files > max_files
    over_bytes = max_bytes is not None and total_bytes > max_bytes
    if not over_files and not over_bytes:
        return {"files": total_files, "bytes": total_bytes, "removed": 0}

    target_files = int(max_files * 0.8) if max_files else 0
    target_bytes = int(max_bytes * 0.8) if max_bytes else 0
    entries.sort(key=lambda item: item[2])
    for path, size, _mtime in entries:
        if (max_files is None or total_files <= target_files) and \
                (max_bytes is None or total_bytes <= target_bytes):
            break
        # Check the pin while holding the same lock the response handler uses
        # to pin a file; otherwise an eviction could slip in right after the
        # route found the file but before FileResponse opened it.
        with _PIN_LOCK:
            if path.stem in _CACHE_PINS:
                continue
            try:
                path.unlink()
            except OSError:
                continue
        total_files -= 1
        total_bytes -= size
        removed += 1

    if removed:
        logger.info("sticker cache pruned: removed=%d files=%d bytes=%d",
                    removed, total_files, total_bytes)
    return {"files": total_files, "bytes": total_bytes, "removed": removed}


async def prune_cache(force: bool = False) -> dict:
    global _CACHE_SWEEP_AT
    if not force and time.monotonic() - _CACHE_SWEEP_AT < 60:
        return {}
    async with _CACHE_SWEEP_LOCK:
        if not force and time.monotonic() - _CACHE_SWEEP_AT < 60:
            return {}
        _CACHE_SWEEP_AT = time.monotonic()
        return await asyncio.to_thread(_prune_cache_sync)


def cache_stats() -> dict:
    entries = list(_walk_cache())
    return {
        "files": len(entries),
        "bytes": sum(size for _, size, _ in entries),
        "max_files": CACHE_MAX_FILES,
        "max_bytes": CACHE_MAX_BYTES,
    }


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
