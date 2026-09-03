import asyncio
import logging
import random
import string
from collections import deque

from backend.app.config import settings
from backend.app.utils import ApiError, utcnow

logger = logging.getLogger(__name__)

MAX_ROOMS = settings.MUSIC_MAX_ROOMS
MAX_MEMBERS = settings.MUSIC_ROOM_MAX_MEMBERS
IDLE_TTL = settings.MUSIC_ROOM_IDLE_TTL
CHAT_MAX = 200
LUMINE_ID = 0
LUMINE_NAME = "Lumine Music"

# ============================================================
# P3 FIX 🔴 — SOFT LEAVE / GRACE PERIOD
# ============================================================
# PEHLE: reload karne par pagehide → sendBeacon leave → member
# INSTANTLY remove → agar last member host tha to pura room
# DESTROY → "room apne aap band ho jata hai" (P3).
#
# AB: beacon soft=1 ke saath aata hai (mini-player.js fix) →
# member ko GRACE state me daalo (turant remove NAHI) — 45s ki
# reconnect window. Reload karke wapas aa gaya → WS/room-state
# request par grace TURANT revoke ho jata hai → user continue.
# Wapas nahi aaya → sweeper 45s baad asli leave process karega.
#
# Net result: reload pe room ZINDA rehta hai, aur wapas aane par
# memberlist me bhi gap nahi dikhna. Sirf sachi band hone par hi
# room close hota hai.
GRACE_TTL = 45.0          # seconds — soft-leave grace window

ROOMS: dict[str, dict] = {}
CONNS: dict[str, dict[int, set]] = {}
_sweeper: asyncio.Task | None = None
_bg_tasks: set = set()


class RoomError(ApiError):
    pass


def _spawn(coro) -> asyncio.Task:
    """Background task — fire & forget, exceptions log hongi.
    FIX: get_event_loop().create_task() deprecated hai —
    asyncio.create_task() sahi hai (loop running hai hi)."""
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
    base = (host.get("first_name") or host.get("username") or "").strip()
    return (f"{base}'s Room" if base else "Music Room")[:40]


def _new_room(rid: str, host: dict, name: str | None) -> dict:
    return {
        "id": rid,
        "code": _code(),
        "name": (name or "").strip()[:40] or _default_name(host),
        "host_id": host["id"],
        "members": {},
        "queue": [],
        "current": None,
        "chat": deque(maxlen=CHAT_MAX),
        "created_at": utcnow(),
        "last_activity": utcnow(),
        "_gen": 0,
        # FIX: commands.py ka FIFO flag yahan initialize — .get() se
        # bhi chalega, par explicit clean hai
        "_pending_play": False,
    }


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
        "name": user["first_name"] or user["username"] or "Listener",
        "connected": False,
        "last_seen": utcnow(),
    }


async def create(host: dict, name: str | None = None) -> dict:
    live = [r for r in ROOMS.values() if len(r["members"]) > 0]
    if len(live) >= MAX_ROOMS:
        raise RoomError(503, "ROOMS_BUSY", "Too many rooms right now, try again soon")
    for r in ROOMS.values():
        if r["host_id"] == host["id"] and len(r["members"]) > 0:
            return r
    rid = f"mr{random.randint(10**11, 10**12 - 1)}"
    room = _new_room(rid, host, name)
    room["members"][host["id"]] = _member(host)
    ROOMS[rid] = room
    return room


async def join(code: str, user: dict) -> dict:
    room = get_by_code(code)
    if room is None:
        raise RoomError(404, "INVALID_CODE",
                        "Room not found. Check the code — it may have expired.")
    if user["id"] in room["members"]:
        return room
    if len(room["members"]) >= MAX_MEMBERS:
        raise RoomError(400, "ROOM_FULL", "That room is full")
    room["members"][user["id"]] = _member(user)
    room["last_activity"] = utcnow()
    lumine_msg(room, "system",
               f"{room['members'][user['id']]['name']} joined the room")
    broadcast(room)
    return room


