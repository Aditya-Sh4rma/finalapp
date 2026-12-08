import asyncio
import logging
import random
import string
import time
from collections import deque

from backend.app.config import settings
from backend.app.utils import ApiError, clean_username, utcnow

logger = logging.getLogger(__name__)

MAX_ROOMS = settings.MUSIC_MAX_ROOMS
MAX_MEMBERS = settings.MUSIC_ROOM_MAX_MEMBERS
IDLE_TTL = settings.MUSIC_ROOM_IDLE_TTL
CHAT_MAX = 200
LUMINE_ID = 0
LUMINE_NAME = "Lumine"
GRACE_TTL = 180.0
GRACE_TTL_PLAYING = 900.0
INVITE_MAX = 20

ROOMS: dict[str, dict] = {}
CONNS: dict[str, dict[int, set]] = {}
_sweeper: asyncio.Task | None = None
_bg_tasks: set = set()
_chat_rate: dict[tuple[str, int], deque] = {}


class RoomError(ApiError):
    pass


def _spawn(coro) -> asyncio.Task:
    task = asyncio.create_task(coro)
    _bg_tasks.add(task)
    task.add_done_callback(_bg_tasks.discard)
    return task


def _code() -> str:
    for _ in range(50):
        c = "".join(random.choices(string.ascii_uppercase + string.digits, k=5))
        if not any(r["code"] == c for r in ROOMS.values()):
            return c
    return "".join(random.choices(string.ascii_uppercase + string.digits, k=6))


def _default_name(host: dict) -> str:
    base = (clean_username(host.get("first_name"), host.get("id"))
            or "").strip()
    return (f"{base}'s Room" if base else "Music Room")[:40]


def _new_room(rid: str, host: dict, name: str | None,
              visibility: str = "private",
              group_chat_id: int | None = None) -> dict:
    return {
        "id": rid,
        "code": _code(),
        "name": (name or "").strip()[:40] or _default_name(host),
        "host_id": host["id"],
        "visibility": ("private"
                       if str(visibility or "").strip().lower() == "private"
                       else "public"),
        # Telegram group that started this room. Kept in memory alongside the
        # room: once the room is gone a new /play in the group creates a new
        # one. Group messages never touch the queue after this point.
        "group_chat_id": group_chat_id,
        "invites": {},
        "members": {},
        "queue": [],
        "current": None,
        "chat": deque(maxlen=CHAT_MAX),
        "created_at": utcnow(),
        "last_activity": utcnow(),
        "_gen": 0,
        "_pending_play": False,
        # Monotonic message id — frontend isi se dedupe karta hai.
        # Pehle sirf timestamp tha; same millisecond ke do Lumine
        # messages ek doosre ko drop kar dete the.
        "_msg_seq": 0,
    }


def find_room_of(user_id: int) -> dict | None:
    for r in ROOMS.values():
        if user_id in r["members"] or r["host_id"] == user_id:
            return r
    return None


def find_group_room(chat_id: int) -> dict | None:
    """Live room started from this Telegram group, if any."""
    for r in ROOMS.values():
        if r.get("group_chat_id") == chat_id and len(r["members"]) > 0:
            return r
    return None


def get(room_id: str) -> dict:
    room = ROOMS.get(room_id)
    if not room:
        raise RoomError(404, "ROOM_NOT_FOUND", "This room no longer exists")
    return room


def get_by_code(code: str) -> dict | None:
    code = (code or "").strip().upper()
    for r in ROOMS.values():
        if r["code"] == code:
            return r
    return None


def _member(user: dict) -> dict:
    return {
        "id": user["id"],
        "name": (clean_username(user["first_name"], user["id"])
                 or f"Player {user['id']}"),
        "connected": False,
        "last_seen": utcnow(),
    }


