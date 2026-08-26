"""In-RAM UNO room manager.

Active rooms, hands, decks, chat — all live here in memory only.
Nothing about an active/finished room is persisted to MongoDB.
A single central sweeper task handles expiry/cleanup (no per-room loops).
"""
import asyncio
import logging
import random
import string
from collections import deque

from backend.app.utils import ApiError, utcnow
from backend.app.uno import bot as uno_bot
from backend.app.uno import engine

logger = logging.getLogger(__name__)

MIN_PLAYERS = 2
MAX_PLAYERS = 4
MAX_ROOMS = 40                 # target scale: 20–30 live rooms
CHAT_MAX = 100                 # bounded per-room chat
DISCONNECT_GRACE = 60          # seconds before a dropped player is removed
WAITING_TTL = 15 * 60          # waiting rooms expire after ~15 min
FINISHED_TTL = 45              # result visible ~45s, then cleanup

# Natural bot "thinking" window (seconds) — centralized so a future
# difficulty system can tune one knob without touching game flow.
BOT_THINK_MIN = 2.0
BOT_THINK_MAX = 3.0

ROOMS: dict[str, dict] = {}
CONNS: dict[str, dict[int, set]] = {}      # room_id -> user_id -> {asyncio.Queue}
_sweeper_task: asyncio.Task | None = None


class RoomError(ApiError):
    pass


def _code() -> str:
    for _ in range(50):
        c = "".join(random.choices(string.ascii_uppercase + string.digits, k=4))
        if not any(r["code"] == c for r in ROOMS.values()):
            return c
    return c


def _new_room(rid: str, host, rtype: str) -> dict:
    return {
        "id": rid,
        "code": None if rtype == "bot" else _code(),
        "type": rtype,                       # 'multi' | 'bot'
        "status": "waiting",                 # waiting | playing | finished
        "host_id": host["id"],
        "players": [],                       # {id,name,is_bot,hand:[],connected,last_seen}
        "deck": [],
        "discard": [],
        "top": None,
        "current_color": None,
        "turn_idx": 0,
        "direction": 1,
        "pending_seat": None,                # seat that drew a playable card
        "pending_card_idx": None,
        "last_effect": None,
        "winner_id": None,
        "end_reason": None,
        "chat": deque(maxlen=CHAT_MAX),
        "created_at": utcnow(),
        "last_activity": utcnow(),
        "finished_at": None,
    }


# ------------------------------------------------------------------ CRUD --

def get(room_id: str) -> dict:
    room = ROOMS.get(room_id)
    if not room:
        raise RoomError(404, "ROOM_NOT_FOUND", "This room no longer exists")
    return room


def require_member(room: dict, user_id: int):
    if seat_of(room, user_id) is None:
        raise RoomError(403, "NOT_IN_ROOM", "You are not in this room")


def seat_of(room: dict, user_id: int):
    return engine.seat_of(room, user_id)


def create(host, rtype: str) -> dict:
    if len([r for r in ROOMS.values() if r["status"] != "finished"]) >= MAX_ROOMS:
        raise RoomError(503, "ROOMS_BUSY", "Rooms are full right now, try again soon")
    # double-tap protection: one open hosted room per user
    if rtype == "multi":
        for r in ROOMS.values():
            if (r["type"] == "multi" and r["status"] == "waiting"
                    and any(p["id"] == host["id"] for p in r["players"])):
                return r
    rid = f"u{random.randint(10**11, 10**12 - 1)}"
    room = _new_room(rid, host, rtype)
    room["players"].append({
        "id": host["id"], "name": host["first_name"] or host["username"] or "Player",
        "is_bot": False, "hand": [], "connected": False,
        "last_seen": utcnow(),
    })
    ROOMS[rid] = room
    return room


def join(code: str, user) -> dict:
    code = (code or "").strip().upper()
    for room in ROOMS.values():
        if room["type"] == "multi" and room["code"] == code:
            if room["status"] != "waiting":
                raise RoomError(400, "GAME_STARTED", "That game already started")
            if len(room["players"]) >= MAX_PLAYERS:
                raise RoomError(400, "ROOM_FULL", "That room is full")
            if any(p["id"] == user["id"] for p in room["players"]):
                return room                      # already in — treat as rejoin
            room["players"].append({
                "id": user["id"],
                "name": user["first_name"] or user["username"] or "Player",
                "is_bot": False, "hand": [], "connected": False,
                "last_seen": utcnow(),
            })
            room["last_activity"] = utcnow()
            broadcast(room)
            return room
    raise RoomError(404, "INVALID_CODE", "Room not found. Check the code — it may have expired.")


