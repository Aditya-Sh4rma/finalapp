import difflib
import logging
import re

from backend.app.config import settings
from backend.app.utils import utcnow
from backend.app.music import player, rooms

logger = logging.getLogger(__name__)

QUEUE_MAX = max(1, int(settings.MUSIC_QUEUE_MAX))

COMMANDS = ("/play", "/vplay", "/skip", "/pause", "/end",
            "/queue", "/np", "/room", "/help")


# ============================================================
# NATURAL CHAT — Lumine Music normal messages bhi samajhti hai
# ============================================================

def _name_of(room: dict, user: dict) -> str:
    return (room["members"].get(user["id"], {}).get("name")
            or "Listener")


def _clean_text(text: str) -> str:
    s = (text or "").lower().strip()
    s = re.sub(r"@?lumine(\s*music)?", " ", s)
    s = re.sub(r"\s+", " ", s).strip(" .,!?:;~")
    return s


def _fmt_duration(seconds) -> str:
    try:
        total = max(0, int(seconds or 0))
    except (TypeError, ValueError):
        total = 0
    return f"{total // 60}:{total % 60:02d}"


def cmd_help(room: dict) -> None:
    room["last_activity"] = utcnow()
    rooms.lumine_msg(
        room, "help",
        "I'm Lumine, the room DJ. Here is what I can do:\n"
        "/play <song>: play now or add to the queue\n"
        "/vplay <song>: play the video version\n"
        "/skip: skip the current song (host only)\n"
        "/pause: pause or resume (host only)\n"
        "/end: stop playback and clear the queue (host only)\n"
        "/queue: see what is playing and what is next\n"
        "/np: show the current song\n"
        "/room: room code, host and listener count\n"
        "You can also type normally, like: play <song>, queue, pause.")


def cmd_queue(room: dict) -> None:
    room["last_activity"] = utcnow()
    cur = room["current"]
    q = room["queue"]
    lines = []
    if cur:
        kind = "video" if cur.get("mode") == "video" else "audio"
        state = "Paused" if cur.get("paused") else "Playing"
        lines.append(f"{state} ({kind}): {cur['title']} [{_fmt_duration(cur.get('duration'))}]")
    elif room.get("_pending_play"):
        lines.append("A song is still loading. Give me a moment.")
    else:
        lines.append("Nothing is playing right now.")
    if not q:
        lines.append("The queue is empty. Use /play <song> to add a song.")
    else:
        lines.append(f"Up next ({len(q)}):")
        for i, song in enumerate(q[:8], 1):
            lines.append(f"{i}. {song['title']} [{_fmt_duration(song.get('duration'))}]")
        if len(q) > 8:
            lines.append(f"And {len(q) - 8} more.")
    rooms.lumine_msg(room, "queue", "\n".join(lines))


def cmd_now(room: dict) -> None:
    room["last_activity"] = utcnow()
    cur = room["current"]
    if not cur:
        if room.get("_pending_play"):
            rooms.lumine_msg(room, "searching", "Still loading your song. One moment.")
        else:
            rooms.lumine_msg(
                room, "system",
                "Nothing is playing right now. Type play <song> and I will start one.")
        return
    kind = "video" if cur.get("mode") == "video" else "audio"
    state = "Paused" if cur.get("paused") else "Playing"
    who = cur.get("played_by_name")
    note = f"{state} ({kind}): {cur['title']}"
    if who:
        note += f"\nStarted by {who}."
    rooms.lumine_msg(room, "song", note, data={
        "video_id": cur["video_id"],
        "title": cur["title"],
        "duration": cur["duration"],
        "mode": cur.get("mode", "audio"),
        "thumbnail": cur.get("thumbnail"),
    })


def cmd_room(room: dict, user: dict) -> None:
    room["last_activity"] = utcnow()
    host = room["members"].get(room["host_id"], {}).get("name") or "Unknown"
    listeners = len(room["members"])
    is_host = room["host_id"] == user["id"]
    lines = [
        f"Room code: {room['code']}",
        f"Host: {host}",
        f"Listeners: {listeners}",
        "Share the code (or invite from the header) so friends can join.",
    ]
    if is_host:
        lines.append("You are the host. /end stops playback for everyone.")
    rooms.lumine_msg(room, "room", "\n".join(lines))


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
        rooms.lumine_msg(room, "system", "Something went wrong. Try again")


