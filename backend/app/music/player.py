import asyncio
import logging
from datetime import timedelta

from backend.app.utils import utcnow
from backend.app.music import rooms

logger = logging.getLogger(__name__)

_song_enders: dict[str, asyncio.Task] = {}
_preload_locks: dict[str, asyncio.Lock] = {}
_bg_tasks: set = set()
_advancing: dict[str, int] = {}
_advance_task: asyncio.Task | None = None

# transition grace — metadata duration se thoda late fire, taki client
# ka audio naturally khatam ho jaye (song ka last second cut na ho)
_END_GRACE = 1.5


def _spawn(coro) -> asyncio.Task:
    """Background task — reference set me rakhna ZAROORI hai, warna
    GC task ko beech mein maar sakta hai (asyncio docs warning).
    (get_event_loop().create_task bhi deprecated hai — ye sahi hai)"""
    task = asyncio.create_task(coro)
    _bg_tasks.add(task)
    task.add_done_callback(_bg_tasks.discard)
    return task


def cleanup_room(rid: str) -> None:
    """Room destroy hone par player ka internal state saaf karo.
    (rooms.destroy() se call hoga — rooms.py fix mein wire kiya jayega)"""
    stop_watcher(rid)
    _preload_locks.pop(rid, None)
    _advancing.pop(rid, None)


def _still_owner(room: dict, rid: str, gen: int) -> bool:
    """Kya download ke dauran kisi aur ne (skip/end/play/destroy)
    room ka control le liya? gen bump = ownership claim hota hai."""
    if rooms.ROOMS.get(rid) is not room:
        return False          # room hi destroy/gaya
    return room.get("_gen") == gen


async def start_song(room: dict, track: dict, played_by: int,
                     played_by_name: str) -> str:
    """Download (or cache) karke song ABHI chalao.

    Returns:
      "playing" — current ban gaya
      "queued"  — download ke dauran koi aur transition aa gaya,
                  ye song QUEUE me safe hai (kho nahi jayega)
      "dropped" — /end ya destroy hua — bekaar kar diya (sahi hai)
      "failed"  — download fail
    """
    rid = room["id"]

    # ===== P1 FIX: OWNERSHIP CLAIM =====
    # gen bump = is room ke SAARE in-flight transitions stale ab.
    # Pehle: do parallel /play → dono "will_play_now" dekh kar
    # start_song call karte → jo download ME baad mein khatam hoti
    # wo current OVERWRITE kar deti → pehla song SILENTLY LOST
    # ("1st song nahi bajta direct second"). Ab last-wins nahi —
    # stale wala apna song QUEUE me daal deta hai.
    gen = room["_gen"] + 1
    room["_gen"] = gen
    stop_watcher(rid)

    from backend.app.music import downloader
    path = await downloader.get_audio(
        track["video_id"], mode=track.get("mode", "audio"))

    if path is None:
        return "failed"

    actual_duration = await downloader.media_duration(path)
    if actual_duration and actual_duration > 0:
        track["duration"] = actual_duration

    # ===== P1 FIX: STALE CHECK (download ke BAAD) =====
    if not _still_owner(room, rid, gen):
        if rooms.ROOMS.get(rid) is room and (room.get("current") or room["queue"]):
            # skip ne control liya — ye song gawa mat karo, queue me
            room["queue"].append({
                "video_id": track["video_id"],
                "title": track["title"],
                "duration": track["duration"],
                "mode": track.get("mode", "audio"),
                "thumbnail": track.get("thumbnail"),
                "added_by": played_by,
                "added_by_name": played_by_name,
            })
            room["last_activity"] = utcnow()
            rooms.broadcast(room)
            return "queued"
        return "dropped"   # /end hua ya room gaya — drop sahi hai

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
    logger.info("room %s: playing %s (%s)", rid, track["video_id"],
                track["title"][:60])

    start_watcher(room)
    rooms.broadcast(room)
    preload_next(room)
    return "playing"


async def next_song(room: dict, skipped: bool = False,
                    skipped_by: str = "", auto: bool = False) -> None:
    """Advance to the next queued song, with an auto-transition guard.

    ``auto=True`` is used by the end-of-song watcher / client nudge: if a
    transition is already downloading, a second auto call must not pop the
    following queue item. Manual skip/end still interrupt immediately.
    """
    rid = room["id"]
    if auto and _advancing.get(rid):
        return
    _advancing[rid] = _advancing.get(rid, 0) + 1
    try:
        await _next_song(room, skipped=skipped, skipped_by=skipped_by)
    finally:
        left = _advancing.get(rid, 1) - 1
        if left > 0:
            _advancing[rid] = left
        else:
            _advancing.pop(rid, None)