def add_bot_player(room: dict) -> None:
    room["players"].append({
        "id": -1, "name": "UNO Bot", "is_bot": True,
        "hand": [], "connected": True, "last_seen": utcnow(),
    })


def start(room: dict, user_id: int) -> None:
    require_member(room, user_id)
    if room["host_id"] != user_id:
        raise RoomError(403, "NOT_HOST", "Only the host can start")
    if room["status"] != "waiting":
        raise RoomError(400, "GAME_STARTED", "Game already started")
    if len(room["players"]) < MIN_PLAYERS:
        raise RoomError(400, "NEED_PLAYERS", f"Need at least {MIN_PLAYERS} players")
    _deal_and_begin(room)


def _deal_and_begin(room: dict) -> None:
    room["deck"] = engine.build_deck()
    room["discard"] = []
    for p in room["players"]:
        p["hand"] = engine.deal(room["deck"], 7)
    top = engine.first_discard(room["deck"])
    room["discard"] = [top]
    room["top"] = top
    room["current_color"] = top["c"]
    room["direction"] = 1
    room["turn_idx"] = random.randrange(len(room["players"]))
    room["pending_seat"] = None
    room["pending_card_idx"] = None
    room["winner_id"] = None
    room["end_reason"] = None
    room["status"] = "playing"
    room["last_activity"] = utcnow()
    broadcast(room)
    _maybe_schedule_bot(room)


def start_bot_game(host) -> dict:
    for r in list(ROOMS.values()):           # one live bot game per user
        if (r["type"] == "bot" and r["status"] != "finished"
                and any(p["id"] == host["id"] for p in r["players"])):
            return r
    room = create(host, "bot")
    room["code"] = None
    add_bot_player(room)
    _deal_and_begin(room)
    return room


def play(room: dict, user_id: int, card_index: int, chosen_color: str | None) -> None:
    require_member(room, user_id)
    if room["status"] != "playing":
        raise RoomError(400, "NOT_PLAYING", "Game is not running")
    seat = seat_of(room, user_id)
    if seat != room["turn_idx"]:
        raise RoomError(400, "WRONG_TURN", "It's not your turn")
    engine.apply_play(room, seat, card_index, chosen_color)
    if not room["players"][seat]["hand"]:
        engine.finish(room, user_id, "win")
    room["last_activity"] = utcnow()
    broadcast(room)
    _maybe_schedule_bot(room)


def draw(room: dict, user_id: int) -> None:
    require_member(room, user_id)
    if room["status"] != "playing":
        raise RoomError(400, "NOT_PLAYING", "Game is not running")
    seat = seat_of(room, user_id)
    if seat != room["turn_idx"]:
        raise RoomError(400, "WRONG_TURN", "It's not your turn")
    if room["pending_seat"] is not None:
        raise RoomError(400, "ALREADY_DREW", "Play the drawn card or pass")
    drawn = engine.draw_cards(room, seat, 1)
    if drawn and engine.playable(drawn[0], room["discard"][-1], room["current_color"]):
        room["pending_seat"] = seat
        room["pending_card_idx"] = len(room["players"][seat]["hand"]) - 1
    else:
        step = 1 if room["direction"] == 1 else -1
        room["turn_idx"] = (room["turn_idx"] + step) % max(1, len(room["players"]))
    room["last_activity"] = utcnow()
    broadcast(room)
    _maybe_schedule_bot(room)


def pass_turn(room: dict, user_id: int) -> None:
    require_member(room, user_id)
    if room["status"] != "playing":
        raise RoomError(400, "NOT_PLAYING", "Game is not running")
    seat = seat_of(room, user_id)
    if seat != room["turn_idx"]:
        raise RoomError(400, "WRONG_TURN", "It's not your turn")
    if room["pending_seat"] != seat:
        raise RoomError(400, "CANNOT_PASS", "Draw a card first")
    room["pending_seat"] = None
    room["pending_card_idx"] = None
    step = 1 if room["direction"] == 1 else -1
    room["turn_idx"] = (room["turn_idx"] + step) % max(1, len(room["players"]))
    room["last_activity"] = utcnow()
    broadcast(room)
    _maybe_schedule_bot(room)


