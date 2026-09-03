import asyncio
import logging
import os
import re

from fastapi import APIRouter, Depends, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import Response
from pydantic import BaseModel

from backend.app.auth import TgUser, get_current_user, validate_init_data
from backend.app.config import settings
from backend.app.music import rooms
from backend.app.utils import ApiError

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/music", tags=["music"])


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


@router.get("/rooms/stats")
async def rooms_stats():
    return rooms.stats()


class CreateBody(BaseModel):
    name: str = ""


@router.post("/rooms")
async def create_room(body: CreateBody, tg: TgUser = Depends(get_current_user)):
    room = await rooms.create(tg.to_dict(), body.name or None)
    return {
        "room_id": room["id"],
        "code": room["code"],
        "room": rooms.serialize(room, tg.id),
    }


class JoinBody(BaseModel):
    code: str = ""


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
    if tg.id not in room["members"]:
        raise ApiError(403, "NOT_IN_ROOM", "You are not in this room")
    return {"room": rooms.serialize(room, tg.id)}


@router.post("/rooms/{rid}/leave")
async def leave_room(rid: str, tg: TgUser = Depends(get_current_user)):
    room = rooms.get(rid)
    closed = await rooms.leave(room, tg.id)
    return {"ok": True, "closed": closed}


class ChatBody(BaseModel):
    text: str = ""

@router.post("/rooms/{rid}/leave-beacon")
async def leave_beacon(rid: str, token: str = "", dev_id: str = ""):
    """sendBeacon wala auto-leave — miniapp band hone pe.
    sendBeacon Authorization headers nahi bhej sakta, isliye
    token query param me aata hai."""
    try:
        if token:
            user = validate_init_data(token)
        elif settings.DEV_MODE and dev_id.lstrip("-").isdigit():
            user = TgUser({"id": int(dev_id), "first_name": f"DevUser{dev_id}",
                           "username": f"dev_{dev_id}"})
        else:
            return {"ok": False}
    except Exception:
        return {"ok": False}
    room = rooms.ROOMS.get(rid)
    if room and user.id in room["members"]:
        await rooms.leave(room, user.id)
    return {"ok": True}

@router.post("/rooms/{rid}/chat")
async def send_chat(rid: str, body: ChatBody,
                    tg: TgUser = Depends(get_current_user)):
    room = rooms.get(rid)
    if tg.id not in room["members"]:
        raise ApiError(403, "NOT_IN_ROOM", "You are not in this room")
    msg = await rooms.chat_message(room, tg.to_dict(), body.text)
    return {"msg": msg}


ALLOWED_ACTIONS = {"skip", "pause", "end", "play", "vplay"}


class CommandBody(BaseModel):
    action: str = ""
    query: str = ""


@router.post("/rooms/{rid}/command")
async def send_command(rid: str, body: CommandBody,
                       tg: TgUser = Depends(get_current_user)):
    room = rooms.get(rid)
    if tg.id not in room["members"]:
        raise ApiError(403, "NOT_IN_ROOM", "You are not in this room")

    action = (body.action or "").strip().lower()
    if action not in ALLOWED_ACTIONS:
        raise ApiError(400, "BAD_ACTION",
                       f"Unknown action — allowed: {', '.join(sorted(ALLOWED_ACTIONS))}")

    rooms.run_action(room, tg.to_dict(), action, (body.query or "").strip()[:100])
    return {"ok": True}


@router.websocket("/ws")
async def music_ws(ws: WebSocket):
    await ws.accept()
    try:
        user = ws_auth(ws)
        room, q = await rooms.register_ws(
            ws.query_params.get("room", ""), user.id)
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
        logger.exception("music ws handshake failed")
        await ws.close(code=1011)
        return

    async def sender():
        first = {"t": "state", **rooms.serialize(room, user.id)}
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


@router.get("/stream/{video_id}")
async def stream_media(video_id: str, request: Request,
                       mode: str = "audio"):
    """Public media stream with Range support.
    Browser audio/video elements cannot send auth headers."""
    from backend.app.music import downloader

    vid = downloader._clean_id(video_id)
    m = "video" if mode == "video" else "audio"
    path = downloader._cache_path(vid, mode=m)
    if not (os.path.exists(path) and os.path.getsize(path) > 10000):
        path = await downloader.get_audio(vid, mode=m)
    if not path or not os.path.exists(path):
        raise HTTPException(status_code=404, detail="Media not available")

    size = os.path.getsize(path)
    range_header = request.headers.get("range")
    content_type = "video/mp4" if m == "video" else "audio/mpeg"

    if range_header:
        match = re.match(r"bytes=(\d*)-(\d*)", range_header)
        if match:
            start = int(match.group(1) or 0)
            end = int(match.group(2) or size - 1)
            end = min(end, size - 1)
            if start > end or start >= size:
                return Response(status_code=416, headers={
                    "Content-Range": f"bytes */{size}"})

            with open(path, "rb") as f:
                f.seek(start)
                data = f.read(end - start + 1)

            return Response(
                content=data,
                status_code=206,
                media_type=content_type,
                headers={
                    "Content-Range": f"bytes {start}-{end}/{size}",
                    "Accept-Ranges": "bytes",
                    "Content-Length": str(end - start + 1),
                    "Cache-Control": "public, max-age=86400",
                })

    with open(path, "rb") as f:
        data = f.read()

    return Response(
        content=data,
        media_type=content_type,
        headers={
            "Accept-Ranges": "bytes",
            "Content-Length": str(size),
            "Cache-Control": "public, max-age=86400",
        })