async def handle_chat(room: dict, user: dict, text: str) -> None:
    """Normal (non-slash) chat ke liye friendly intents.

    Sirf clear intents par reply karti hai — random messages par nahi,
    warna chat spam ho jata hai.
    """
    try:
        await _chat_dispatch(room, user, text)
    except Exception:
        logger.exception("chat intent failed")


async def _chat_dispatch(room: dict, user: dict, text: str) -> None:
    raw = (text or "").strip()
    low = raw.lower()
    clean = _clean_text(raw)
    if not clean:
        return

    name = _name_of(room, user)
    addressed = bool(re.search(r"\blumine\b", low))

    # "lumine /play Kesariya" — _clean_text() drops the bot name, so this
    # arrives here without its leading slash. Run it as a real command.
    if clean.startswith("/"):
        await _dispatch(room, user, clean)
        return

    # Greetings and thanks only when the message is actually aimed at Lumine.
    if addressed and re.fullmatch(
            r"(hi+|hello+|hey+|yo|namaste|namaskar|hola|gm|"
            r"good (morning|afternoon|evening|night))", clean):
        rooms.lumine_msg(
            room, "welcome",
            f"Hey {name}. Type play <song> or help to see the commands.")
        return

    if addressed and re.fullmatch(
            r"(thanks|thank you|thx|ty|shukriya|dhanyavad|dhanyavaad)", clean):
        rooms.lumine_msg(room, "welcome", f"Anytime, {name}.")
        return

    # Exact commands work for everyone. Loose phrasings ("kaise", "how do i",
    # "room code") only when the message talks to Lumine, so normal room chat
    # never triggers a bot reply.
    if clean in ("help", "commands", "command", "menu") or (addressed and re.search(
            r"\b(help|kya kar sakti|kya kar sakte|kaise|how do i|how to|"
            r"what can you do)\b", clean)):
        cmd_help(room)
        return

    if clean in ("queue", "playlist", "next up", "q") or (addressed and re.search(
            r"\b(queue|playlist|next up|aage kya|kya bajega)\b", clean)):
        cmd_queue(room)
        return

    if clean in ("now playing", "nowplaying", "np", "current song",
                 "what's playing", "what is playing", "song kya",
                 "kya baj raha", "kya baj raha hai") or (addressed and re.search(
                     r"\b(now playing|what'?s playing|what is playing|current song|"
                     r"kaunsa song|kaun sa song|song kya|kya baj raha)\b", clean)):
        cmd_now(room)
        return

    if clean in ("room", "room info", "room code", "members", "host",
                 "listeners") or (addressed and re.search(
                     r"\b(invite|room code|members|host|listeners|"
                     r"room info|kitne log)\b", clean)):
        cmd_room(room, user)
        return

    # Controls
    if clean in ("skip", "next", "next song", "agla", "agla song",
                 "skip song", "song skip"):
        await cmd_skip(room, user)
        return
    if clean in ("pause", "pause music", "rok do", "roko"):
        if room["current"] and not room["current"].get("paused"):
            await cmd_pause(room, user)
        elif room["current"]:
            rooms.lumine_msg(room, "system", "Already paused. Say resume to continue.")
        else:
            rooms.lumine_msg(room, "system", "Nothing is playing right now.")
        return
    if clean in ("resume", "play music", "continue", "chalu karo", "resume music"):
        if room["current"] and room["current"].get("paused"):
            await cmd_pause(room, user)
        elif room["current"]:
            rooms.lumine_msg(room, "system", "Already playing.")
        else:
            rooms.lumine_msg(room, "system", "Nothing is playing. Type play <song>.")
        return
    if clean in ("stop", "stop music", "end", "band karo", "band kar do"):
        if room["current"] is None and not room["queue"]:
            rooms.lumine_msg(room, "system", "Nothing is playing right now.")
        elif room["host_id"] != user["id"]:
            host = room["members"].get(room["host_id"], {}).get("name") or "the host"
            rooms.lumine_msg(
                room, "system",
                f"Only the host ({host}) can stop playback. Ask them to use /end.")
        else:
            await cmd_end(room, user)
        return

    # "play <song>" / "bajao <song>"
    match = re.match(
        r"^(?:please\s+)?(?:play|bajao|baja do|chalao|chala do|sunao|suna do|put on)\s+(.+)$",
        clean)
    if match:
        query = match.group(1).strip(" \"'")
        if query and query not in ("song", "music", "gana", "koi song"):
            await cmd_play(room, user, query, mode="audio")
            return

    # "<song> bajao" / "<song> play karo"
    match = re.match(
        r"^(.+?)\s+(?:bajao|baja do|chalao|chala do|sunao|suna do|play karo|play)$",
        clean)
    if match:
        query = match.group(1).strip(" \"'")
        if query and query not in ("song", "music", "gana", "koi song", "koi"):
            await cmd_play(room, user, query, mode="audio")
            return

    # Music-related but no song name — only answer when Lumine was asked.
    if addressed and re.search(r"\b(song|gana|music|play|bajao|chalao|sunao)\b", clean):
        rooms.lumine_msg(
            room, "system",
            f"Tell me which song, {name}.\n"
            "Example: play <song name> or /play <song name>")
        return

    # Direct mention but no known intent - give a helpful nudge.
    if addressed:
        rooms.lumine_msg(
            room, "system",
            f"I'm here, {name}. Try play <song>, queue, what's playing, "
            "pause, skip, or help.")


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
    elif cmd in ("/end", "/stop"):
        await cmd_end(room, user)
    elif cmd in ("/queue", "/q"):
        cmd_queue(room)
    elif cmd in ("/np", "/now", "/nowplaying"):
        cmd_now(room)
    elif cmd in ("/room", "/invite", "/members"):
        cmd_room(room, user)
    elif cmd in ("/help", "/commands", "/start"):
        cmd_help(room)
    else:
        match = difflib.get_close_matches(cmd, COMMANDS, n=1, cutoff=0.55)
        hint = f" Did you mean {match[0]}?" if match else ""
        rooms.lumine_msg(
            room, "system",
            f"I don't know {cmd}.{hint}\n"
            "Try /play, /vplay, /skip, /pause, /end or /help for everything.")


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
        rooms.lumine_msg(room, "system", "Something went wrong. Try again")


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
    elif action == "queue":
        cmd_queue(room)
    elif action == "help":
        cmd_help(room)
    elif action == "now":
        cmd_now(room)
    elif action == "room":
        cmd_room(room, user)
    else:
        rooms.lumine_msg(room, "system", f"Unknown action: {action}")


