import logging

from backend.app.utils import utcnow
from backend.app.music import player, rooms

logger = logging.getLogger(__name__)

QUEUE_MAX = 15


# ============================================================
# TEXT COMMANDS — chat me user type karta hai ("/skip" etc.)
# User ka message chat me dikhta hai + Lumine Music announce karta hai
# ============================================================

async def handle(room: dict, user: dict, text: str) -> None:
    # Background (_spawn) me chalta hai — exception pe crash na ho
    try:
        await _dispatch(room, user, text)
    except Exception:
        logger.exception("command failed")
        rooms.lumine_msg(room, "system", "Something went wrong — try again")


async def _dispatch(room: dict, user: dict, text: str) -> None:
    parts = text.strip().split(maxsplit=1)
    cmd = parts[0].lower()
    arg = parts[1].strip() if len(parts) > 1 else ""

    if cmd == "/play":
        await cmd_play(room, user, arg, mode="audio")
    elif cmd == "/vplay":
        await cmd_play(room, user, arg, mode="video")
    elif cmd == "/skip":
        await cmd_skip(room, user)
    elif cmd == "/pause":
        await cmd_pause(room, user)
    elif cmd == "/end":
        await cmd_end(room, user)
    elif cmd in ("/help", "/commands"):
        cmd_help(room)
    else:
        rooms.lumine_msg(
            room, "system",
            f"Unknown command: {cmd} — try /play, /vplay, /skip, /pause, /end")


# ============================================================
# BUTTON ACTIONS — room screen ke buttons (skip/pause/end)
# User ka koi message chat me NAHI jaata — sirf Lumine Music
# announce karta hai ki kya hua.
# ============================================================

async def handle_action(room: dict, user: dict, action: str, query: str = "") -> None:
    try:
        await _dispatch_action(room, user, action, query)
    except Exception:
        logger.exception("action failed")
        rooms.lumine_msg(room, "system", "Something went wrong — try again")


async def _dispatch_action(room: dict, user: dict, action: str, query: str = "") -> None:
    action = (action or "").strip().lower()
    if action == "skip":
        await cmd_skip(room, user)
    elif action == "pause":
        await cmd_pause(room, user)
    elif action == "end":
        await cmd_end(room, user)
    elif action == "play":
        await cmd_play(room, user, query, mode="audio")
    elif action == "vplay":
        await cmd_play(room, user, query, mode="video")
    else:
        rooms.lumine_msg(room, "system", f"Unknown action: {action}")


# ============================================================
# COMMAND IMPLEMENTATIONS (dono paths share karte hain)
# ============================================================

async def cmd_play(room: dict, user: dict, query: str, mode: str = "audio") -> None:
    if not query:
        rooms.lumine_msg(room, "system",
                         "Usage: /play <song> or /vplay <song>")
        return

    uid = user["id"]
    uname = room["members"].get(uid, {}).get("name") or "Listener"

    room["last_activity"] = utcnow()

    # ============================================================
    # P1 FIX 🔴 — FIFO ORDER (_pending_play flag)
    # ============================================================
    # PEHLE: kuch nahi baj raha tha + do /play turant-turat aaye
    # (A, B) → dono "will_play_now=True" dekh kar start_song call
    # karte → jo download BAAD mein complete hoti wo current
    # OVERWRITE kar deti → "dusra song pehle baj jata / pehla
    # queue me chala jata / kabhi pehla bajta hi nahi".
    #
    # AB: jab ek play-now in-flight hai (search + download),
    # room["_pending_play"]=True set rehta hai. Isi window me
    # aane wala agla /play seedha QUEUE path leta hai.
    # Matlab: PEHLA wala bajta hai, DUSRA queue me — FIFO order
    # hamesha guaranteed.
    #
    # Race-free hai kyunki pending-check aur pending-set ke beech
    # koi await nahi (asyncio single-threaded cooperative hai).
    pending = room.get("_pending_play", False)
    will_play_now = (room["current"] is None and not room["queue"]
                     and not pending)

    # queue-full ka pehla check sirf queue path ke liye hai
    if not will_play_now and len(room["queue"]) >= QUEUE_MAX:
        rooms.lumine_msg(room, "system",
                         f"Queue is full ({QUEUE_MAX} max) — /skip to move on")
        return

    rooms.lumine_msg(room, "searching", f"Searching: {query[:60]}...")

    if will_play_now:
        room["_pending_play"] = True
        try:
            from backend.app.music import downloader
            track = await downloader.search(query)
            if track is None:
                rooms.lumine_msg(room, "system",
                                 f"Nothing found for: {query[:60]}")
                return
            track["mode"] = mode

            # start_song() ke andar: gen-claim + download + broadcast
            # + preload ho jata hai. Naya contract:
            #   "playing" / "queued" / "dropped" / "failed"
            status = await player.start_song(room, track, uid, uname)

            if status == "failed":
                rooms.lumine_msg(room, "system",
                                 f"Download failed for: {track['title']} — trying next")
                # FIX: agar is dauran queue me songs aa gayi hain
                # (dusre users ne /play kiya), toSeedha next par
                # chalo — warna queue hanging reh jati thi (koi
                # current nahi, koi trigger nahi = dead air)
                if room["queue"]:
                    await player.next_song(room)
                else:
                    rooms.broadcast(room)
                return

            if status == "playing":
                kind = "video" if mode == "video" else "audio"
                rooms.lumine_msg(
                    room, "song",
                    f"Now playing ({kind}): {track['title']}",
                    data={"video_id": track["video_id"],
                          "title": track["title"],
                          "duration": track["duration"],
                          "mode": mode,
                          "thumbnail": track.get("thumbnail"),
                          "position": 0,
                          "total_queue": len(room["queue"])})
            # "queued" → start_song ne khud "Queued: ..." bhej diya
            # "dropped" → /end hua ya room band — koi message nahi
            # (galat "Now playing" broadcast na ho)
        finally:
            room["_pending_play"] = False
        return

    # ---------- QUEUE PATH ----------
    from backend.app.music import downloader
    track = await downloader.search(query)
    if track is None:
        rooms.lumine_msg(room, "system",
                         f"Nothing found for: {query[:60]}")
        return

    # FIX: re-check post-search — search ke dauran doosre users
    # queue bhar sakte hain (race se 16+ ho jata tha)
    if len(room["queue"]) >= QUEUE_MAX:
        rooms.lumine_msg(room, "system",
                         f"Queue is full ({QUEUE_MAX} max) — /skip to move on")
        return

    room["queue"].append({
        "video_id": track["video_id"],
        "title": track["title"],
        "duration": track["duration"],
        "mode": mode,
        "thumbnail": track.get("thumbnail"),
        "added_by": uid,
        "added_by_name": uname,
    })
    room["last_activity"] = utcnow()

    # queue me add hone pe pure state broadcast — queue strip sab
    # clients pe update ho (purana bug: sirf chat event jaata tha)
    rooms.broadcast(room)

    pos = len(room["queue"])
    rooms.lumine_msg(
        room, "queue",
        f"Added to queue #{pos}: {track['title']}",
        data={"position": pos, "total_queue": pos,
              "video_id": track["video_id"],
              "title": track["title"],
              "duration": track["duration"],
              "mode": mode,
              "thumbnail": track.get("thumbnail")})

    player.preload_next(room)


