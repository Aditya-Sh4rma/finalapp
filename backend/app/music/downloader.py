import asyncio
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
SEARCH_CACHE_MAX = 200

# YouTube search uses py-yt-search. It already talks to YouTube over httpx,
# so the app does not need a second hand-written InnerTube client.
YT_TIMEOUT = 20
SEARCH_LIMIT = 8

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
_ready_paths: set[str] = set()
_duration_cache: dict[str, tuple[float, int]] = {}
_http_session: aiohttp.ClientSession | None = None

# WebM/Ogg audio downloads are not playable in iOS/WKWebView. Convert once
# with ffmpeg (off the event loop) and keep the `.mp3` cache path honest.
_TRANSCODE_TIMEOUT = 120
_transcode_sem = asyncio.Semaphore(2)
_transcode_locks: dict[str, asyncio.Lock] = {}
_ffmpeg_missing = False


def _get_http_session() -> aiohttp.ClientSession:
    global _http_session
    if _http_session is None or _http_session.closed:
        conn = aiohttp.TCPConnector(limit=16, ttl_dns_cache=300)
        _http_session = aiohttp.ClientSession(trust_env=True, connector=conn)
    return _http_session


async def close_http() -> None:
    """Close the shared download session during app shutdown."""
    global _http_session
    session = _http_session
    _http_session = None
    if session is not None and not session.closed:
        try:
            await session.close()
        except Exception:
            pass


def _to_seconds(duration) -> int:
    if duration is None:
        return 0
    if isinstance(duration, (int, float)):
        return int(duration) if duration > 0 else 0
    text = str(duration).strip()
    if not text:
        return 0
    # py-yt-search returns "2:53" or "1:02:24". Older versions also
    # returned accessibility labels like "2 minutes, 53 seconds".
    if text.isdigit():
        return int(text)
    match = re.fullmatch(
        r"(?:(\d+)\s*hours?)?\s*(?:(\d+)\s*minutes?)?\s*"
        r"(?:(\d+)\s*seconds?)?", text, re.I)
    if match and any(match.groups()):
        h, m, s = (int(x or 0) for x in match.groups())
        return h * 3600 + m * 60 + s
    parts = text.split(":")
    try:
        nums = [int(p) for p in parts]
    except ValueError:
        return 0
    sec = 0
    for n in nums:
        sec = sec * 60 + n
    return sec


def _extract_video_id(text: str) -> str | None:
    match = re.search(
        r"(?:v=|youtu\.be/|shorts/|embed/|live/)([A-Za-z0-9_-]{11})", text)
    if match:
        return match.group(1)
    if re.fullmatch(r"[A-Za-z0-9_-]{11}", text.strip()):
        return text.strip()
    return None


def _track_from_item(item: dict) -> dict | None:
    if not isinstance(item, dict):
        return None
    vid = str(item.get("id") or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9_-]{11}", vid):
        return None
    dur = _to_seconds(item.get("duration"))
    if dur <= 0 or dur > 1800:
        return None
    title = str(item.get("title") or "Unknown").strip()[:120] or "Unknown"
    thumb = f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
    return {
        "video_id": vid,
        "title": title,
        "duration": dur,
        "thumbnail": thumb,
    }


async def _search_online(q: str) -> list[dict]:
    from py_yt import VideosSearch

    video_id = _extract_video_id(q)
    query = video_id or q
    search = VideosSearch(
        query,
        limit=SEARCH_LIMIT,
        timeout=YT_TIMEOUT,
        with_live=False,
    )
    data = await search.next()
    tracks = []
    for item in (data or {}).get("result") or []:
        track = _track_from_item(item)
        if track:
            tracks.append(track)
    if video_id:
        for track in tracks:
            if track["video_id"] == video_id:
                return [track]
    return tracks


async def search(query: str) -> dict | None:
    q = query.strip()[:100]
    if not q:
        return None

    q_key = q.lower()
    hit = _search_cache.get(q_key)
    if hit and time.time() < hit[0]:
        return dict(hit[1])

    async with _search_lock:
        hit = _search_cache.get(q_key)
        if hit and time.time() < hit[0]:
            return dict(hit[1])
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
                    _search_cache[q_key] = (time.time() + SEARCH_CACHE_TTL, dict(track))
                    return dict(track)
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
            # WebM/Ogg audio is valid on disk but not iOS-playable until it
            # has been transcoded, so do not advertise it as ready yet.
            if mode == "audio" and head[:4] in (b"\x1a\x45\xdf\xa3", b"OggS"):
                _ready_paths.discard(path)
            else:
                _ready_paths.add(path)
            return True
        _ready_paths.discard(path)
        logger.warning("discarding invalid cached media: %s", path)
        try:
            os.remove(path)
        except OSError:
            pass
    except OSError:
        _ready_paths.discard(path)
    return False


