import asyncio
import logging
from datetime import timedelta

from backend.app.utils import utcnow
from backend.app.music import rooms

logger = logging.getLogger(__name__)

_song_enders: dict[str, asyncio.Task] = {}
_preload_locks: dict[str, asyncio.Lock] = {}


async def start_song(room: dict, track: dict, played_by: int, played_by_name: str) -> bool:
    """Download (or use cache) and start playing a song NOW. Returns success."""
    rid = room["id"]
    stop_watcher(rid)

    from backend.app.music import downloader
    path = await downloader.get_audio(
        track["video_id"], mode=track.get("mode", "audio"))
    if path is None:
        return False

    room["current"] = {
        "video_id": track["video_id"],
        "title": track["title"],
        "duration": track["duration"],
        "mode": track.get("mode", "audio"),
        "thumbnail": track.get("thumbnail"),
        "started_at": utcnow(),
        "paused": False,
        "paused_at": None,
        "total_paused": 0.0,
        "played_by": played_by,
        "played_by_name": played_by_name,
    }
    room["last_activity"] = utcnow()

    start_watcher(room)
    # FIX: pehle yahan broadcast tha hi nahi — /play se seedha
    # song start hone pe clients ko state kabhi nahi pahunchta tha
    # (sirf pause/resume karne pe pahunchta tha). Ab turant broadcast.
    rooms.broadcast(room)
    preload_next(room)
    return True


async def next_song(room: dict, skipped: bool = False, skipped_by: str = "") -> None:
    """Advance to next queued song (or stop if queue empty)."""
    rid = room["id"]
    stop_watcher(rid)

    if skipped and room["current"]:
        cur = room["current"]["title"]
        note = f"Skipped: {cur}"
        if skipped_by:
            note += f" (by {skipped_by})"
        if room["queue"]:
            note += "\nNext up: " + room["queue"][0]["title"]
        rooms.lumine_msg(room, "skip", note)

    room["current"] = None

    if not room["queue"]:
        if not skipped:
            # natural end — queue khatam, sabko pata chale
            rooms.lumine_msg(room, "end", "Queue finished — nothing left to play")
        rooms.broadcast(room)
        return

    nxt = room["queue"].pop(0)
    track = {
        "video_id": nxt["video_id"],
        "title": nxt["title"],
        "duration": nxt["duration"],
        "mode": nxt.get("mode", "audio"),
        "thumbnail": nxt.get("thumbnail"),
    }

    from backend.app.music import downloader
    path = await downloader.get_audio(
        track["video_id"], mode=track["mode"])
    if path is None:
        rooms.lumine_msg(room, "system",
                         f"Download failed for: {track['title']} — skipping to next")
        await next_song(room)
        return

    room["current"] = {
        "video_id": track["video_id"],
        "title": track["title"],
        "duration": track["duration"],
        "mode": track["mode"],
        "thumbnail": track.get("thumbnail"),
        "started_at": utcnow(),
        "paused": False,
        "paused_at": None,
        "total_paused": 0.0,
        "played_by": nxt.get("added_by"),
        "played_by_name": nxt.get("added_by_name", "Unknown"),
    }
    room["last_activity"] = utcnow()

    if not skipped:
        kind = "video" if track["mode"] == "video" else "audio"
        rooms.lumine_msg(
            room, "song",
            f"Now playing ({kind}): {track['title']}",
            data={"video_id": track["video_id"],
                  "title": track["title"],
                  "duration": track["duration"],
                  "mode": track["mode"],
                  "thumbnail": track.get("thumbnail"),
                  "position": 0,
                  "total_queue": len(room["queue"])})

    start_watcher(room)
    rooms.broadcast(room)
    preload_next(room)


async def toggle_pause(room: dict) -> bool:
    """Toggle server-side pause. Returns new paused state."""
    cur = room["current"]
    if not cur:
        return False

    rid = room["id"]

    if not cur.get("paused"):
        # PAUSE
        cur["paused"] = True
        cur["paused_at"] = utcnow()
        stop_watcher(rid)
    else:
        if cur.get("paused_at"):
            paused_secs = (utcnow() - cur["paused_at"]).total_seconds()
            cur["started_at"] = cur["started_at"] + timedelta(seconds=paused_secs)
            cur["total_paused"] = cur.get("total_paused", 0.0) + paused_secs
        cur["paused"] = False
        cur["paused_at"] = None
        start_watcher(room)

    room["last_activity"] = utcnow()
    rooms.broadcast(room)
    return bool(cur["paused"])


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
            nxt = room["queue"][0]
            try:
                from backend.app.music import downloader
                await downloader.get_audio(
                    nxt["video_id"], mode=nxt.get("mode", "audio"))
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
    remain = duration - effective_elapsed(cur)
    if remain <= 0:
        remain = 2

    task = asyncio.get_event_loop().create_task(
        _watch_end(rid, gen, remain))
    _song_enders[rid] = task


def effective_elapsed(cur: dict) -> float:
    if cur.get("paused") and cur.get("paused_at"):
        raw = (cur["paused_at"] - cur["started_at"]).total_seconds()
    else:
        raw = (utcnow() - cur["started_at"]).total_seconds()
    return max(0.0, raw)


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
        "mode": cur.get("mode", "audio"),
        "thumbnail": cur.get("thumbnail"),
        "started_at": cur["started_at"].isoformat(),
        "paused": bool(cur.get("paused")),
        "elapsed": effective_elapsed(cur),
    }
