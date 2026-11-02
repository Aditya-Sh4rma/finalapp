import asyncio
import logging
import random
import string
from collections import deque
from datetime import timedelta

from backend.app.config import settings
from backend.app.services import coins
from backend.app.utils import ApiError, clean_username, utcnow
from backend.app.mafia import engine, roles

logger = logging.getLogger(__name__)

MIN_PLAYERS = 6
MAX_PLAYERS = 20
MAX_ROOMS = 40
CHAT_MAX = 100
ENTRY_FEE = getattr(settings, "MAFIA_ENTRY_FEE", 50)
TOWN_REWARD = getattr(settings, "MAFIA_TOWN_REWARD", 100)
MAFIA_REWARD = getattr(settings, "MAFIA_MAFIA_REWARD", 120)
WAITING_TTL = 15 * 60
FINISHED_TTL = 90
ALL_GONE_TTL = 10 * 60
NIGHT_EARLY_END = 3.0
VOTE_EARLY_END = 1.5

ROOMS: dict[str, dict] = {}
CONNS: dict[str, dict[int, set]] = {}
_sweeper_task: asyncio.Task | None = None


class RoomError(ApiError):
    pass


def _code() -> str:
    for _ in range(50):
        c = "".join(random.choices(string.ascii_uppercase + string.digits, k=4))
        if not any(r["code"] == c for r in ROOMS.values()):
            return c
    return "".join(random.choices(string.ascii_uppercase + string.digits, k=5))


def _new_room(rid: str, host: dict) -> dict:
    return {
        "id": rid,
        "code": _code(),
        "host_id": host["id"],
        "players": {},
        "min_players": MIN_PLAYERS,
        "max_players": MAX_PLAYERS,
        "phase": "lobby",
        "day_number": 0,
        "phase_started_at": utcnow(),
        "phase_ends_at": None,
        "night_actions": {},
        "votes": {},
        "don_power_used": False,
        "doctor_last_save": None,
        "detective_history": [],
        "pending_deaths": [],
        "last_night_result": None,
        "last_vote_result": None,
        "winner": None,
        "end_reason": None,
        "rewards": None,
        "chat": {
            "day": deque(maxlen=CHAT_MAX),
            "mafia": deque(maxlen=CHAT_MAX),
            "ghost": deque(maxlen=CHAT_MAX),
        },
        "paid": set(),
        "created_at": utcnow(),
        "last_activity": utcnow(),
        "finished_at": None,
        "_phase_gen": 0,
    }


def get(room_id: str) -> dict:
    room = ROOMS.get(room_id)
    if not room:
        raise RoomError(404, "ROOM_NOT_FOUND", "This room no longer exists")
    return room


def require_member(room: dict, user_id: int) -> None:
    if user_id not in room["players"]:
        raise RoomError(403, "NOT_IN_ROOM", "You are not in this room")


def _player(user: dict) -> dict:
    return {
        "id": user["id"],
        "name": (clean_username(user["first_name"], user["id"])
                 or clean_username(user["username"], user["id"])
                 or "Player"),
        "connected": False,
        "last_seen": utcnow(),
        "role": None,
        "alive": True,
        "death_reason": None,
        "died_on": None,
        "is_host": False,
    }


async def _charge_entry(user_id: int) -> None:
    try:
        await coins.debit(user_id, ENTRY_FEE, "mafia", source="mafia_entry")
    except ApiError:
        raise RoomError(402, "INSUFFICIENT_COINS",
                        f"Not enough coins (need {ENTRY_FEE})")


async def create(host: dict) -> dict:
    if len([r for r in ROOMS.values() if r["phase"] != "finished"]) >= MAX_ROOMS:
        raise RoomError(503, "ROOMS_BUSY", "Rooms are full right now, try again soon")
    for r in ROOMS.values():
        if r["phase"] == "lobby" and host["id"] in r["players"]:
            return r
    rid = f"m{random.randint(10**11, 10**12 - 1)}"
    room = _new_room(rid, host)
    p = _player(host)
    p["is_host"] = True
    room["players"][host["id"]] = p
    await _charge_entry(host["id"])
    room["paid"].add(host["id"])
    ROOMS[rid] = room
    return room