def _audio_container(head: bytes) -> str | None:
    if head[:4] == b"\x1a\x45\xdf\xa3":
        return "webm"
    if head[:4] == b"OggS":
        return "ogg"
    return None


def _needs_audio_transcode(path: str) -> bool:
    try:
        with open(path, "rb") as f:
            return _audio_container(f.read(4)) is not None
    except OSError:
        return False


async def _transcode_audio(path: str) -> bool:
    """Convert WebM/Ogg audio to MP3 once, in place.

    Providers sometimes return WebM or Ogg for ``type=audio``. Android
    handles both, iOS does not, so a ``.mp3`` cache path must not imply a
    container the device cannot decode.
    """
    global _ffmpeg_missing
    if _ffmpeg_missing:
        return False

    out = f"{path}.transcode.part"
    proc = None
    try:
        async with _transcode_sem:
            proc = await asyncio.create_subprocess_exec(
                "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                "-i", path,
                "-vn", "-map", "0:a:0?",
                "-c:a", "libmp3lame", "-b:a", "128k",
                "-ar", "44100", "-ac", "2",
                "-f", "mp3", out,
                stdout=asyncio.subprocess.DEVNULL,
                stderr=asyncio.subprocess.PIPE,
            )
            _, err = await asyncio.wait_for(
                proc.communicate(), timeout=_TRANSCODE_TIMEOUT)

        if proc.returncode != 0:
            logger.warning("audio transcode failed: %s (%s)", path,
                           (err or b"").decode("utf-8", "ignore")[:200])
            return False
        if not os.path.exists(out) or os.path.getsize(out) <= 10000:
            return False

        os.replace(out, path)
        logger.info("audio transcoded to mp3: %s", path)
        return True
    except FileNotFoundError:
        _ffmpeg_missing = True
        logger.warning("ffmpeg not installed — WebM/Ogg audio cannot be converted")
        return False
    except asyncio.TimeoutError:
        logger.warning("audio transcode timeout: %s", path)
        if proc is not None:
            try:
                proc.kill()
            except ProcessLookupError:
                pass
        return False
    except Exception:
        logger.exception("audio transcode error: %s", path)
        return False
    finally:
        try:
            if os.path.exists(out):
                os.remove(out)
        except OSError:
            pass


async def _ensure_audio_playable(path: str) -> str | None:
    if not os.path.exists(path):
        return None
    if not _needs_audio_transcode(path):
        return path

    if len(_transcode_locks) > 200:
        for key in [k for k, l in _transcode_locks.items() if not l.locked()]:
            _transcode_locks.pop(key, None)

    lock = _transcode_locks.setdefault(path, asyncio.Lock())
    async with lock:
        if not os.path.exists(path):
            return None
        if not _needs_audio_transcode(path):
            return path
        if await _transcode_audio(path):
            _duration_cache.pop(path, None)
            _ready_paths.add(path)
            return path

    if _ffmpeg_missing:
        # Better to serve WebM (works on Android) than silence everywhere.
        return path

    # Unplayable on iOS — drop it so a retry can fetch/convert a fresh copy.
    try:
        os.remove(path)
    except OSError:
        pass
    _ready_paths.discard(path)
    return None