async def create(host: dict, name: str | None = None,
                 visibility: str = "private",
                 group_chat_id: int | None = None) -> dict:
    if group_chat_id is not None:
        existing = find_group_room(group_chat_id)
        if existing is not None:
            return existing
    live = [r for r in ROOMS.values() if len(r["members"]) > 0]
    if len(live) >= MAX_ROOMS:
        raise RoomError(503, "ROOMS_BUSY", "Too many rooms right now, try again soon")
    for r in ROOMS.values():
        if r["host_id"] == host["id"] and len(r["members"]) > 0:
            if group_chat_id is not None:
                if r.get("group_chat_id") not in (None, group_chat_id):
                    raise RoomError(
                        409, "ALREADY_HOSTING",
                        "You already have a room in another group.")
                if r.get("current") or r.get("queue"):
                    raise RoomError(
                        409, "ALREADY_HOSTING",
                        "You already have a music room playing. End it before "
                        "starting a group room.")
                # Empty room from the lobby can become this group's room.
                r["group_chat_id"] = group_chat_id
                r["visibility"] = "public"
            return r
    for r in list(ROOMS.values()):
        if host["id"] in r["members"]:
            await _leave(r, host["id"])
    rid = f"mr{random.randint(10**11, 10**12 - 1)}"
    room = _new_room(rid, host, name, visibility, group_chat_id)
    room["members"][host["id"]] = _member(host)
    ROOMS[rid] = room
    return room


async def invite(room: dict, inviter_id: int, user_ids: list[int]) -> list[int]:
    if inviter_id not in room["members"]:
        raise RoomError(403, "NOT_IN_ROOM", "You are not in this room")
    added = []
    invites = room.setdefault("invites", {})
    for raw in (user_ids or [])[:INVITE_MAX]:
        try:
            uid = int(raw)
        except (TypeError, ValueError):
            continue
        if uid == inviter_id or uid in room["members"] or uid in invites:
            continue
        invites[uid] = {"invited_at": utcnow().isoformat()}
        added.append(uid)
    if added:
        from backend.app.services.harem import create_notification
        from backend.app.services import bot_notify
        host_name = room["members"].get(inviter_id, {}).get("name") or "A listener"
        room_name = room.get("name") or "Music Room"
        for uid in added:
            try:
                await create_notification(
                    uid, "music_invite",
                    f"{host_name} invited you to a music room",
                    room_name,
                    {"room_id": room["id"], "code": room["code"]},
                )
            except Exception:
                logger.exception("music invite notification failed")
            # Personal bot DM with Join / Decline buttons. Fire-and-forget so
            # a slow Telegram call never delays the invite request.
            _spawn(bot_notify.notify_music_invite(
                uid, host_name, room_name, room["id"], room["code"]))
    return added


async def _clear_invite(room_id: str, user_id: int) -> None:
    """Accepted/declined invite ka in-app notification hata do."""
    try:
        from backend.app.services.harem import clear_music_invites
        await clear_music_invites(user_id, room_id)
    except Exception:
        logger.exception("clear music invite notification failed")


async def decline_invite(room_id: str, user_id: int) -> bool:
    room = ROOMS.get(room_id)
    removed = False
    if room is not None:
        removed = room.setdefault("invites", {}).pop(user_id, None) is not None
    await _clear_invite(room_id, user_id)
    return removed


def list_my_rooms(viewer_id: int) -> dict:
    """Rooms the viewer created or joined.

    This is intentionally membership-only: no public directory and no
    invited-but-not-joined rooms. Unrelated rooms are never returned.
    """
    items = []
    for room in ROOMS.values():
        members = room["members"]
        if viewer_id not in members:
            continue
        cur = room.get("current") or {}
        items.append({
            "room_id": room["id"],
            "room_name": room.get("name", "Music Room"),
            "host_id": room["host_id"],
            "listeners": len(members),
            "online": sum(1 for m in members.values() if m.get("connected")),
            "now_playing": cur.get("title"),
            "paused": bool(cur.get("paused")),
            "is_member": True,
            "is_host": room["host_id"] == viewer_id,
            "created_at": room["created_at"].isoformat(),
        })
    items.sort(key=lambda r: r["created_at"], reverse=True)
    return {"items": items, "total": len(items)}