async def join(code: str, user: dict) -> dict:
    code = (code or "").strip().upper()
    room = None
    for r in ROOMS.values():
        if r["code"] == code:
            room = r
            break
    if room is None:
        raise RoomError(404, "INVALID_CODE",
                        "Room not found. Check the code — it may have expired.")
    if user["id"] in room["players"]:
        return room
    if room["phase"] != "lobby":
        raise RoomError(400, "GAME_STARTED", "That game already started")
    if len(room["players"]) >= MAX_PLAYERS:
        raise RoomError(400, "ROOM_FULL", "That room is full")
    await _charge_entry(user["id"])
    room["players"][user["id"]] = _player(user)
    room["paid"].add(user["id"])
    room["last_activity"] = utcnow()
    broadcast(room)
    return room


async def leave(room: dict, user_id: int) -> bool:
    if user_id not in room["players"]:
        return False
    if room["phase"] == "lobby":
        del room["players"][user_id]
        room["paid"].discard(user_id)
        try:
            await coins.credit(user_id, ENTRY_FEE, "mafia_refund",
                               source="mafia_lobby_refund")
        except Exception:
            logger.exception("mafia lobby refund failed for %s", user_id)
        if not room["players"]:
            destroy(room["id"])
            return True
        if room["host_id"] == user_id:
            room["host_id"] = next(iter(room["players"]))
            room["players"][room["host_id"]]["is_host"] = True
        room["last_activity"] = utcnow()
        broadcast(room)
        return False

    p = room["players"][user_id]
    if p["alive"]:
        p["alive"] = False
        p["death_reason"] = "left"
        p["died_on"] = room["day_number"]
        if room["phase"] == "day_vote":
            room["votes"].pop(user_id, None)
    room["paid"].discard(user_id)
    room["last_activity"] = utcnow()

    winner = engine.check_winner(room)
    if winner:
        _mark_finished(room, winner, "abandoned")
        await _pay_rewards(room)
        broadcast(room, event={"t": "phase", "phase": "finished"})
        return False

    if not engine.alive_players(room):
        destroy(room["id"])
        return True
    broadcast(room)
    return False

async def kill_room(room: dict, user_id: int) -> None:
    require_member(room, user_id)
    if room["host_id"] != user_id:
        raise RoomError(403, "NOT_HOST", "Only the host can close the room")
    if room["phase"] == "lobby":
        await _refund_and_destroy(room)
        return
    winner = "mafia" if engine.alive_mafia(room) else "town"
    _mark_finished(room, winner, "abandoned")
    await _pay_rewards(room)
    broadcast(room, event={"t": "phase", "phase": "finished"})


async def start(room: dict, user_id: int) -> None:
    require_member(room, user_id)
    if room["host_id"] != user_id:
        raise RoomError(403, "NOT_HOST", "Only the host can start")
    if room["phase"] != "lobby":
        raise RoomError(400, "GAME_STARTED", "Game already started")
    engine.start_game(room)
    _enter_phase(room, "night")
    broadcast(room, event={"t": "phase", "phase": "night", "day_number": 1})


async def night_action(room: dict, user_id: int, target_id: int,
                       force: bool = False) -> None:
    roles.validate_night_action(room, user_id, target_id)
    role = room["players"][user_id]["role"]
    acts = room["night_actions"]
    if role in roles.MAFIA_TEAM:
        acts.setdefault("kill", {})[user_id] = target_id
        if force and role == roles.DON and not room["don_power_used"]:
            acts.setdefault("redirect", {})[user_id] = target_id
    elif role == roles.DETECTIVE:
        acts.setdefault("check", {})[user_id] = target_id
    elif role == roles.DOCTOR:
        acts.setdefault("save", {})[user_id] = target_id
    room["last_activity"] = utcnow()
    broadcast(room)
    if not engine.night_pending_actors(room):
        _schedule_early(room, NIGHT_EARLY_END)


