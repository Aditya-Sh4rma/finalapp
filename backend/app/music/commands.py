import logging

from backend.app.utils import ApiError, utcnow
from backend.app.music import player, rooms

logger = logging.getLogger(__name__)


async def handle(room: dict, user: dict, text: str) -> None:
    """Parse a /command from chat and execute it."""
    parts = text.strip().split(maxsplit=1)
    cmd = parts[0].lower()
    arg = parts[1].strip() if len(parts) > 1 else ""

    if cmd == "/play":
        await cmd_play(room, user, arg)
    elif cmd == "/skip":
        await cmd_skip(room, user)
    elif cmd == "/end":
        await cmd_end(room, user)
    elif cmd in ("/help", "/commands"):
        cmd_help(room)
    else:
        rooms.lumine_msg(
            room, "system",
            f"Unknown command: {cmd} — try /play, /skip, /end")


async def cmd_play(room: dict, user: dict, query: str) -> None:
    if not query:
        rooms.lumine_msg(room, "system", "Usage: /play <song name>")
        return

    uid = user["id"]
    uname = room["members"].get(uid, {}).get("name") or "Listener"

    if len(room["queue"]) >= 15:
        rooms.lumine_msg(room, "system", "Queue is full (15 max) — /skip to move on")
        return

    room["last_activity"] = utcnow()

    # if nothing is playing and queue empty -> this song plays NOW
    will_play_now = room["current"] is None and not room["queue"]

    if will_play_now:
        rooms.lumine_msg(room, "searching", f"🔍 Searching: {query[:60]}...")
        rooms.broadcast(room)

        from backend.app.music import downloader
        track = await downloader.search(query)
        if track is None:
            rooms.lumine_msg(room, "system", f"❌ Nothing found for: {query[:60]}")
            return

        ok = await player.start_song(room, track, uid, uname)
        if not ok:
            rooms.lumine_msg(room, "system", "❌ Download failed — try another song")
            return

        rooms.lumine_msg(
            room, "song",
            f"🎵 Now playing: {track['title']}",
            data={"video_id": track["video_id"],
                  "title": track["title"],
                  "duration": track["duration"],
                  "position": 0,
                  "total_queue": len(room["queue"])})
    else:
        # queue it
        rooms.lumine_msg(room, "searching", f"🔍 Searching: {query[:60]}...")
        rooms.broadcast(room)

        from backend.app.music import downloader
        track = await downloader.search(query)
        if track is None:
            rooms.lumine_msg(room, "system", f"❌ Nothing found for: {query[:60]}")
            return

        room["queue"].append({
            "video_id": track["video_id"],
            "title": track["title"],
            "duration": track["duration"],
            "added_by": uid,
            "added_by_name": uname,
        })
        room["last_activity"] = utcnow()

        pos = len(room["queue"])
        rooms.lumine_msg(
            room, "queue",
            f"➕ Added to queue #{pos}: {track['title']}",
            data={"position": pos, "total_queue": pos,
                  "video_id": track["video_id"],
                  "title": track["title"],
                  "duration": track["duration"]})

    # preload next in background
    player.preload_next(room)


async def cmd_skip(room: dict, user: dict) -> None:
    uid = user["id"]
    uname = room["members"].get(uid, {}).get("name") or "Listener"
    room["last_activity"] = utcnow()

    if room["current"] is None:
        rooms.lumine_msg(room, "system", "Nothing is playing right now")
        return

    cur_title = room["current"]["title"]
    await player.next_song(room, skipped=True, skipped_by=uname)


async def cmd_end(room: dict, user: dict) -> None:
    uid = user["id"]
    uname = room["members"].get(uid, {}).get("name") or "Listener"

    # host-only (destructive action)
    if room["host_id"] != uid:
        rooms.lumine_msg(room, "system", "Only the host can use /end")
        return

    room["last_activity"] = utcnow()
    await player.stop_all(room)
    rooms.lumine_msg(room, "end", "⏹ Playback stopped and queue cleared by host")


def cmd_help(room: dict) -> None:
    rooms.lumine_msg(
        room, "system",
        "🎧 Commands:\n"
        "/play <name> — play or queue a song\n"
        "/skip — skip current song\n"
        "/end — stop everything (host only)")
