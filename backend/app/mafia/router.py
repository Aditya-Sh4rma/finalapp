import asyncio
import logging

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import BaseModel

from backend.app.auth import TgUser, get_current_user, validate_init_data
from backend.app.config import settings
from backend.app.mafia import engine, rooms
from backend.app.utils import ApiError

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/mafia", tags=["mafia"])


def ws_auth(ws: WebSocket) -> TgUser:
    token = ws.query_params.get("token") or ""
    if token:
        return validate_init_data(token)
    if settings.DEV_MODE:
        dev = ws.query_params.get("dev_id") or ""
        if dev.lstrip("-").isdigit():
            return TgUser({"id": int(dev), "first_name": f"DevUser{dev}",
                           "username": f"dev_{dev}"})
    raise ApiError(401, "UNAUTHORIZED", "Missing WebSocket credentials")


@router.get("/config")
async def config(tg: TgUser = Depends(get_current_user)):
    active = None
    for r in rooms.ROOMS.values():
        if tg.id not in r["players"]:
            continue
        active = {
            "room_id": r["id"],
            "code": r["code"],
            "phase": r["phase"],
            "day_number": r["day_number"],
            "player_count": len(r["players"]),
            "max_players": r["max_players"],
            "alive_count": engine.alive_count(r),
        }
        break

    return {
        "entry_fee": rooms.ENTRY_FEE,
        "min_players": rooms.MIN_PLAYERS,
        "max_players": rooms.MAX_PLAYERS,
        "town_reward": rooms.TOWN_REWARD,
        "mafia_reward": rooms.MAFIA_REWARD,
        "phase_durations": rooms.engine.PHASE_DURATIONS,
        "balance": await rooms.coins.get_balance(tg.id),
        "stats": rooms.stats(),
        "active_room": active,
    }


class JoinBody(BaseModel):
    code: str = ""


class NightActionBody(BaseModel):
    target_id: int
    force: bool = False


class VoteBody(BaseModel):
    target_id: int | str


class ChatBody(BaseModel):
    text: str = ""
    channel: str = "day"


@router.post("/rooms")
async def create_room(tg: TgUser = Depends(get_current_user)):
    room = await rooms.create(tg.to_dict())
    return {
        "room_id": room["id"],
        "code": room["code"],
        "charged": rooms.ENTRY_FEE,
        "room": rooms.serialize(room, tg.id),
    }


@router.post("/rooms/join")
async def join_room(body: JoinBody, tg: TgUser = Depends(get_current_user)):
    room = await rooms.join(body.code, tg.to_dict())
    return {
        "room_id": room["id"],
        "code": room["code"],
        "room": rooms.serialize(room, tg.id),
    }


@router.get("/rooms/{rid}")
async def room_state(rid: str, tg: TgUser = Depends(get_current_user)):
    room = rooms.get(rid)
    rooms.require_member(room, tg.id)
    return {"room": rooms.serialize(room, tg.id)}


@router.post("/rooms/{rid}/start")
async def start_game(rid: str, tg: TgUser = Depends(get_current_user)):
    room = rooms.get(rid)
    await rooms.start(room, tg.id)
    return {"room": rooms.serialize(room, tg.id)}


@router.post("/rooms/{rid}/leave")
async def leave_room(rid: str, tg: TgUser = Depends(get_current_user)):
    room = rooms.get(rid)
    closed = await rooms.leave(room, tg.id)
    return {"ok": True, "closed": closed}


@router.post("/rooms/{rid}/kill")
async def kill_room(rid: str, tg: TgUser = Depends(get_current_user)):
    room = rooms.get(rid)
    await rooms.kill_room(room, tg.id)
    return {"ok": True, "closed": True}


@router.post("/rooms/{rid}/night-action")
async def submit_night_action(rid: str, body: NightActionBody,
                              tg: TgUser = Depends(get_current_user)):
    room = rooms.get(rid)
    rooms.require_member(room, tg.id)
    await rooms.night_action(room, tg.id, body.target_id, body.force)
    return {"ok": True}


@router.post("/rooms/{rid}/vote")
async def submit_vote(rid: str, body: VoteBody,
                      tg: TgUser = Depends(get_current_user)):
    room = rooms.get(rid)
    rooms.require_member(room, tg.id)
    rooms.vote(room, tg.id, body.target_id)
    return {"ok": True}


@router.post("/rooms/{rid}/chat")
async def send_chat(rid: str, body: ChatBody,
                    tg: TgUser = Depends(get_current_user)):
    room = rooms.get(rid)
    msg = rooms.send_chat(room, tg.to_dict(), body.text, body.channel)
    return {"msg": msg}


@router.websocket("/ws")
async def mafia_ws(ws: WebSocket):
    await ws.accept()
    try:
        user = ws_auth(ws)
        room, q = await rooms.register_ws(ws.query_params.get("room", ""), user.id)
    except (ApiError, HTTPException) as e:
        detail = getattr(e, "detail", "Unauthorized")
        try:
            await ws.send_json({"t": "error", "detail": str(detail),
                                "code": getattr(e, "code", "UNAUTHORIZED")})
        except Exception:
            pass
        await ws.close(code=4403)
        return
    except Exception:
        logger.exception("mafia ws handshake failed")
        await ws.close(code=1011)
        return

    async def sender():
        first = rooms.initial_payload(room, user.id)
        await ws.send_json(first)
        while True:
            payload = await q.get()
            await ws.send_json(payload)

    async def receiver():
        while True:
            raw = await ws.receive_text()
            if raw == "ping":
                rooms.touch_seen(room["id"], user.id)

    send_task = asyncio.get_event_loop().create_task(sender())
    try:
        recv_task = asyncio.get_event_loop().create_task(receiver())
        done, pending = await asyncio.wait(
            {send_task, recv_task}, return_when=asyncio.FIRST_EXCEPTION)
        for t in pending:
            t.cancel()
    except WebSocketDisconnect:
        pass
    finally:
        send_task.cancel()
        rooms.unregister_ws(room["id"], user.id, q)
        try:
            await ws.close()
        except Exception:
            pass
