import asyncio
import logging
from datetime import timedelta

from backend.app.utils import utcnow
from backend.app.music import rooms

logger = logging.getLogger(__name__)

_song_enders: dict[str, asyncio.Task] = {}   # room_id -> watcher task
_preload_locks: dict[str, asyncio.Lock] = {}


async def start_song(room: dict, track: dict, played_by: int, played_by_name: str) -> bool:
    """Download (or use cache) and start playing a song NOW. Returns success."""
    rid = room["id"]
    stop_watcher(rid)

    from backend.app.music import downloader
    path = await downloader.get_audio(track["video_id"])
    if path is None:
        return False

    room["current"] = {
        "video_id": track["video_id"],
        "title": track["title"],
        "duration": track["duration"],
        "started_at": utcnow(),
        "played_by": played_by,
        "played_by_name": played_by_name,
    }
    room["last_activity"] = utcnow()

    start_watcher(room)
    return True


async def next_song(room: dict, skipped: bool = False, skipped_by: str = "") -> None:
    """Advance to next queued song (or stop if queue empty)."""
    rid = room["id"]
    stop_watcher(rid)

    if skipped and room["current"]:
        cur = room["current"]["title"]
        note = f"⏭ Skipped: {cur}"
        if skipped_by:
            note += f" (by {skipped_by})"
        if room["queue"]:
            nxt = room["queue"][0]["title"]
            note += f"\n🎵 Now playing: {nxt}"
        rooms.lumine_msg(room, "skip", note)

    room["current"] = None

    if not room["queue"]:
        rooms.broadcast(room)
        return

    nxt = room["queue"].pop(0)
    track = {
        "video_id": nxt["video_id"],
        "title": nxt["title"],
        "duration": nxt["duration"],
    }

    from backend.app.music import downloader
    path = await downloader.get_audio(track["video_id"])
    if path is None:
        rooms.lumine_msg(room, "system",
                         f"❌ Download failed for: {track['title']} — skipping to next")
        await next_song(room)
        return

    room["current"] = {
        "video_id": track["video_id"],
        "title": track["title"],
        "duration": track["duration"],
        "started_at": utcnow(),
        "played_by": nxt.get("added_by"),
        "played_by_name": nxt.get("added_by_name", "Unknown"),
    }
    room["last_activity"] = utcnow()

    if not skipped:
        rooms.lumine_msg(
            room, "song",
            f"🎵 Now playing: {track['title']}",
            data={"video_id": track["video_id"],
                  "title": track["title"],
                  "duration": track["duration"],
                  "position": 0,
                  "total_queue": len(room["queue"])})

    start_watcher(room)
    rooms.broadcast(room)
    preload_next(room)


async def stop_all(room: dict) -> None:
    """Stop playback and clear the queue (/end)."""
    stop_watcher(room["id"])
    room["current"] = None
    room["queue"] = []
    room["last_activity"] = utcnow()
    rooms.broadcast(room)


def preload_next(room: dict) -> None:
    """Background-download next queued song so switch is instant."""
    if not room["queue"]:
        return
    rid = room["id"]
    lock = _preload_locks.setdefault(rid, asyncio.Lock())

    async def _go():
        async with lock:
            if not room["queue"]:
                return
            nxt = room["queue"][0]["video_id"]
            try:
                from backend.app.music import downloader
                await downloader.get_audio(nxt)
            except Exception:
                logger.exception("preload failed")

    asyncio.get_event_loop().create_task(_go())


def start_watcher(room: dict) -> None:
    """Spawn background task: fires next_song when current song ends."""
    rid = room["id"]
    stop_watcher(rid)

    cur = room["current"]
    if not cur:
        return

    gen = room["_gen"] + 1
    room["_gen"] = gen

    duration = max(5, cur["duration"])
    remain = duration - (utcnow() - cur["started_at"]).total_seconds()
    if remain <= 0:
        remain = 2

    task = asyncio.get_event_loop().create_task(
        _watch_end(rid, gen, remain))
    _song_enders[rid] = task


def stop_watcher(rid: str) -> None:
    task = _song_enders.pop(rid, None)
    if task and not task.done():
        task.cancel()


async def _watch_end(room_id: str, gen: int, seconds: float) -> None:
    """Sleep until song end, then advance (if still the same song)."""
    try:
        await asyncio.sleep(seconds)
    except asyncio.CancelledError:
        return

    room = rooms.ROOMS.get(room_id)
    if not room or room["_gen"] != gen:
        return
    if not room["current"]:
        return

    try:
        await next_song(room)
    except Exception:
        logger.exception("auto-next failed for %s", room_id)


def serialize_current(room: dict) -> dict | None:
    """Compact current-song block for API responses."""
    cur = room["current"]
    if not cur:
        return None
    return {
        "video_id": cur["video_id"],
        "title": cur["title"],
        "duration": cur["duration"],
        "started_at": cur["started_at"].isoformat(),
        "elapsed": (utcnow() - cur["started_at"]).total_seconds(),
    }