def send_chat(room: dict, user, text: str) -> dict:
    require_member(room, user["id"])
    text = (text or "").strip()[:200]
    if not text:
        raise RoomError(400, "EMPTY_MSG", "Message is empty")
    msg = {
        "uid": user["id"],
        "name": user["first_name"] or user["username"] or "Player",
        "text": text, "ts": utcnow().isoformat(),
    }
    room["chat"].append(msg)                  # deque(maxlen=100) auto-trims
    broadcast(room, event={"t": "chat", "msg": msg})
    return msg


def leave(room: dict, user_id: int) -> None:
    seat = seat_of(room, user_id)
    if seat is None:
        return
    was_host = room["host_id"] == user_id
    was_turn = room["turn_idx"] == seat and room["status"] == "playing"
    del room["players"][seat]

    if room["type"] == "bot" or not room["players"]:
        ROOMS.pop(room["id"], None)
        CONNS.pop(room["id"], None)
        return

    # fix indices after removal
    if room["status"] == "playing":
        if seat < room["turn_idx"]:
            room["turn_idx"] -= 1
        elif seat == room["turn_idx"] and was_turn:
            room["turn_idx"] %= max(1, len(room["players"]))
            room["pending_seat"] = None
            room["pending_card_idx"] = None
        if room["pending_seat"] is not None:
            if seat < room["pending_seat"]:
                room["pending_seat"] -= 1
            elif seat == room["pending_seat"]:
                room["pending_seat"] = None
                room["pending_card_idx"] = None
        humans = [p for p in room["players"] if not p["is_bot"]]
        if len(humans) < MIN_PLAYERS:
            winner = humans[0]["id"] if len(humans) == 1 else None
            engine.finish(room, winner, "abandoned")

    if was_host and room["status"] == "waiting":
        room["host_id"] = room["players"][0]["id"]

    room["last_activity"] = utcnow()
    broadcast(room)
    _maybe_schedule_bot(room)


# ------------------------------------------------------------- websocket --

async def register_ws(room_id: str, user_id: int) -> tuple[dict, asyncio.Queue]:
    """Attach a client queue for this member; returns (room, my_queue)."""
    room = get(room_id)
    require_member(room, user_id)
    seat = seat_of(room, user_id)
    q: asyncio.Queue = asyncio.Queue(maxsize=64)
    CONNS.setdefault(room_id, {}).setdefault(user_id, set()).add(q)
    room["players"][seat]["connected"] = True
    room["players"][seat]["last_seen"] = utcnow()
    return room, q


def initial_payload(room: dict, user_id: int) -> dict:
    return {"t": "state", **serialize(room, user_id)}


def unregister_ws(room_id: str, user_id: int, q) -> None:
    socks = CONNS.get(room_id, {}).get(user_id)
    if socks:
        socks.discard(q)
    room = ROOMS.get(room_id)
    if not room:
        return
    seat = seat_of(room, user_id)
    if seat is not None and not socks:
        room["players"][seat]["connected"] = False
        room["players"][seat]["last_seen"] = utcnow()
        broadcast(room)


def touch_seen(room_id: str, user_id: int) -> None:
    room = ROOMS.get(room_id)
    if not room:
        return
    seat = seat_of(room, user_id)
    if seat is not None:
        room["players"][seat]["last_seen"] = utcnow()


def broadcast(room: dict, event: dict | None = None) -> None:
    """Queue a personalized snapshot for every connected member."""
    for uid, socks in list(CONNS.get(room["id"], {}).items()):
        if not socks or seat_of(room, uid) is None:
            continue
        payload = {"t": "state", **serialize(room, uid)}
        if event:
            payload.update(event)
        for q in list(socks):
            try:
                q.put_nowait(payload)
            except asyncio.QueueFull:
                pass                       # slow client drops this tick


def broadcast_presence(room: dict) -> None:
    broadcast(room)


# ------------------------------------------------------------------ bots --

def _maybe_schedule_bot(room: dict) -> None:
    if room["status"] != "playing" or not room["players"]:
        return
    cur = room["players"][room["turn_idx"]]
    if cur["is_bot"]:
        gen = room.get("_bot_gen", 0) + 1
        room["_bot_gen"] = gen
        asyncio.get_event_loop().create_task(_bot_turn_later(room["id"], gen))


async def _bot_turn_later(room_id: str, gen: int) -> None:
    await asyncio.sleep(random.uniform(BOT_THINK_MIN, BOT_THINK_MAX))
    room = ROOMS.get(room_id)
    if not room or room["status"] != "playing":
        return
    if room.get("_bot_gen") != gen:
        return
    seat = room["turn_idx"]
    if not room["players"][seat]["is_bot"]:
        return
    try:
        uno_bot.take_turn(room, seat)
        if not room["players"][seat]["hand"]:
            engine.finish(room, -1, "win")
        room["last_activity"] = utcnow()
    except Exception:                          # engine guards upstream; belt+braces
        logger.exception("uno bot turn failed")
    broadcast(room)
    _maybe_schedule_bot(room)