async def join_room(room_id: str, user: dict) -> dict:
    room = get(room_id)
    if user["id"] in room["members"]:
        room.get("invites", {}).pop(user["id"], None)
        await _clear_invite(room["id"], user["id"])
        return room
    if (room.get("visibility") == "private"
            and user["id"] not in room.get("invites", {})):
        raise RoomError(403, "PRIVATE_ROOM", "This room is invite-only")
    return await join(room["code"], user)


async def join(code: str, user: dict) -> dict:
    room = get_by_code(code)
    if room is None:
        raise RoomError(404, "INVALID_CODE",
                        "Room not found. Check the code, it may have expired.")
    if user["id"] in room["members"]:
        room.get("invites", {}).pop(user["id"], None)
        await _clear_invite(room["id"], user["id"])
        return room
    # A matching room code is the access key, so it also opens private rooms.
    if len(room["members"]) >= MAX_MEMBERS:
        raise RoomError(400, "ROOM_FULL", "That room is full")
    for other in list(ROOMS.values()):
        if other is not room and user["id"] in other["members"]:
            await _leave(other, user["id"])
    room["members"][user["id"]] = _member(user)
    # Invite use ho gaya — dobara invite ke bina private room reopen na ho.
    room.get("invites", {}).pop(user["id"], None)
    await _clear_invite(room["id"], user["id"])
    room["last_activity"] = utcnow()
    lumine_msg(room, "system",
               f"{room['members'][user['id']]['name']} joined the room")
    broadcast(room)
    return room


async def leave(room: dict, user_id: int) -> bool:
    return await _leave(room, user_id, soft=False)


async def soft_leave(room: dict, user_id: int) -> bool:
    if user_id not in room["members"]:
        return False
    socks = CONNS.get(room["id"], {}).get(user_id)
    if socks:
        return False
    m = room["members"].get(user_id)
    if m is None:
        return False
    m["leaving_at"] = utcnow()
    return False


async def _leave(room: dict, user_id: int, soft: bool = False) -> bool:
    if user_id not in room["members"]:
        return False
    m = room["members"][user_id]
    name = m.get("name", "Listener")
    del room["members"][user_id]
    _chat_rate.pop((room["id"], int(user_id)), None)
    room["last_activity"] = utcnow()
    if not room["members"]:
        destroy(room["id"])
        return True
    if room["host_id"] == user_id:
        room["host_id"] = next(iter(room["members"]))
        lumine_msg(room, "system",
                   f"{name} left. {room['members'][room['host_id']]['name']} is now the host")
    else:
        lumine_msg(room, "system", f"{name} left the room")
    broadcast(room)
    return False


def _next_msg_id(room: dict) -> int:
    room["_msg_seq"] = int(room.get("_msg_seq", 0)) + 1
    return room["_msg_seq"]


async def chat_message(room: dict, user: dict, text: str) -> dict | None:
    from backend.app.music import commands

    text = (text or "").strip()[:max(1, int(settings.MUSIC_CHAT_MAX))]
    if not text:
        raise RoomError(400, "EMPTY_MSG", "Message is empty")

    now = time.monotonic()
    key = (room["id"], int(user["id"]))
    times = _chat_rate.setdefault(key, deque())
    while times and now - times[0] > 10:
        times.popleft()
    if times and now - times[-1] < 1:
        raise RoomError(429, "SLOW_DOWN", "Slow down a little.")
    if len(times) >= 5:
        raise RoomError(429, "SLOW_DOWN", "Slow down a little.")
    times.append(now)

    msg = {
        "id": _next_msg_id(room),
        "uid": user["id"],
        "name": room["members"].get(user["id"], {}).get("name") or "Listener",
        "text": text,
        "ts": utcnow().isoformat(),
    }
    room["chat"].append(msg)
    room["last_activity"] = utcnow()

    broadcast_event(room, {"t": "chat", "msg": msg})

    if text.startswith("/"):
        _spawn(commands.handle(room, user, text))
    else:
        # Normal chat bhi Lumine samajhti hai: "play kesariya",
        # "queue", "help", "pause" etc. Random messages par reply
        # nahi karti (spam se bachne ke liye).
        _spawn(commands.handle_chat(room, user, text))

    return msg


