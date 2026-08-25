"""UNO HTTP + WebSocket API.

Reuses the app's shared auth dependency, economy service, config and error
model. All game state lives in backend.app.uno.rooms (RAM only).
"""
import asyncio
import logging

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import BaseModel

from backend.app.auth import TgUser, get_current_user, validate_init_data
from backend.app.config import settings
from backend.app.services import coins
from backend.app.uno import rooms
from backend.app.utils import ApiError

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/uno", tags=["uno"])

CHARGE_TX = "uno_room"


def ws_auth(ws: WebSocket) -> TgUser:
    """Browser WebSockets cannot set headers -> accept token via query.
    Same validation as the shared header flow."""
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
    balance = await coins.get_balance(tg.id)
    return {
        "room_cost": settings.UNO_ROOM_COST,
        "min_players": rooms.MIN_PLAYERS,
        "max_players": rooms.MAX_PLAYERS,
        "bot_free": True,
        "balance": balance,
        "stats": rooms.stats(),
    }


class JoinBody(BaseModel):
    code: str = ""


class PlayBody(BaseModel):
    card_index: int
    chosen_color: str | None = None


class ChatBody(BaseModel):
    text: str = ""


@router.post("/bot")
async def create_bot_game(tg: TgUser = Depends(get_current_user)):
    """Free single-player game against the bot. No coins involved."""
    room = rooms.start_bot_game(tg.to_dict())
    return {"room_id": room["id"], "room": rooms.serialize(room, tg.id)}


@router.post("/rooms")
async def create_room(tg: TgUser = Depends(get_current_user)):
    """Create a multiplayer room. Charges UNO_ROOM_COST once; an existing
    open hosted/membership room is returned free (double-tap safe)."""
    existing = None
    for r in list(rooms.ROOMS.values()):
        if r["type"] == "multi" and r["status"] == "waiting" \
                and any(p["id"] == tg.id for p in r["players"]):
            existing = r
            break
    if existing:
        return {"room_id": existing["id"], "charged": 0,
                "room": rooms.serialize(existing, tg.id)}

    cost = settings.UNO_ROOM_COST
    balance_before = await coins.get_balance(tg.id)
    await coins.debit(tg.id, cost, CHARGE_TX, source="uno_room")
    try:
        room = rooms.create(tg.to_dict(), "multi")
    except ApiError:
        await coins.credit(tg.id, cost, "uno_refund", source="uno_room_refund")
        raise
    return {
        "room_id": room["id"], "code": room["code"], "charged": cost,
        "balance_before": balance_before,
        "room": rooms.serialize(room, tg.id),
    }


@router.post("/rooms/join")
async def join_room(body: JoinBody, tg: TgUser = Depends(get_current_user)):
    room = rooms.join(body.code, tg.to_dict())
    return {"room_id": room["id"], "room": rooms.serialize(room, tg.id)}


@router.get("/rooms/{rid}")
async def room_state(rid: str, tg: TgUser = Depends(get_current_user)):
    room = rooms.get(rid)
    rooms.require_member(room, tg.id)
    return {"room": rooms.serialize(room, tg.id)}


@router.post("/rooms/{rid}/start")
async def start_room(rid: str, tg: TgUser = Depends(get_current_user)):
    room = rooms.get(rid)
    rooms.start(room, tg.id)
    return {"room": rooms.serialize(room, tg.id)}


@router.post("/rooms/{rid}/leave")
async def leave_room(rid: str, tg: TgUser = Depends(get_current_user)):
    room = rooms.get(rid)
    rooms.leave(room, tg.id)
    gone = rooms.ROOMS.get(rid) is None
    return {"ok": True, "closed": gone}


@router.post("/rooms/{rid}/play")
async def play_card(rid: str, body: PlayBody, tg: TgUser = Depends(get_current_user)):
    room = rooms.get(rid)
    rooms.play(room, tg.id, body.card_index, body.chosen_color)
    return {"room": rooms.serialize(room, tg.id)}


@router.post("/rooms/{rid}/draw")
async def draw_card(rid: str, tg: TgUser = Depends(get_current_user)):
    room = rooms.get(rid)
    rooms.draw(room, tg.id)
    return {"room": rooms.serialize(room, tg.id)}


@router.post("/rooms/{rid}/pass")
async def pass_card(rid: str, tg: TgUser = Depends(get_current_user)):
    room = rooms.get(rid)
    rooms.pass_turn(room, tg.id)
    return {"room": rooms.serialize(room, tg.id)}


@router.post("/rooms/{rid}/chat")
async def chat(rid: str, body: ChatBody, tg: TgUser = Depends(get_current_user)):
    room = rooms.get(rid)
    msg = rooms.send_chat(room, tg.to_dict(), body.text)
    return {"msg": msg}


@router.websocket("/ws")
async def uno_ws(ws: WebSocket):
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
        logger.exception("uno ws handshake failed")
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