async def vote(room: dict, user_id: int, target_id) -> None:
    engine.cast_vote(room, user_id, target_id)
    room["last_activity"] = utcnow()
    broadcast(room)
    if _all_voted(room):
        _schedule_early(room, VOTE_EARLY_END)


def _all_voted(room: dict) -> bool:
    for pid, p in room["players"].items():
        if p["alive"] and pid not in room["votes"]:
            return False
    return True


def _schedule_early(room: dict, delay: float) -> None:
    room["_phase_gen"] += 1
    gen = room["_phase_gen"]
    asyncio.get_event_loop().create_task(
        _early_timer_later(room["id"], gen, delay))


async def _early_timer_later(room_id: str, gen: int, delay: float) -> None:
    await asyncio.sleep(delay)
    room = ROOMS.get(room_id)
    if not room or room.get("_phase_gen") != gen:
        return
    if room["phase"] == "night" and not engine.night_pending_actors(room):
        await advance_phase(room)
    elif room["phase"] == "day_vote" and _all_voted(room):
        await advance_phase(room)


def _enter_phase(room: dict, phase: str) -> None:
    room["phase"] = phase
    room["phase_started_at"] = utcnow()
    dur = engine.PHASE_DURATIONS.get(phase)
    room["phase_ends_at"] = utcnow() + timedelta(seconds=dur) if dur else None
    room["last_activity"] = utcnow()
    _schedule_phase_timer(room)


def _schedule_phase_timer(room: dict) -> None:
    dur = engine.PHASE_DURATIONS.get(room["phase"])
    if not dur:
        return
    room["_phase_gen"] += 1
    gen = room["_phase_gen"]
    asyncio.get_event_loop().create_task(
        _phase_timer_later(room["id"], gen, dur))


async def _phase_timer_later(room_id: str, gen: int, delay: float) -> None:
    await asyncio.sleep(delay)
    room = ROOMS.get(room_id)
    if not room or room.get("_phase_gen") != gen:
        return
    if room["phase"] == "finished":
        return
    await advance_phase(room)


async def advance_phase(room: dict) -> None:
    prev = room["phase"]
    result = engine.next_phase(room)
    if result == "finished" or room["phase"] == "finished":
        _mark_finished(room, room["winner"], room["end_reason"] or "elimination")
        await _pay_rewards(room)
        broadcast(room, event={"t": "phase", "phase": "finished"})
        return
    if prev == "night" and room.get("last_night_result"):
        saved = room["last_night_result"].get("saved_id")
        room["doctor_last_save"] = saved if saved is not None else None
    _enter_phase(room, room["phase"])
    event = {"t": "phase", "phase": room["phase"], "day_number": room["day_number"]}
    if room["phase"] == "day_discuss" and room["pending_deaths"]:
        event["deaths"] = list(room["pending_deaths"])
    if room["phase"] == "resolution":
        event["vote_result"] = _vote_result_public(room)
    broadcast(room, event=event)


def _mark_finished(room: dict, winner: str | None, reason: str) -> None:
    room["winner"] = winner
    room["end_reason"] = reason
    room["phase"] = "finished"
    room["finished_at"] = utcnow()
    room["phase_ends_at"] = None
    room["_phase_gen"] += 1


async def _pay_rewards(room: dict) -> None:
    winner = room["winner"]
    if not winner:
        room["rewards"] = None
        return
    amount = TOWN_REWARD if winner == "town" else MAFIA_REWARD
    winners = []
    for pid, p in room["players"].items():
        role = p.get("role")
        if not role:
            continue
        if (winner == "town" and not roles.is_mafia_side(role)) or \
           (winner == "mafia" and roles.is_mafia_side(role)):
            winners.append(pid)
    for pid in winners:
        try:
            await coins.credit(pid, amount, "mafia_win",
                               source=f"mafia_{winner}_win")
        except Exception:
            logger.exception("mafia reward failed for %s", pid)
    room["rewards"] = {"winner": winner, "amount": amount, "winners": winners}


def _vote_result_public(room: dict) -> dict | None:
    r = room.get("last_vote_result")
    if not r:
        return None
    return {
        "eliminated_id": r["eliminated_id"],
        "counts": {str(k): v for k, v in r["tally"]["counts"].items()},
        "skip": r["tally"]["skip"],
    }