def run_action(room: dict, user: dict, action: str, query: str = "") -> None:
    from backend.app.music import commands
    _spawn(commands.handle_action(room, user, action, query))


def lumine_msg(room: dict, mtype: str, text: str, data: dict | None = None):
    msg = {
        "id": _next_msg_id(room),
        "uid": LUMINE_ID,
        "name": LUMINE_NAME,
        "lumine": True,
        "type": mtype,
        "text": text,
        "data": data or {},
        "ts": utcnow().isoformat(),
    }
    room["chat"].append(msg)
    broadcast_event(room, {"t": "chat", "msg": msg})
    return msg


def lumine_edit(room: dict, msg_id: int, mtype: str | None = None,
                text: str | None = None, data: dict | None = None):
    """Edit a Lumine message in place and push the update.

    Search, download and play are one continuous action, so they share one
    chat bubble instead of leaving three separate status messages behind.
    """
    for msg in reversed(room["chat"]):
        if msg.get("id") != msg_id or not msg.get("lumine"):
            continue
        if mtype is not None:
            msg["type"] = mtype
        if text is not None:
            msg["text"] = text
        if data is not None:
            msg["data"] = data
        msg["edited"] = True
        broadcast_event(room, {"t": "chat_edit", "msg": msg})
        return msg
    return None


def broadcast(room: dict) -> None:
    conns = CONNS.get(room["id"])
    if not conns:
        return
    base = serialize(room, 0, include_chat=False)
    for uid, socks in list(conns.items()):
        if not socks or uid not in room["members"]:
            continue
        payload = {"t": "state", **base, "you_id": uid}
        for q in list(socks):
            try:
                q.put_nowait(payload)
            except asyncio.QueueFull:
                logger.warning("queue full uid=%s room=%s — dropping client",
                               uid, room["id"])
                while True:
                    try:
                        q.get_nowait()
                    except asyncio.QueueEmpty:
                        break
                try:
                    q.put_nowait({"t": "error", "code": "STALE",
                                  "detail": "Reconnecting"})
                except Exception:
                    pass
            except Exception:
                pass


def broadcast_event(room: dict, event: dict) -> None:
    for uid, socks in list(CONNS.get(room["id"], {}).items()):
        if not socks or uid not in room["members"]:
            continue
        for q in list(socks):
            try:
                q.put_nowait(event)
            except asyncio.QueueFull:
                try:
                    q.get_nowait()
                    q.put_nowait(event)
                except Exception:
                    pass


def _revoke_grace(room: dict, user_id: int) -> None:
    m = room["members"].get(user_id)
    if m is not None:
        m.pop("leaving_at", None)


async def register_ws(room_id: str, user_id: int) -> tuple[dict, asyncio.Queue]:
    room = get(room_id)
    if user_id not in room["members"]:
        raise RoomError(403, "NOT_IN_ROOM", "You are not in this room")
    _revoke_grace(room, user_id)
    q: asyncio.Queue = asyncio.Queue(maxsize=64)
    CONNS.setdefault(room_id, {}).setdefault(user_id, set()).add(q)
    room["members"][user_id]["connected"] = True
    room["members"][user_id]["last_seen"] = utcnow()
    room["last_activity"] = utcnow()
    return room, q


def unregister_ws(room_id: str, user_id: int, q) -> None:
    room_conns = CONNS.get(room_id)
    socks = room_conns.get(user_id) if room_conns else None
    if socks:
        socks.discard(q)
        if not socks:
            room_conns.pop(user_id, None)
            if not room_conns:
                CONNS.pop(room_id, None)
    room = ROOMS.get(room_id)
    if not room or user_id not in room["members"]:
        return
    if not socks:
        room["members"][user_id]["connected"] = False
        room["members"][user_id]["last_seen"] = utcnow()
        broadcast(room)


def touch_seen(room_id: str, user_id: int) -> None:
    room = ROOMS.get(room_id)
    if room and user_id in room["members"]:
        room["members"][user_id]["last_seen"] = utcnow()
        room["members"][user_id]["connected"] = True
        now = utcnow()
        if (now - room["last_activity"]).total_seconds() > 60:
            room["last_activity"] = now