async def _next_song(room: dict, skipped: bool = False,
                     skipped_by: str = "") -> None:
    """Advance to next queued song (or stop if queue empty).

    ===== RACE C FIX (music randomly band hona) =====
    PEHLE: current=None download se PEHLE set hota tha. Download
    300s tak chal sakti thi — us window me koi join/leave hua to
    broadcast current=None sabko bhejta → SAB clients ka music
    BAND + 'Nothing playing' flash + cold restart.
    AB: purana current PLAYING HI REHTA hai jab tak naya ready
    na ho. Transition seamless — clients naye broadcast par switch
    karte hain.
    """
    rid = room["id"]
    stop_watcher(rid)
    gen = room["_gen"] + 1
    room["_gen"] = gen

    if skipped and room["current"]:
        cur = room["current"]["title"]
        note = f"Lumine skipped {cur}"
        if skipped_by:
            note += f" (by {skipped_by})"
        if room["queue"]:
            note += "\nNext up: " + room["queue"][0]["title"]
        rooms.lumine_msg(room, "skip", note)

    # Sirf ye ek legitimate case: queue khatam → sach mein kuch nahi
    # bajega. (Yahan current=None SAHI hai — koi transition nahi.)
    if not room["queue"]:
        room["current"] = None
        if not skipped:
            rooms.lumine_msg(room, "end", "Queue finished. Nothing left to play")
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
    # NOTE: download ke dauran PURANA current chalta rehta hai —
    # current=None NAHI karte (Race C). Skip ka turant feedback
    # chat ka "Skipped:" message deta hai; preload-hit par swap
    # lagbhag instant hota hai.
    path = await downloader.get_audio(
        track["video_id"], mode=track["mode"])
    if path is None:
        rooms.lumine_msg(room, "system",
                         f"Download failed for: {track['title']}. Skipping to next")
        await _next_song(room)   # agla try (recursion — queue finite)
        return

    actual_duration = await downloader.media_duration(path)
    if actual_duration and actual_duration > 0:
        track["duration"] = actual_duration

    # ===== P1 FIX: STALE CHECK (download ke BAAD) =====
    # Download ke dauran skip/end/play/destroy ho gaya?
    if not _still_owner(room, rid, gen):
        if rooms.ROOMS.get(rid) is room and (room.get("current") or room["queue"]):
            # doosra transition jeet gaya — ye track QUEUE me wapas
            # (front pe — order preserve), kho nahi jayega
            room["queue"].insert(0, nxt)
            rooms.broadcast(room)
        return

    prev_id = (room.get("current") or {}).get("video_id")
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
    logger.info("room %s: advance %s -> %s (queue=%d, skipped=%s)",
                rid, prev_id, track["video_id"], len(room["queue"]), skipped)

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
    """Toggle server-side pause. Returns new paused state.

    started_at-shift model rakha hai (mathematically sahi hai —
    elapsed = now - started_at hamesha correct). Frontend ab
    same-URL par re-fetch NAHI karta (audio.js fix) — isliye
    resume par re-buffer/stutter khatam. Sirf smooth seek hota hai.
    """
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
        # RESUME — started_at ko pause-duration aage khiska do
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
    # FIX: gen bump — in-flight start_song/next_song ab stale
    # honge aur apna track queue me daalenge NAHI (queue abhi
    # clear ho raha hai — /end ke BAAD stray song na aaye)
    room["_gen"] += 1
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
            # FIX: room destroy hua to preload mat karo (purana
            # closure dead room ka download karta rehta tha)
            if rooms.ROOMS.get(rid) is not room:
                return
            if not room["queue"]:
                return
            nxt = room["queue"][0]
            try:
                from backend.app.music import downloader
                was_ready = downloader.is_ready_mem(
                    nxt["video_id"], mode=nxt.get("mode", "audio"))
                path = await downloader.get_audio(
                    nxt["video_id"], mode=nxt.get("mode", "audio"))
                if (path and not was_ready
                        and rooms.ROOMS.get(rid) is room
                        and room["queue"]
                        and room["queue"][0].get("video_id") == nxt["video_id"]):
                    rooms.broadcast(room)
            except Exception:
                logger.exception("preload failed")

    _spawn(_go())


