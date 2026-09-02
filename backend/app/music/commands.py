import logging

from backend.app.utils import utcnow
from backend.app.music import player, rooms

logger = logging.getLogger(__name__)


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
# FIX: user ka koi message chat me NAHI jaata — sirf Lumine
# Music announce karta hai ki kya hua. Buttons ab chat ko
# pollute nahi karte.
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

    if len(room["queue"]) >= 15:
        rooms.lumine_msg(room, "system",
                         "Queue is full (15 max) — /skip to move on")
        return

    room["last_activity"] = utcnow()

    # nothing playing and queue empty -> play NOW
    will_play_now = room["current"] is None and not room["queue"]

    rooms.lumine_msg(room, "searching", f"Searching: {query[:60]}...")

    from backend.app.music import downloader
    track = await downloader.search(query)
    if track is None:
        rooms.lumine_msg(room, "system",
                         f"Nothing found for: {query[:60]}")
        return

    if will_play_now:
        track["mode"] = mode
        # start_song() ke andar hi state broadcast + preload ho jata hai
        ok = await player.start_song(room, track, uid, uname)
        if not ok:
            rooms.lumine_msg(room, "system",
                             "Download failed — try another song")
            rooms.broadcast(room)
            return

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
    else:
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

        # FIX: queue me add hone pe pure state broadcast — pehle sirf
        # lumine chat event jaata tha, queue strip sab clients pe update
        # nahi hoti thi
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
        rooms.lumine_msg(room, "system", "Nothing is playing right now")
        return

    # FIX: queue empty hai to skip = playback end + Lumine batata hai
    # "queue me koi song nahi hai, end ho gaya"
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
        rooms.lumine_msg(room, "system", "Nothing is playing right now")
        return

    # toggle_pause() khud state broadcast karta hai (paused flag + naya
    # elapsed) — isliye sab clients ka pause icon sahi update hoga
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
    # stop_all() broadcast karta hai (current=None, queue=[]) —
    # clients apna audio/video khud rok dete hain
    await player.stop_all(room)
    rooms.lumine_msg(room, "end", "Playback stopped and queue cleared by host")


def cmd_help(room: dict) -> None:
    rooms.lumine_msg(
        room, "system",
        "Commands:\n"
        "/play <name> — play or queue audio\n"
        "/vplay <name> — play or queue video\n"
        "/skip — skip current song\n"
        "/pause — pause or resume (everyone)\n"
        "/end — stop everything (host only)")