# ============================================================
# COMMAND IMPLEMENTATIONS (dono paths share karte hain)
# ============================================================

async def cmd_play(room: dict, user: dict, query: str, mode: str = "audio") -> None:
    if not query:
        rooms.lumine_msg(
            room, "system",
            "What should I play?\n"
            "Usage: /play <song name> or /vplay <song name>\n"
            "Example: /play <song name>")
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
                         f"Queue is full ({QUEUE_MAX} max). Use /skip to move on")
        return

    status_msg = rooms.lumine_msg(
        room, "searching", f"Searching: {query[:60]}...")

    if will_play_now:
        room["_pending_play"] = True
        try:
            from backend.app.music import downloader
            track = await downloader.search(query)
            if track is None:
                rooms.lumine_edit(
                    room, status_msg["id"], "error",
                    f"I couldn't find a playable track for \"{query[:60]}\".\n"
                    "Try a different spelling, add the singer's name, or send a YouTube link.")
                room["_pending_play"] = False
                if room["current"] is None and room["queue"]:
                    await player.next_song(room)
                return
            track["mode"] = mode
            rooms.lumine_edit(
                room, status_msg["id"], "searching",
                f"Downloading: {track['title']} [{_fmt_duration(track.get('duration'))}]")

            # start_song() ke andar: gen-claim + download + broadcast
            # + preload ho jata hai. Naya contract:
            #   "playing" / "queued" / "dropped" / "failed"
            status = await player.start_song(room, track, uid, uname)

            if status == "failed":
                rooms.lumine_edit(
                    room, status_msg["id"], "error",
                    f"I found \"{track['title']}\" but couldn't download it.\n"
                    "The music service didn't return a playable file. Try another song.")
                # FIX: agar is dauran queue me songs aa gayi hain
                # (dusre users ne /play kiya), toSeedha next par
                # chalo — warna queue hanging reh jati thi (koi
                # current nahi, koi trigger nahi = dead air)
                room["_pending_play"] = False
                if room["queue"]:
                    await player.next_song(room)
                else:
                    rooms.broadcast(room)
                return

            if status == "playing":
                rooms.lumine_edit(
                    room, status_msg["id"], "song",
                    f"Lumine started {track['title']}",
                    data={"video_id": track["video_id"],
                          "title": track["title"],
                          "duration": track["duration"],
                          "mode": mode,
                          "thumbnail": track.get("thumbnail"),
                          "position": 0,
                          "total_queue": len(room["queue"])})
            elif status == "queued":
                rooms.lumine_edit(
                    room, status_msg["id"], "queue",
                    f"Queued: {track['title']}\n"
                    f"{_fmt_duration(track['duration'])}. Added to the queue",
                    data={"video_id": track["video_id"],
                          "title": track["title"],
                          "duration": track["duration"],
                          "mode": mode,
                          "thumbnail": track.get("thumbnail")})
            # "dropped" → /end hua ya room band — koi message nahi
            # (galat "Now playing" broadcast na ho)
        finally:
            room["_pending_play"] = False
        return

    # ---------- QUEUE PATH ----------
    from backend.app.music import downloader
    track = await downloader.search(query)
    if track is None:
        rooms.lumine_edit(
            room, status_msg["id"], "error",
            f"I couldn't find a playable track for \"{query[:60]}\".\n"
            "Try a different spelling, add the singer's name, or send a YouTube link.")
        return

    # FIX: re-check post-search — search ke dauran doosre users
    # queue bhar sakte hain (race se 16+ ho jata tha)
    if len(room["queue"]) >= QUEUE_MAX:
        rooms.lumine_edit(
            room, status_msg["id"], "system",
            f"Queue is full ({QUEUE_MAX} max). Use /skip to move on")
        return

    if room["queue"] and room["queue"][-1].get("video_id") == track["video_id"]:
        rooms.lumine_edit(
            room, status_msg["id"], "system",
            f"{track['title']} is already next in the queue.")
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
    rooms.lumine_edit(
        room, status_msg["id"], "queue",
        f"Lumine queued {track['title']} · {_fmt_duration(track['duration'])}",
        data={"position": pos, "total_queue": pos,
              "video_id": track["video_id"],
              "title": track["title"],
              "duration": track["duration"],
              "mode": mode,
              "thumbnail": track.get("thumbnail")})

    if room["current"] is None and not room.get("_pending_play"):
        await player.next_song(room)
    else:
        player.preload_next(room)