async def cmd_skip(room: dict, user: dict) -> None:
    uid = user["id"]
    uname = room["members"].get(uid, {}).get("name") or "Listener"
    room["last_activity"] = utcnow()

    if room["current"] is None:
        # FIX: pending play window me skip — song load ho rahi hai,
        # "Nothing is playing" confusing tha. Clear message do.
        if room.get("_pending_play"):
            rooms.lumine_msg(room, "system",
                             "Next song is still loading — try again in a moment")
        else:
            rooms.lumine_msg(room, "system", "Nothing is playing right now")
        return

    # queue empty hai to skip = playback end
    if not room["queue"]:
        rooms.lumine_msg(
            room, "end",
            f"Queue is empty — playback ended (skipped by {uname})")
        await player.stop_all(room)
        return

    await player.next_song(room, skipped=True, skipped_by=uname)


async def cmd_pause(room: dict, user: dict) -> None:
    uid = user["id"]
    uname = room["members"].get(uid, {}).get("name") or "Listener"
    room["last_activity"] = utcnow()

    if room["current"] is None:
        if room.get("_pending_play"):
            rooms.lumine_msg(room, "system",
                             "Next song is still loading — try again in a moment")
        else:
            rooms.lumine_msg(room, "system", "Nothing is playing right now")
        return

    # toggle_pause() khud state broadcast karta hai (paused flag +
    # shifted started_at) — sab clients ka pause icon sahi update hoga
    paused = await player.toggle_pause(room)
    if paused:
        rooms.lumine_msg(room, "pause", f"Paused by {uname}")
    else:
        rooms.lumine_msg(room, "pause", f"Resumed by {uname}")


async def cmd_end(room: dict, user: dict) -> None:
    uid = user["id"]

    if room["host_id"] != uid:
        rooms.lumine_msg(room, "system", "Only the host can use /end")
        return

    room["last_activity"] = utcnow()
    # stop_all() gen bump karta hai — in-flight /play download
    # complete hone par stale pata chalega aur stray song queue
    # me nahi daalega. Broadcast (current=None, queue=[]) ke saath
    # clients apna audio/video khud rok dete hain.
    await player.stop_all(room)
    rooms.lumine_msg(room, "end", "Playback stopped and queue cleared by host")


def cmd_help(room: dict) -> None:
    room["last_activity"] = utcnow()   # FIX: help bhi activity hai —
                                       # sweeper room na maare
    rooms.lumine_msg(
        room, "system",
        "Commands:\n"
        "/play <name> — play or queue audio\n"
        "/vplay <name> — play or queue video\n"
        "/skip — skip current song\n"
        "/pause — pause or resume (everyone)\n"
        "/end — stop everything (host only)")
