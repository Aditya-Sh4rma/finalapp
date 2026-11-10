import asyncio
import json
import logging
import os
import re
import time

import aiohttp

from backend.app.config import settings

logger = logging.getLogger(__name__)

CACHE_DIR = settings.MUSIC_CACHE_DIR
CACHE_MAX_FILES = settings.MUSIC_CACHE_MAX_FILES
SEARCH_CACHE_TTL = 3600
SEARCH_CACHE_MAX = 200        # FIX: search cache unbounded tha — cap

# ---------------------------------------------------------------------------
# YouTube search (InnerTube)
# ---------------------------------------------------------------------------
# Pehle `py_yt` package use hota tha, lekin wo PyPI par available nahi hai.
# Search ab YouTube ke public InnerTube endpoint se seedha hoti hai — koi
# extra dependency nahi, sirf aiohttp. Agar InnerTube fail ho to HTML
# results page ka ytInitialData fallback try hota hai.
YT_SEARCH_URL = "https://www.youtube.com/youtubei/v1/search"
YT_PLAYER_URL = "https://www.youtube.com/youtubei/v1/player"
YT_API_KEY = "AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8"
YT_CLIENT_VERSION = "2.20241101.01.00"
YT_UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
         "AppleWebKit/537.36 (KHTML, like Gecko) "
         "Chrome/124.0.0.0 Safari/537.36")
YT_TIMEOUT = 20

# FIX 🔴: 300s → 90s per API. Purana 5-min window: /play ka dead-air
# minutes tak, Race C window giant, queue hanging. 90s me preload
# normally hota hai; slow miss par fail-fast + next song try.
DL_TIMEOUT = 90

# FIX: currently-playing file eviction se bachao — get_audio /
# cache-hit par 3h tak protect. Pehle LRU eviction playing file
# delete kar deti thi → client ki next range request → re-download
# (90s hang) → "song beech mein atak jata hai wapas nahi aata".
ACTIVE_TTL = 3 * 3600

_search_cache: dict[str, tuple] = {}
_search_lock = asyncio.Lock()
_dl_locks: dict[str, asyncio.Lock] = {}
_active_until: dict[str, float] = {}


def _to_seconds(duration: str) -> int:
    if not duration:
        return 0
    parts = duration.strip().split(":")
    try:
        nums = [int(p) for p in parts]
    except ValueError:
        return 0
    sec = 0
    for n in nums:
        sec = sec * 60 + n
    return sec


def _yt_context() -> dict:
    return {
        "client": {
            "clientName": "WEB",
            "clientVersion": YT_CLIENT_VERSION,
            "hl": "en",
            "gl": "US",
        }
    }


def _walk_json(node):
    """Yield every dict inside a nested JSON payload."""
    if isinstance(node, dict):
        yield node
        for value in node.values():
            yield from _walk_json(value)
    elif isinstance(node, list):
        for value in node:
            yield from _walk_json(value)


def _renderer_track(renderer: dict) -> dict | None:
    vid = renderer.get("videoId")
    if not vid or renderer.get("isLive"):
        return None

    length = ((renderer.get("lengthText") or {}).get("simpleText")
              or ((renderer.get("lengthText") or {}).get("accessibility") or {})
              .get("accessibilityData", {}).get("label"))
    dur = _to_seconds(str(length or ""))
    if dur <= 0 or dur > 1800:
        return None

    title = ((renderer.get("title") or {}).get("runs") or [{}])[0].get("text")
    if not title:
        title = (renderer.get("title") or {}).get("simpleText")
    thumbs = ((renderer.get("thumbnail") or {}).get("thumbnails") or [])
    thumb = (thumbs[-1].get("url", "") if thumbs else "").split("?")[0]
    return {
        "video_id": vid,
        "title": (title or "Unknown")[:80],
        "duration": dur,
        "thumbnail": thumb,
    }


def _tracks_from_initial_data(data: dict) -> list[dict]:
    tracks = []
    for node in _walk_json(data):
        renderer = node.get("videoRenderer")
        if not isinstance(renderer, dict):
            continue
        track = _renderer_track(renderer)
        if track:
            tracks.append(track)
    return tracks


async def _search_innertube(session: aiohttp.ClientSession, q: str) -> list[dict]:
    payload = {"context": _yt_context(), "query": q}
    async with session.post(
        YT_SEARCH_URL,
        params={"key": YT_API_KEY},
        json=payload,
        timeout=aiohttp.ClientTimeout(total=YT_TIMEOUT),
    ) as resp:
        if resp.status != 200:
            logger.warning("youtube search HTTP %s", resp.status)
            return []
        data = await resp.json(content_type=None)
    return _tracks_from_initial_data(data or {})