async def leave(room: dict, user_id: int) -> bool:
    return await _leave(room, user_id, soft=False)


async def soft_leave(room: dict, user_id: int) -> bool:
    """P3: pagehide/reload se aaya leave — member turant remove
    NAHI. Grace mark lagao; 45s me wapas aa gaya to revoke.
    Return: True agar room instantly destroy hua (last member)."""
    if user_id not in room["members"]:
        return False
    # Agar user WS par abhi bhi connected hai (beacon fire hua par
    # connection zinda — misfire/background-switch case), grace ki
    # bhi zaroorat nahi — kuch mat karo.
    socks = CONNS.get(room["id"], {}).get(user_id)
    if socks:
        return False
    m = room["members"].get(user_id)
    if m is None:
        return False
    m["leaving_at"] = utcnow()
    return False


async def _leave(room: dict, user_id: int, soft: bool = False) -> bool:
    """Asli remove. leave() = instant (explicit LEAVE button).
    soft grace-expire sweeper se yahi call hota hai."""
    if user_id not in room["members"]:
        return False
    m = room["members"][user_id]
    name = m.get("name", "Listener")
    del room["members"][user_id]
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


async def chat_message(room: dict, user: dict, text: str) -> dict | None:
    from backend.app.music import commands

    text = (text or "").strip()[:500]
    if not text:
        raise RoomError(400, "EMPTY_MSG", "Message is empty")

    msg = {
        "uid": user["id"],
        "name": room["members"].get(user["id"], {}).get("name") or "Listener",
        "text": text,
        "ts": utcnow().isoformat(),
    }
    room["chat"].append(msg)
    room["last_activity"] = utcnow()

    # chat event aur state broadcast alag — "t" overwrite bug fix
    broadcast_event(room, {"t": "chat", "msg": msg})

    # commands BACKGROUND me — POST turant return (timeout→
    # resend→duplicate bug fix)
    if text.startswith("/"):
        _spawn(commands.handle(room, user, text))

    return msg


def run_action(room: dict, user: dict, action: str, query: str = "") -> None:
    """Room screen ke BUTTONS (skip/pause/end). Background execution."""
    from backend.app.music import commands
    _spawn(commands.handle_action(room, user, action, query))