async def media_duration(path: str) -> int | None:
    """Read the real playable duration from the downloaded file.

    Search metadata can be stale or rounded differently from the audio that
    the download API returns. The progress bar and the auto-next timer must
    use the file's own duration, otherwise a 2:24 song can show a 3:36 line.
    """
    try:
        stat = os.stat(path)
    except OSError:
        return None
    cached = _duration_cache.get(path)
    if cached and cached[0] == stat.st_mtime and cached[1] > 0:
        return cached[1]

    try:
        proc = await asyncio.create_subprocess_exec(
            "ffprobe", "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1",
            path,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )
        out, _ = await asyncio.wait_for(proc.communicate(), timeout=10)
        seconds = int(round(float((out or b"").decode().strip())))
        if seconds > 0:
            _duration_cache[path] = (stat.st_mtime, seconds)
            return seconds
    except (FileNotFoundError, ValueError, asyncio.TimeoutError, OSError):
        logger.debug("ffprobe duration unavailable: %s", path)
    except Exception:
        logger.exception("ffprobe duration failed: %s", path)
    return None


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
        session = _get_http_session()
        async with session.get(
            url, params=params,
            timeout=aiohttp.ClientTimeout(total=DL_TIMEOUT),
        ) as resp:
            if resp.status != 200:
                raise ValueError(f"HTTP {resp.status}")
            size = await _write_stream(resp, tmp_path)
            if size <= 10000:
                raise ValueError(f"download too small ({size} bytes)")

            # FIX 🔴: integrity — magic bytes check
            with open(tmp_path, "rb") as f:
                head = f.read(16)
            if not _looks_like_media(head, mode):
                raise ValueError("invalid media format (not mp3/mp4/webm/ogg)")

            # Convert WebM/Ogg *before* the atomic promote, so the `.mp3`
            # cache path never exposes an iOS-unplayable container. If
            # ffmpeg is unavailable, keep the file (Android can play it).
            if mode == "audio" and _audio_container(head) is not None:
                if not await _transcode_audio(tmp_path) and not _ffmpeg_missing:
                    raise ValueError("audio transcode failed")

            # atomic promote — ab final path pe hamesha valid file
            os.replace(tmp_path, path)
            if mode == "audio" and not await _ensure_audio_playable(path):
                logger.warning("%s: %s audio not iOS-playable after "
                               "conversion", video_id, base_url)
                for p in (tmp_path, path):
                    try:
                        if os.path.exists(p):
                            os.remove(p)
                    except OSError:
                        pass
                return False
            _ready_paths.add(path)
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

    loop = asyncio.get_running_loop()
    path = _cache_path(vid, mode)
    if await loop.run_in_executor(None, _valid_cached, path, mode):
        playable = await _ensure_audio_playable(path) if mode == "audio" else path
        if playable:
            _mark_active(playable)   # FIX: cache-hit bhi protect (playing file)
            return playable

    os.makedirs(CACHE_DIR, exist_ok=True)

    # FIX: lock key me MODE bhi — audio+video same vid ab alag locks
    # (pehle ek hi lock = audio download video ko block karti thi)
    lock_key = f"{vid}|{mode}"
    lock = _dl_locks.setdefault(lock_key, asyncio.Lock())
    async with lock:
        if await loop.run_in_executor(None, _valid_cached, path, mode):
            playable = await _ensure_audio_playable(path) if mode == "audio" else path
            if playable:
                _mark_active(playable)
                return playable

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
                await loop.run_in_executor(None, _evict_if_needed)
                return path

        shruti_url = settings.SHRUTI_API_URL
        shruti_key = settings.SHRUTI_API_KEY
        if shruti_url and shruti_key:
            if await _download_from_api(shruti_url, shruti_key, vid, mode):
                logger.info("%s: shruti api (%s)", vid, mode)
                _mark_active(path)
                await loop.run_in_executor(None, _evict_if_needed)
                return path

    return None


async def get_audio(video_id: str, mode: str = "audio") -> str | None:
    try:
        return await _download(video_id, mode=mode)
    except Exception:
        logger.exception("get_audio failed: %s", video_id)
        return None


def is_ready_mem(video_id: str, mode: str = "audio") -> bool:
    vid = _clean_id(video_id)
    if not vid:
        return False
    return _cache_path(vid, mode) in _ready_paths


async def get_cached_audio(video_id: str, mode: str = "audio") -> str | None:
    vid = _clean_id(video_id)
    if not vid:
        return None
    path = _cache_path(vid, mode)
    loop = asyncio.get_running_loop()
    if await loop.run_in_executor(None, _valid_cached, path, mode):
        playable = await _ensure_audio_playable(path) if mode == "audio" else path
        if playable:
            _mark_active(playable)
            return playable
    return None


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
                _ready_paths.discard(p)
            except Exception:
                pass
        logger.info("music cache evicted %d files", min(extra, len(evictable)))
    except Exception:
        pass