async def _search_html(session: aiohttp.ClientSession, q: str) -> list[dict]:
    async with session.get(
        "https://www.youtube.com/results",
        params={"search_query": q, "hl": "en", "gl": "US"},
        timeout=aiohttp.ClientTimeout(total=YT_TIMEOUT),
    ) as resp:
        if resp.status != 200:
            return []
        html = await resp.text()
    match = re.search(r"ytInitialData\s*=\s*(\{.*?\})\s*;\s*</script>",
                      html, re.S)
    if not match:
        return []
    try:
        data = json.loads(match.group(1))
    except (ValueError, TypeError):
        return []
    return _tracks_from_initial_data(data)


def _extract_video_id(text: str) -> str | None:
    match = re.search(
        r"(?:v=|youtu\.be/|shorts/|embed/|live/)([A-Za-z0-9_-]{11})", text)
    if match:
        return match.group(1)
    if re.fullmatch(r"[A-Za-z0-9_-]{11}", text.strip()):
        return text.strip()
    return None


async def _direct_video_track(session: aiohttp.ClientSession,
                              video_id: str) -> dict | None:
    payload = {"context": _yt_context(), "videoId": video_id}
    try:
        async with session.post(
            YT_PLAYER_URL,
            params={"key": YT_API_KEY},
            json=payload,
            timeout=aiohttp.ClientTimeout(total=YT_TIMEOUT),
        ) as resp:
            if resp.status != 200:
                return None
            data = await resp.json(content_type=None)
    except Exception:
        return None
    details = (data or {}).get("videoDetails") or {}
    if not details.get("videoId"):
        return None
    try:
        dur = int(details.get("lengthSeconds") or 0)
    except (TypeError, ValueError):
        dur = 0
    if dur <= 0 or dur > 1800:
        return None
    thumbs = ((details.get("thumbnail") or {}).get("thumbnails") or [])
    return {
        "video_id": video_id,
        "title": (details.get("title") or "Unknown")[:80],
        "duration": dur,
        "thumbnail": (thumbs[-1].get("url", "") if thumbs else "")
                     .split("?")[0],
    }


async def _search_online(q: str) -> list[dict]:
    headers = {
        "User-Agent": YT_UA,
        "Accept-Language": "en-US,en;q=0.9",
    }
    async with aiohttp.ClientSession(trust_env=True, headers=headers) as session:
        video_id = _extract_video_id(q)
        if video_id:
            direct = await _direct_video_track(session, video_id)
            if direct:
                return [direct]
        try:
            tracks = await _search_innertube(session, q)
        except Exception as ex:
            logger.warning("youtube innertube search failed: %s", ex)
            tracks = []
        if not tracks:
            try:
                tracks = await _search_html(session, q)
            except Exception as ex:
                logger.warning("youtube html search failed: %s", ex)
                tracks = []
        return tracks


async def search(query: str) -> dict | None:
    q = query.strip()[:100]
    if not q:
        return None

    hit = _search_cache.get(q)
    if hit and time.time() < hit[0]:
        return hit[1]

    async with _search_lock:
        hit = _search_cache.get(q)
        if hit and time.time() < hit[0]:
            return hit[1]
        try:
            # FIX: search-cache prune (unbounded dict leak)
            if len(_search_cache) > SEARCH_CACHE_MAX:
                now = time.time()
                for k in [k for k, v in _search_cache.items() if v[0] < now]:
                    _search_cache.pop(k, None)
                if len(_search_cache) > SEARCH_CACHE_MAX:
                    _search_cache.clear()

            tracks = await _search_online(q)
            for track in tracks:
                if track.get("video_id") and track.get("duration", 0) > 0:
                    _search_cache[q] = (time.time() + SEARCH_CACHE_TTL, track)
                    return track
        except Exception as ex:
            logger.warning("music search failed: %s", ex)
    return None


def _cache_path(video_id: str, mode: str = "audio") -> str:
    safe = re.sub(r"[^A-Za-z0-9_-]", "", video_id)[:20]
    ext = "mp4" if mode == "video" else "mp3"
    return os.path.join(CACHE_DIR, f"{safe}.{ext}")