def serialize(room: dict, viewer_id: int, include_chat: bool = True) -> dict:
    from backend.app.music import downloader, player

    members_out = []
    for uid, m in room["members"].items():
        members_out.append({
            "id": uid,
            "name": m["name"],
            "connected": m["connected"],
            "host": uid == room["host_id"],
        })

    current_out = None
    if room["current"]:
        current_out = {
            "video_id": room["current"]["video_id"],
            "title": room["current"]["title"],
            "duration": room["current"]["duration"],
            "mode": room["current"].get("mode", "audio"),
            "thumbnail": room["current"].get("thumbnail"),
            "started_at": room["current"]["started_at"].isoformat(),
            "paused": bool(room["current"].get("paused")),
            "elapsed": player.effective_elapsed(room["current"]),
            "played_by": room["current"].get("played_by"),
            "played_by_name": room["current"].get("played_by_name"),
        }

    queue_out = [{
        "video_id": s["video_id"],
        "title": s["title"],
        "duration": s["duration"],
        "mode": s.get("mode", "audio"),
        "thumbnail": s.get("thumbnail"),
        "added_by": s.get("added_by"),
        "added_by_name": s.get("added_by_name"),
        "ready": downloader.is_ready_mem(s["video_id"], s.get("mode", "audio")),
    } for s in room["queue"]]

    out = {
        "room_id": room["id"],
        "code": room["code"],
        "room_name": room.get("name", "Music Room"),
        "host_id": room["host_id"],
        "visibility": room.get("visibility", "public"),
        "you_id": viewer_id,
        "members": members_out,
        "current": current_out,
        "queue": queue_out,
        "server_time": utcnow().isoformat(),
    }
    if include_chat:
        out["chat"] = list(room["chat"])[-60:]
    return out


def stats() -> dict:
    live = [r for r in ROOMS.values() if len(r["members"]) > 0]
    return {
        "rooms_live": len(live),
        "listeners": sum(len(r["members"]) for r in live),
        "online": sum(
            1 for r in live for m in r["members"].values()
            if m.get("connected")),
    }


def start_sweeper() -> asyncio.Task:
    global _sweeper
    if _sweeper is None or _sweeper.done():
        _sweeper = asyncio.create_task(_sweep_loop())
    return _sweeper


async def _sweep_loop():
    while True:
        try:
            await asyncio.sleep(60)
            now = utcnow()
            for room in list(ROOMS.values()):
                rid = room["id"]

                cur = room.get("current")
                grace = (GRACE_TTL_PLAYING
                         if cur and not cur.get("paused")
                         else GRACE_TTL)
                expired = [
                    uid for uid, m in room["members"].items()
                    if m.get("leaving_at")
                    and (now - m["leaving_at"]).total_seconds() > grace
                ]
                for uid in expired:
                    await _leave(room, uid, soft=True)

                if ROOMS.get(rid) is None:
                    continue

                if not room["members"]:
                    if (now - room["last_activity"]).total_seconds() > 300:
                        destroy(rid)
                    continue

                idle = (now - room["last_activity"]).total_seconds()
                if idle > IDLE_TTL:
                    lumine_msg(room, "system", "Room closed due to inactivity")
                    destroy(rid)

        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("music sweeper error")


def destroy(room_id: str) -> None:
    room = ROOMS.pop(room_id, None)
    conns = CONNS.pop(room_id, None)
    for k in [k for k in _chat_rate if k[0] == room_id]:
        _chat_rate.pop(k, None)
    if room:
        room["_gen"] += 1
        room["members"].clear()
        room["queue"].clear()
        room["chat"].clear()
        from backend.app.music import player
        player.cleanup_room(room_id)
    if conns:
        for uid, socks in conns.items():
            for q in list(socks):
                try:
                    q.put_nowait({"t": "error", "code": "ROOM_CLOSED",
                                  "detail": "This room has been closed"})
                except Exception:
                    pass