async def cmd_skip(room: dict, user: dict) -> None:
    uid = user["id"]
    uname = room["members"].get(uid, {}).get("name") or "Listener"
    room["last_activity"] = utcnow()

    if room["host_id"] != uid:
        rooms.lumine_msg(room, "system", "Only the host can use /skip.")
        return

    if room["current"] is None:
        # FIX: pending play window me skip — song load ho rahi hai,
        # "Nothing is playing" confusing tha. Clear message do.
        if room.get("_pending_play"):
            rooms.lumine_msg(room, "system",
                             "Next song is still loading. Try again in a moment")
        else:
            rooms.lumine_msg(room, "system", "Nothing is playing right now")
        return

    # queue empty hai to skip = playback end
    if not room["queue"]:
        rooms.lumine_msg(
            room, "end",
            f"Queue is empty. Playback ended (skipped by {uname})")
        await player.stop_all(room)
        return

    await player.next_song(room, skipped=True, skipped_by=uname)


async def cmd_pause(room: dict, user: dict) -> None:
    uid = user["id"]
    uname = room["members"].get(uid, {}).get("name") or "Listener"
    room["last_activity"] = utcnow()

    if room["host_id"] != uid:
        rooms.lumine_msg(room, "system", "Only the host can use /pause.")
        return

    if room["current"] is None:
        if room.get("_pending_play"):
            rooms.lumine_msg(room, "system",
                             "Next song is still loading. Try again in a moment")
        else:
            rooms.lumine_msg(room, "system", "Nothing is playing right now")
        return

    # toggle_pause() khud state broadcast karta hai (paused flag +
    # shifted started_at) — sab clients ka pause icon sahi update hoga
    paused = await player.toggle_pause(room)
    if paused:
        rooms.lumine_msg(
            room, "pause",
            f"Paused by {uname}. Say resume or /pause to continue.")
    else:
        rooms.lumine_msg(
            room, "pause",
            f"Resumed by {uname}. Back to the music.")


async def cmd_end(room: dict, user: dict) -> None:
    uid = user["id"]

    if room["host_id"] != uid:
        host = room["members"].get(room["host_id"], {}).get("name") or "the host"
        rooms.lumine_msg(
            room, "system",
            f"Only the host can stop playback. Ask {host} to use /end.")
        return

    room["last_activity"] = utcnow()
    # stop_all() gen bump karta hai — in-flight /play download
    # complete hone par stale pata chalega aur stray song queue
    # me nahi daalega. Broadcast (current=None, queue=[]) ke saath
    # clients apna audio/video khud rok dete hain.
    await player.stop_all(room)
    rooms.lumine_msg(
        room, "end",
        "Lumine ended the music.")