def send_chat(room: dict, user: dict, text: str, channel: str = "day") -> dict:
    uid = user["id"]
    require_member(room, uid)
    p = room["players"][uid]
    text = (text or "").strip()[:200]
    if not text:
        raise RoomError(400, "EMPTY_MSG", "Message is empty")
    if channel not in ("day", "mafia", "ghost"):
        channel = "day"
    if channel == "day":
        if room["phase"] not in ("day_discuss", "day_vote", "resolution"):
            raise RoomError(400, "CHAT_LOCKED", "Day chat opens during the day")
        if not p["alive"]:
            raise RoomError(403, "DEAD_QUIET", "Dead players chat in ghost channel")
    elif channel == "mafia":
        if not p.get("role") or not roles.is_mafia_side(p["role"]):
            raise RoomError(403, "NOT_MAFIA", "Mafia chat is private")
        if not p["alive"]:
            raise RoomError(403, "DEAD_QUIET", "Dead players chat in ghost channel")
    else:
        if p["alive"]:
            raise RoomError(403, "ALIVE_NO_GHOST", "Ghost chat is for the dead")

    msg = {"uid": uid, "name": p["name"], "text": text,
           "ts": utcnow().isoformat()}
    room["chat"][channel].append(msg)
    broadcast_channel(room, channel, {"t": "chat", "channel": channel, "msg": msg})
    return msg


def _channel_recipients(room: dict, channel: str) -> list[int]:
    out = []
    for uid, p in room["players"].items():
        if channel == "day":
            out.append(uid)
        elif channel == "mafia":
            if p.get("role") and roles.is_mafia_side(p["role"]):
                out.append(uid)
        elif channel == "ghost":
            if not p["alive"]:
                out.append(uid)
    return out


def broadcast_channel(room: dict, channel: str, event: dict) -> None:
    for uid in _channel_recipients(room, channel):
        for q in list(CONNS.get(room["id"], {}).get(uid, set())):
            try:
                q.put_nowait(event)
            except asyncio.QueueFull:
                pass


async def register_ws(room_id: str, user_id: int) -> tuple[dict, asyncio.Queue]:
    room = get(room_id)
    require_member(room, user_id)
    q: asyncio.Queue = asyncio.Queue(maxsize=64)
    CONNS.setdefault(room_id, {}).setdefault(user_id, set()).add(q)
    room["players"][user_id]["connected"] = True
    room["players"][user_id]["last_seen"] = utcnow()
    return room, q


def initial_payload(room: dict, user_id: int) -> dict:
    return {"t": "state", **serialize(room, user_id)}


def unregister_ws(room_id: str, user_id: int, q) -> None:
    socks = CONNS.get(room_id, {}).get(user_id)
    if socks:
        socks.discard(q)
    room = ROOMS.get(room_id)
    if not room or user_id not in room["players"]:
        return
    if not socks:
        room["players"][user_id]["connected"] = False
        room["players"][user_id]["last_seen"] = utcnow()
        broadcast(room)


def touch_seen(room_id: str, user_id: int) -> None:
    room = ROOMS.get(room_id)
    if room and user_id in room["players"]:
        room["players"][user_id]["last_seen"] = utcnow()
        room["players"][user_id]["connected"] = True


def broadcast(room: dict, event: dict | None = None) -> None:
    for uid, socks in list(CONNS.get(room["id"], {}).items()):
        if not socks or uid not in room["players"]:
            continue
        payload = {"t": "state", **serialize(room, uid)}
        if event:
            payload.update(event)
        for q in list(socks):
            try:
                q.put_nowait(payload)
            except asyncio.QueueFull:
                pass