def start_watcher(room: dict) -> None:
    """Spawn background task: fires next_song when current song ends."""
    rid = room["id"]
    stop_watcher(rid)

    cur = room["current"]
    if not cur:
        return

    # Watcher apna alag _watch_gen use karta hai — resume par
    # room["_gen"] bump na ho, warna in-flight next_song download
    # cancel ho jata tha.
    tgen = room["_gen"]
    wgen = int(room.get("_watch_gen", 0)) + 1
    room["_watch_gen"] = wgen

    # FIX: duration None/invalid pe crash (max(5, None) TypeError)
    # + safety default. Downloader fix ke baad hamesha valid aata
    # hai — ye pure defensive guard hai.
    dur = cur.get("duration")
    if not isinstance(dur, (int, float)) or dur <= 0:
        dur = 600

    # FIX: +grace — metadata duration se thoda LATE fire, warna
    # client ka audio last 1-2 second bech mein CUT ho jata tha
    duration = max(5, dur) + _END_GRACE

    remain = duration - effective_elapsed(cur)
    if remain <= 0:
        remain = 2

    _song_enders[rid] = _spawn(_watch_end(rid, tgen, wgen, remain))


def effective_elapsed(cur: dict) -> float:
    if cur.get("paused") and cur.get("paused_at"):
        raw = (cur["paused_at"] - cur["started_at"]).total_seconds()
    else:
        raw = (utcnow() - cur["started_at"]).total_seconds()
    return max(0.0, raw)


def stop_watcher(rid: str) -> None:
    task = _song_enders.pop(rid, None)
    if not task or task.done():
        return
    # The end-of-song watcher itself calls next_song(), which calls this.
    # Cancelling the current task here used to kill the transition in the
    # middle: the queued track was already popped, but ``current`` was never
    # updated, so the room stayed stuck on the finished song forever.
    try:
        if task is asyncio.current_task():
            return
    except RuntimeError:
        pass
    task.cancel()


async def _watch_end(room_id: str, gen: int, wgen: int, seconds: float) -> None:
    """Sleep until song end, then advance (if still the same song)."""
    try:
        await asyncio.sleep(seconds)
    except asyncio.CancelledError:
        return

    room = rooms.ROOMS.get(room_id)
    if not room or room["_gen"] != gen or room.get("_watch_gen") != wgen:
        return
    if not room["current"]:
        return

    try:
        await next_song(room, auto=True)
    except Exception:
        logger.exception("auto-next failed for %s", room_id)


async def ensure_advance(room: dict) -> bool:
    """Last-resort auto-next for a song that is overdue but still current."""
    rid = room.get("id")
    cur = room.get("current")
    if not rid or rooms.ROOMS.get(rid) is not room:
        return False
    if not cur or cur.get("paused"):
        return False
    dur = cur.get("duration")
    if not isinstance(dur, (int, float)) or dur <= 0:
        return False
    grace = 2.0 if room.get("queue") else 3.0
    if effective_elapsed(cur) < float(dur) + grace:
        return False
    await next_song(room, auto=True)
    return True


async def advance_after_end(room: dict, video_id: str,
                            started_at: str = "") -> bool:
    """Client nudge: the browser audio element ended for ``video_id``.

    Only advances when that exact song is still current, so a duplicate
    or late ``ended`` event can never skip the following song. The same
    video can be queued twice, so ``started_at`` pins the exact play.
    """
    cur = room.get("current")
    if not cur or cur.get("video_id") != video_id or cur.get("paused"):
        logger.debug("advance ignored for %s: current=%s", video_id,
                     cur and cur.get("video_id"))
        return False
    if started_at and cur["started_at"].isoformat() != started_at:
        logger.debug("advance ignored for %s: started_at mismatch", video_id)
        return False
    dur = cur.get("duration")
    if isinstance(dur, (int, float)) and dur > 0:
        if effective_elapsed(cur) < max(0.0, float(dur) - 4.0):
            logger.debug("advance ignored for %s: too early (elapsed=%.1f dur=%s)",
                         video_id, effective_elapsed(cur), dur)
            return False
    if not room.get("queue"):
        return False
    if rooms.ROOMS.get(room["id"]) is not room:
        return False
    await next_song(room, auto=True)
    return True


async def _advance_loop() -> None:
    while True:
        try:
            await asyncio.sleep(5)
            for room in list(rooms.ROOMS.values()):
                cur = room.get("current")
                if not cur or cur.get("paused"):
                    continue
                dur = cur.get("duration")
                if not isinstance(dur, (int, float)) or dur <= 0:
                    continue
                grace = 2.0 if room.get("queue") else 3.0
                if effective_elapsed(cur) < float(dur) + grace:
                    continue
                _spawn(ensure_advance(room))
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("music advance watchdog error")


def start_advance_watchdog() -> asyncio.Task:
    global _advance_task
    if _advance_task is None or _advance_task.done():
        _advance_task = asyncio.create_task(_advance_loop())
    return _advance_task


def serialize_current(room: dict) -> dict | None:
    """Compact current-song block (helper — rooms.serialize apna
    inline version use karta hai, ye compatibility ke liye hai)."""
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