# ------------------------------------------------------------ serialization --

def serialize(room: dict, viewer_id: int) -> dict:
    viewers_seat = seat_of(room, viewer_id)
    players_out = []
    for i, p in enumerate(room["players"]):
        entry = {
            "id": p["id"], "name": p["name"], "is_bot": p["is_bot"],
            "count": len(p["hand"]), "connected": p["connected"],
            "host": p["id"] == room["host_id"],
            "turn": i == room["turn_idx"] and room["status"] == "playing",
        }
        if i == viewers_seat:
            entry["you"] = True
        players_out.append(entry)

    hand = room["players"][viewers_seat]["hand"] if viewers_seat is not None else []
    marks = [False] * len(hand)
    if room["status"] == "playing" and viewers_seat == room["turn_idx"]:
        top = room["discard"][-1]
        locked = room["pending_seat"] == viewers_seat
        for i, c in enumerate(hand):
            ok = engine.playable(c, top, room["current_color"])
            marks[i] = (i == room["pending_card_idx"]) if locked else ok

    cur = room["players"][room["turn_idx"]] if room["players"] else None
    return {
        "room_id": room["id"],
        "you_id": viewer_id,
        "code": room["code"],
        "type": room["type"],
        "status": room["status"],
        "players": players_out,
        "top": room["discard"][-1] if room["discard"] else None,
        "current_color": room["current_color"],
        "direction": room["direction"],
        "deck_left": len(room["deck"]),
        "turn_name": cur["name"] if cur else None,
        "turn_is_you": viewers_seat == room["turn_idx"] and room["status"] == "playing",
        "your_hand": hand,
        "playable": marks,
        "must_play_drawn": room["pending_seat"] == viewers_seat,
        "last_effect": room["last_effect"],
        "winner_id": room["winner_id"],
        "end_reason": room["end_reason"],
        "winner_name": next(
            (p["name"] for p in room["players"] if p["id"] == room["winner_id"]), None),
        "chat": list(room["chat"]),
    }


# ---------------------------------------------------------------- cleanup --

def start_sweeper() -> asyncio.Task:
    global _sweeper_task
    if _sweeper_task and not _sweeper_task.done():
        return _sweeper_task
    _sweeper_task = asyncio.get_event_loop().create_task(_sweep_loop())
    return _sweeper_task


async def _sweep_loop():
    while True:
        try:
            await asyncio.sleep(30)
            sweep_once()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("uno sweeper error")


def sweep_once(now=None) -> int:
    """Central cleanup pass. Returns number of destroyed rooms."""
    from backend.app.utils import utcnow as _now
    now = now or _now()
    destroyed = 0
    for room in list(ROOMS.values()):
        rid = room["id"]

        if room["status"] == "finished":
            if room["finished_at"] and (now - room["finished_at"]).total_seconds() > FINISHED_TTL:
                destroy(rid)
                destroyed += 1
            continue

        humans = [p for p in room["players"] if not p["is_bot"]]
        if not humans:
            destroy(rid); destroyed += 1
            continue

        if room["status"] == "waiting":
            if (now - room["last_activity"]).total_seconds() > WAITING_TTL:
                destroy(rid); destroyed += 1
            continue

        # playing: drop players disconnected longer than the grace period
        for p in list(room["players"]):
            if p["is_bot"] or p["connected"]:
                continue
            if (now - p["last_seen"]).total_seconds() > DISCONNECT_GRACE:
                leave(room, p["id"])

        if ROOMS.get(rid) is None:
            destroyed += 1                     # collapsed inside leave()
    return destroyed


def destroy(room_id: str) -> None:
    """Full teardown — timers die with their tasks, state simply vanishes."""
    room = ROOMS.pop(room_id, None)
    CONNS.pop(room_id, None)
    if room:
        room["players"].clear()
        room["deck"].clear()
        room["discard"].clear()
        room["chat"].clear()


def stats() -> dict:
    live = [r for r in ROOMS.values() if r["status"] != "finished"]
    return {
        "rooms_total": len(ROOMS),
        "rooms_live": len(live),
        "players_live": sum(len(r["players"]) for r in live),
    }