def serialize(room: dict, viewer_id: int) -> dict:
    finished = room["phase"] == "finished"
    players_out = []
    for pid, p in room["players"].items():
        entry = engine.player_public_view(p, reveal_roles=finished)
        entry["host"] = pid == room["host_id"]
        players_out.append(entry)

    me = room["players"].get(viewer_id)
    mine: dict = {}
    partners: list = []
    if me:
        mine = {
            "role": me["role"],
            "role_info": roles.ROLE_INFO.get(me["role"], {}),
            "alive": me["alive"],
        }
        if me["role"] and roles.is_mafia_side(me["role"]):
            for pid, p in room["players"].items():
                if pid != viewer_id and p.get("role") and roles.is_mafia_side(p["role"]):
                    partners.append({
                        "id": pid, "name": p["name"],
                        "alive": p["alive"], "role": p["role"],
                    })
        if me["role"] == roles.DETECTIVE:
            mine["history"] = list(room.get("detective_history", []))
        if me["role"] == roles.DON:
            mine["don_power_used"] = room["don_power_used"]

    night: dict = {}
    if room["phase"] == "night" and me and me["alive"]:
        info = engine.collect_night_targets(room, viewer_id)
        pending = engine.night_pending_actors(room)
        night = {
            "action": info["action"],
            "targets": info["targets"],
            "acted": viewer_id not in pending,
            "pending_count": len(pending),
        }

    votes_out = None
    if room["phase"] in ("day_vote", "resolution"):
        votes_out = {str(v): t for v, t in room["votes"].items()}

    chat_out: dict = {"day": list(room["chat"]["day"])}
    if me and me.get("role") and roles.is_mafia_side(me["role"]):
        chat_out["mafia"] = list(room["chat"]["mafia"])
    if me and not me["alive"]:
        chat_out["ghost"] = list(room["chat"]["ghost"])

    return {
        "room_id": room["id"],
        "code": room["code"] if room["phase"] == "lobby" else None,
        "you_id": viewer_id,
        "host_id": room["host_id"],
        "phase": room["phase"],
        "day_number": room["day_number"],
        "phase_ends_at": room["phase_ends_at"].isoformat() if room["phase_ends_at"] else None,
        "players": players_out,
        "alive_count": engine.alive_count(room),
        "min_players": room["min_players"],
        "max_players": room["max_players"],
        "entry_fee": ENTRY_FEE,
        "you": mine,
        "mafia_partners": partners,
        "night": night,
        "votes": votes_out,
        "pending_deaths": list(room["pending_deaths"])
            if room["phase"] in ("day_discuss", "resolution") else [],
        "vote_result": _vote_result_public(room)
            if room["phase"] == "resolution" else None,
        "winner": room["winner"],
        "end_reason": room["end_reason"],
        "rewards": room["rewards"],
        "chat": chat_out,
    }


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
            await sweep_once()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("mafia sweeper error")


async def sweep_once(now=None) -> int:
    now = now or utcnow()
    destroyed = 0
    for room in list(ROOMS.values()):
        rid = room["id"]
        if room["phase"] == "finished":
            if room["finished_at"] and \
                    (now - room["finished_at"]).total_seconds() > FINISHED_TTL:
                destroy(rid)
                destroyed += 1
            continue
        if room["phase"] == "lobby":
            if (now - room["last_activity"]).total_seconds() > WAITING_TTL:
                await _refund_and_destroy(room)
                destroyed += 1
            continue
        connected = [p for p in room["players"].values() if p["connected"]]
        if not connected and \
                (now - room["last_activity"]).total_seconds() > ALL_GONE_TTL:
            destroy(rid)
            destroyed += 1
    return destroyed


async def _refund_and_destroy(room: dict) -> None:
    for uid in list(room["paid"]):
        try:
            await coins.credit(uid, ENTRY_FEE, "mafia_refund",
                               source="mafia_lobby_expire")
        except Exception:
            logger.exception("mafia lobby refund failed for %s", uid)
    destroy(room["id"])


def destroy(room_id: str) -> None:
    room = ROOMS.pop(room_id, None)
    CONNS.pop(room_id, None)
    if room:
        room["_phase_gen"] += 1
        room["players"].clear()
        for ch in room["chat"].values():
            ch.clear()


def stats() -> dict:
    live = [r for r in ROOMS.values() if r["phase"] != "finished"]
    return {
        "rooms_total": len(ROOMS),
        "rooms_live": len(live),
        "players_live": sum(len(r["players"]) for r in live),
    }