def _clean_id(video_id: str) -> str:
    return re.sub(r"[^A-Za-z0-9_-]", "", str(video_id))[:20]


def _looks_like_media(head: bytes, mode: str) -> bool:
    """FIX 🔴 — ASLI format validation. Pehle sirf size>10000 check
    tha: download API ka HTML error page / JSON / captcha bhi
    '.mp3' ban kar 24 GHANTE cache ho jata tha → saare users ko
    silent failure ('Now playing' dikhta, awaaz nahi aati — iOS
    pe especially). Ab magic bytes se real container check."""
    if len(head) < 4:
        return False
    # MP3: ID3v2 ya MPEG frame sync
    if head[:3] == b"ID3":
        return True
    if head[0] == 0xFF and (head[1] & 0xE0) == 0xE0:
        return True
    # MP4/M4A family
    if head[4:8] == b"ftyp":
        return True
    # WebM/Matroska (EBML)
    if head[:4] == b"\x1a\x45\xdf\xa3":
        return True
    # Ogg
    if head[:4] == b"OggS":
        return True
    # FLAC
    if head[:4] == b"fLaC":
        return True
    # WAV
    if head[:4] == b"RIFF" and head[8:12] == b"WAVE":
        return True
    # ADTS/AAC
    if head[0] == 0xFF and (head[1] & 0xF6) in (0xF0, 0xF1):
        return True
    return False


def _is_error_body(head: bytes) -> bool:
    """Pehla non-whitespace byte '<' (HTML) ya '{' (JSON) = error
    page — download fail-fast ke liye."""
    for b in head[:32]:
        if b in (0x20, 0x09, 0x0A, 0x0D):
            continue
        return b in (0x3C, 0x7B)   # '<' ya '{'
    return False


def _valid_cached(path: str, mode: str) -> bool:
    """Cache-hit ko sirf size se trust mat karo.

    Purane broken API responses (HTML/JSON) `.mp3` ban kar cache me
    pad gaye the. Aise file par browser ``error`` deta hai aur user
    ko lagta hai playback hi kaam nahi kar raha. Ab har cache-hit
    par magic bytes check hota hai; invalid file discard ho jaati hai.
    """
    try:
        if not os.path.exists(path) or os.path.getsize(path) <= 10000:
            return False
        with open(path, "rb") as f:
            head = f.read(16)
        if _looks_like_media(head, mode):
            return True
        logger.warning("discarding invalid cached media: %s", path)
        try:
            os.remove(path)
        except OSError:
            pass
    except OSError:
        pass
    return False


async def _write_stream(resp, tmp_path: str) -> int:
    """FIX 🟠 — batched writes via executor. Pehle har 128KB chunk
    SYNC write hota tha async loop me → 300MB video = ~2400
    blocking writes → event loop stutter → DOOSRE rooms ke WS/
    broadcasts freeze. Ab 512KB batches executor me (loop free)."""
    loop = asyncio.get_event_loop()
    buf = bytearray()
    total = 0
    with open(tmp_path, "wb") as f:
        async for chunk in resp.content.iter_chunked(131072):
            buf += chunk
            # FIX: pehla chunk — error page? fail-fast, bandwidth bachao
            if total == 0 and _is_error_body(bytes(buf[:64])):
                raise ValueError("error page received")
            if len(buf) >= 512 * 1024:
                data = bytes(buf)
                buf.clear()
                await loop.run_in_executor(None, f.write, data)
                total += len(data)
        if buf:
            data = bytes(buf)
            await loop.run_in_executor(None, f.write, data)
            total += len(data)
    return total