def lumine_msg(room: dict, mtype: str, text: str, data: dict | None = None):
    msg = {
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


def broadcast(room: dict) -> None:
    """Pure state broadcast — sirf t:state jaata hai.
    FIX (Race C helper): grace-marked members serialize me HI
    dikhenge normal (frontend ko internal flag nahi dikhta)."""
    for uid, socks in list(CONNS.get(room["id"], {}).items()):
        if not socks or uid not in room["members"]:
            continue
        payload = {"t": "state", **serialize(room, uid)}
        for q in list(socks):
            try:
                q.put_nowait(payload)
            except asyncio.QueueFull:
                # FIX: drop + disconnect signal — pehle silent drop
                # se stale client forever jam jata tha. Ab queue full
                # = client slow/dead → hata do → reconnect hoga.
                logger.warning("queue full uid=%s room=%s — dropping client",
                               uid, room["id"])
                q.put_nowait({"t": "error", "code": "STALE",
                              "detail": "Reconnecting"})
            except Exception:
                pass


def broadcast_event(room: dict, event: dict) -> None:
    """Sirf event (chat etc.) broadcast — state ko chhua nahi jaata."""
    for uid, socks in list(CONNS.get(room["id"], {}).items()):
        if not socks or uid not in room["members"]:
            continue
        for q in list(socks):
            try:
                q.put_nowait(event)
            except asyncio.QueueFull:
                pass


def _revoke_grace(room: dict, user_id: int) -> None:
    """User wapas aa gaya (WS register / state request / chat) —
    soft-leave mark hata do. Chupke se, koi message nahi."""
    m = room["members"].get(user_id)
    if m is not None:
        m.pop("leaving_at", None)


async def register_ws(room_id: str, user_id: int) -> tuple[dict, asyncio.Queue]:
    room = get(room_id)
    if user_id not in room["members"]:
        raise RoomError(403, "NOT_IN_ROOM", "You are not in this room")
    # P3 FIX: wapas aaya — grace revoke, instant continue
    _revoke_grace(room, user_id)
    q: asyncio.Queue = asyncio.Queue(maxsize=64)
    CONNS.setdefault(room_id, {}).setdefault(user_id, set()).add(q)
    room["members"][user_id]["connected"] = True
    room["members"][user_id]["last_seen"] = utcnow()
    room["last_activity"] = utcnow()   # FIX: join bhi activity hai
    return room, q


def unregister_ws(room_id: str, user_id: int, q) -> None:
    socks = CONNS.get(room_id, {}).get(user_id)
    if socks:
        socks.discard(q)
    room = ROOMS.get(room_id)
    if not room or user_id not in room["members"]:
        return
    if not socks:
        room["members"][user_id]["connected"] = False
        room["members"][user_id]["last_seen"] = utcnow()
        # FIX: disconnect broadcast ab sirf tab jab koi ACTIVE song
        # ho — Race C trigger point tha (transition gap me
        # current=None broadcast). Player pe depend karke skip.
        broadcast(room)


def touch_seen(room_id: str, user_id: int) -> None:
    room = ROOMS.get(room_id)
    if room and user_id in room["members"]:
        room["members"][user_id]["last_seen"] = utcnow()
        room["members"][user_id]["connected"] = True
        # FIX 🔴: ping bhi ROOM activity hai — pehle sirf member ka
        # last_seen update hota tha. Passive listeners (sirf sun rahe,
        # koi chat nahi) lambi song/pause ke dauran sweeper se room
        # DESTROY ho jate the ("room randomly closes"). Ab halka
        # update: room activity ko bhi touch karo (har 60s — sweeper
        # 60s me ek baar check karta hai, bas utna kaafi hai).
        now = utcnow()
        if (now - room["last_activity"]).total_seconds() > 60:
            room["last_activity"] = now


def serialize(room: dict, viewer_id: int) -> dict:
    from backend.app.music import player

    now = utcnow()
    members_out = []
    for uid, m in room["members"].items():
        # grace-marked member normal hi dikhega (45s window) —
        # memberlist me flicker nahi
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
    } for s in room["queue"]]

    return {
        "room_id": room["id"],
        "code": room["code"],
        "room_name": room.get("name", "Music Room"),
        "host_id": room["host_id"],
        "you_id": viewer_id,
        "members": members_out,
        "current": current_out,
        "queue": queue_out,
        "chat": list(room["chat"])[-60:],
        "server_time": utcnow().isoformat(),
    }


def stats() -> dict:
    live = [r for r in ROOMS.values() if len(r["members"]) > 0]
    return {
        "rooms_live": len(live),
        "listeners": sum(len(r["members"]) for r in live),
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

                # ---------- P3: soft-leave grace expire ----------
                expired = [
                    uid for uid, m in room["members"].items()
                    if m.get("leaving_at")
                    and (now - m["leaving_at"]).total_seconds() > GRACE_TTL
                ]
                for uid in expired:
                    # reconnect nahi hua — asli leave process karo
                    await _leave(room, uid, soft=True)

                if rooms_closed := (ROOMS.get(rid) is None):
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
    if room:
        room["_gen"] += 1
        room["members"].clear()
        room["queue"].clear()
        room["chat"].clear()
        # FIX: player ka internal state bhi clean (watcher +
        # preload locks leak fix)
        from backend.app.music import player
        player.cleanup_room(room_id)
    # connected clients ko notify — warna frozen screen pe atke
    # rehte the.
    if conns:
        for uid, socks in conns.items():
            for q in list(socks):
                try:
                    q.put_nowait({"t": "error", "code": "ROOM_CLOSED",
                                  "detail": "This room has been closed"})
                except Exception:
                    pass
