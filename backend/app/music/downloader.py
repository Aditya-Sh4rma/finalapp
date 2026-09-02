import asyncio
import logging
import os
import re
import time

import aiohttp
from py_yt import VideosSearch

from backend.app.config import settings

logger = logging.getLogger(__name__)

CACHE_DIR = settings.MUSIC_CACHE_DIR
CACHE_MAX_FILES = settings.MUSIC_CACHE_MAX_FILES
SEARCH_CACHE_TTL = 3600

_search_cache: dict[str, tuple] = {}
_search_lock = asyncio.Lock()
_dl_locks: dict[str, asyncio.Lock] = {}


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
            results = await VideosSearch(q, limit=3).next()
            items = (results or {}).get("result") or []
            for data in items:
                dur = _to_seconds(data.get("duration") or "")
                if dur <= 0 or dur > 1800:
                    continue
                track = {
                    "video_id": data.get("id"),
                    "title": (data.get("title") or "Unknown")[:80],
                    "duration": dur,
                    "thumbnail": (data.get("thumbnails") or [{}])[-1]
                                    .get("url", "").split("?")[0],
                }
                if not track["video_id"]:
                    continue
                _search_cache[q] = (time.time() + SEARCH_CACHE_TTL, track)
                return track
            if items:
                data = items[0]
                track = {
                    "video_id": data.get("id"),
                    "title": (data.get("title") or "Unknown")[:80],
                    "duration": max(10, _to_seconds(data.get("duration") or "3:00")),
                    "thumbnail": (data.get("thumbnails") or [{}])[-1]
                                    .get("url", "").split("?")[0],
                }
                if track["video_id"]:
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


async def _download_from_api(base_url: str, api_key: str,
                             video_id: str, timeout: int,
                             mode: str = "audio") -> bool:
    url = f"{base_url.rstrip('/')}/download"
    params = {"url": video_id, "type": mode, "api_key": api_key}
    path = _cache_path(video_id, mode)
    try:
        async with aiohttp.ClientSession() as session:
            async with session.get(
                url, params=params,
                timeout=aiohttp.ClientTimeout(total=timeout),
            ) as resp:
                if resp.status != 200:
                    logger.warning("%s: %s HTTP %s", video_id,
                                   base_url, resp.status)
                    return False
                size = 0
                with open(path, "wb") as f:
                    async for chunk in resp.content.iter_chunked(131072):
                        f.write(chunk)
                        size += len(chunk)
                if size > 10000:
                    return True
    except asyncio.TimeoutError:
        logger.warning("%s: %s timeout", video_id, base_url)
    except Exception as ex:
        logger.warning("%s: %s failed: %s", video_id, base_url, ex)

    if os.path.exists(path):
        try:
            os.remove(path)
        except Exception:
            pass
    return False


async def _download(video_id: str, mode: str = "audio") -> str | None:
    vid = _clean_id(video_id)
    if not vid:
        return None

    path = _cache_path(vid, mode)
    if os.path.exists(path) and os.path.getsize(path) > 10000:
        return path

    os.makedirs(CACHE_DIR, exist_ok=True)

    lock = _dl_locks.setdefault(vid, asyncio.Lock())
    async with lock:
        if os.path.exists(path) and os.path.getsize(path) > 10000:
            return path

        devil_url = settings.DEVIL_API_URL
        devil_key = settings.DEVIL_API_KEY
        if devil_url and devil_key:
            if await _download_from_api(devil_url, devil_key, vid, 300, mode):
                logger.info("%s: devil api (%s)", vid, mode)
                _evict_if_needed()
                return path

        shruti_url = settings.SHRUTI_API_URL
        shruti_key = settings.SHRUTI_API_KEY
        if shruti_url and shruti_key:
            if await _download_from_api(shruti_url, shruti_key, vid, 300, mode):
                logger.info("%s: shruti api (%s)", vid, mode)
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
    path = _cache_path(_clean_id(video_id), mode)
    return os.path.exists(path) and os.path.getsize(path) > 10000


def _evict_if_needed() -> None:
    try:
        files = [os.path.join(CACHE_DIR, f)
                 for f in os.listdir(CACHE_DIR)
                 if f.endswith((".mp3", ".mp4"))]
        if len(files) <= CACHE_MAX_FILES:
            return
        files.sort(key=lambda p: os.path.getmtime(p))
        extra = len(files) - CACHE_MAX_FILES
        for p in files[:extra]:
            try:
                os.remove(p)
            except Exception:
                pass
        logger.info("music cache evicted %d files", extra)
    except Exception:
        pass