async def _download_from_api(base_url: str, api_key: str,
                             video_id: str, mode: str = "audio") -> bool:
    base_url = (base_url or "").strip()
    if not base_url.startswith(("http://", "https://")):
        # .env me placeholder (<tumhara-url>) ho to request bhejne ka
        # koi matlab nahi — seedha next provider par jao.
        return False
    url = f"{base_url.rstrip('/')}/download"
    params = {"url": video_id, "type": mode, "api_key": api_key}
    path = _cache_path(video_id, mode)
    # FIX 🔴: ATOMIC write — pehle DIRECT final path pe likha tha:
    # beech-adhoora file stream_media ko dikhi (size check pass) →
    # truncated/corrupt media serve hota tha. Ab .part + rename.
    tmp_path = path + ".part"
    try:
        async with aiohttp.ClientSession(trust_env=True) as session:
            async with session.get(
                url, params=params,
                timeout=aiohttp.ClientTimeout(total=DL_TIMEOUT),
            ) as resp:
                if resp.status != 200:
                    logger.warning("%s: %s HTTP %s", video_id,
                                   base_url, resp.status)
                    return False
                size = await _write_stream(resp, tmp_path)
                if size <= 10000:
                    return False

                # FIX 🔴: integrity — magic bytes check
                with open(tmp_path, "rb") as f:
                    head = f.read(16)
                if not _looks_like_media(head, mode):
                    logger.warning("%s: %s invalid media format (not "
                                   "mp3/mp4/webm/ogg) — rejecting",
                                   video_id, base_url)
                    return False

                # atomic promote — ab final path pe hamesha valid file
                os.replace(tmp_path, path)
                return True
    except asyncio.TimeoutError:
        logger.warning("%s: %s timeout", video_id, base_url)
    except Exception as ex:
        logger.warning("%s: %s failed: %s", video_id, base_url, ex)

    for p in (tmp_path, path):
        if os.path.exists(p):
            try:
                os.remove(p)
            except Exception:
                pass
    return False


def _mark_active(path: str) -> None:
    """Playing/playing-hone-wali file ko eviction se bachao."""
    try:
        _active_until[path] = time.time() + ACTIVE_TTL
    except Exception:
        pass


async def _download(video_id: str, mode: str = "audio") -> str | None:
    vid = _clean_id(video_id)
    if not vid:
        return None

    path = _cache_path(vid, mode)
    if _valid_cached(path, mode):
        _mark_active(path)   # FIX: cache-hit bhi protect (playing file)
        return path

    os.makedirs(CACHE_DIR, exist_ok=True)

    # FIX: lock key me MODE bhi — audio+video same vid ab alag locks
    # (pehle ek hi lock = audio download video ko block karti thi)
    lock_key = f"{vid}|{mode}"
    lock = _dl_locks.setdefault(lock_key, asyncio.Lock())
    async with lock:
        if _valid_cached(path, mode):
            _mark_active(path)
            return path

        # FIX: lock-registry prune (unbounded leak) — held nahi wale
        # saf hote hain jab registry badi ho (race sirf duplicate-DL
        # hai, corruption nahi — safe)
        if len(_dl_locks) > 300:
            for k in [k for k, l in _dl_locks.items() if not l.locked()]:
                _dl_locks.pop(k, None)

        devil_url = settings.DEVIL_API_URL
        devil_key = settings.DEVIL_API_KEY
        if devil_url and devil_key:
            if await _download_from_api(devil_url, devil_key, vid, mode):
                logger.info("%s: devil api (%s)", vid, mode)
                _mark_active(path)
                _evict_if_needed()
                return path

        shruti_url = settings.SHRUTI_API_URL
        shruti_key = settings.SHRUTI_API_KEY
        if shruti_url and shruti_key:
            if await _download_from_api(shruti_url, shruti_key, vid, mode):
                logger.info("%s: shruti api (%s)", vid, mode)
                _mark_active(path)
                _evict_if_needed()
                return path

    return None


async def get_audio(video_id: str, mode: str = "audio") -> str | None:
    try:
        return await _download(video_id, mode=mode)
    except Exception:
        logger.exception("get_audio failed: %s", video_id)
        return None


def has_audio(video_id: str, mode: str = "audio") -> bool:
    return _valid_cached(_cache_path(_clean_id(video_id), mode), mode)


def _evict_if_needed() -> None:
    try:
        files = [os.path.join(CACHE_DIR, f)
                 for f in os.listdir(CACHE_DIR)
                 if f.endswith((".mp3", ".mp4"))]
        if len(files) <= CACHE_MAX_FILES:
            return

        # FIX: expired active-marks purge
        now = time.time()
        for p in [p for p, t in _active_until.items() if t < now]:
            _active_until.pop(p, None)

        # FIX 🔴: ACTIVE (playing/recently-served) files SKIP —
        # pehle LRU mtime sort karke playing file delete kar deta
        # thi → mid-song re-download hang
        protected = {p for p, t in _active_until.items() if t >= now}
        files.sort(key=lambda p: os.path.getmtime(p))
        evictable = [p for p in files if p not in protected]
        extra = len(files) - CACHE_MAX_FILES
        for p in evictable[:extra]:
            try:
                os.remove(p)
                _active_until.pop(p, None)
            except Exception:
                pass
        logger.info("music cache evicted %d files", min(extra, len(evictable)))
    except Exception:
        pass
