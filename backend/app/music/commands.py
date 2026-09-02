import logging

from backend.app.utils import utcnow
from backend.app.music import player, rooms

logger = logging.getLogger(__name__)


async def handle(room: dict, user: dict, text: str) -> None:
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


async def cmd_play(room: dict, user: dict, query: str, mode: str = "audio") -> None:
    if not query:
        rooms.lumine_msg(room, "system",
                         "Usage: /play <song> or /vplay <song>")
        return

    uid = user["id"]
    uname = room["members"].get(uid, {}).get("name") or "Listener"

    if len(room["queue"]) >= 15:
        rooms.lumine_msg(room, "system",
                         "Queue is full (15 max)")
        return

    room["last_activity"] = utcnow()

    will_play_now = room["current"] is None and not room["queue"]

    if will_play_now:
        rooms.lumine_msg(room, "searching", f"Searching: {query[:60]}...")
        rooms.broadcast(room)

        from backend.app.music import downloader
        track = await downloader.search(query)
        if track is None:
            rooms.lumine_msg(room, "system",
                             f"Nothing found for: {query[:60]}")
            return

        track["mode"] = mode
        ok = await player.start_song(room, track, uid, uname)
        if not ok:
            rooms.lumine_msg(room, "system",
                             "Download failed — try another song")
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
        rooms.lumine_msg(room, "searching", f"Searching: {query[:60]}...")
        rooms.broadcast(room)

        from backend.app.music import downloader
        track = await downloader.search(query)
        if track is None:
            rooms.lumine_msg(room, "system",
                             f"Nothing found for: {query[:60]}")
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
        if not room["queue"]:
            rooms.lumine_msg(room, "system",
                             "Nothing is playing and the queue is empty")
        else:
            rooms.lumine_msg(room, "system", "Nothing is playing right now")
        return

    cur_title = room["current"]["title"]

    if not room["queue"]:
        await player.stop_current(room)
        rooms.lumine_msg(
            room, "skip",
            f"Skipped: {cur_title} — Queue is empty, nothing next")
        return

    await player.next_song(room, skipped=True, skipped_by=uname)


async def cmd_pause(room: dict, user: dict) -> None:
    uid = user["id"]
    uname = room["members"].get(uid, {}).get("name") or "Listener"
    room["last_activity"] = utcnow()

    if room["current"] is None:
        rooms.lumine_msg(room, "system", "Nothing is playing right now")
        return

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

    had_current = room["current"] is not None
    had_queue = len(room["queue"]) > 0

    room["last_activity"] = utcnow()
    await player.stop_all(room)

    if not had_current and not had_queue:
        rooms.lumine_msg(room, "system", "Nothing to stop — already empty")
    else:
        rooms.lumine_msg(room, "end",
                         "Playback stopped and queue cleared")


def cmd_help(room: dict) -> None:
    rooms.lumine_msg(
        room, "system",
        "Commands:\n"
        "/play <name> — play or queue audio\n"
        "/vplay <name> — play or queue video\n"
        "/skip — skip current song\n"
        "/pause — pause or resume (everyone)\n"
        "/end — stop everything (host only)")
