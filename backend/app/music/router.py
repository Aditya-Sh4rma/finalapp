import asyncio
import logging
import os
import time

from fastapi import APIRouter, Depends, HTTPException, WebSocket
from fastapi.responses import FileResponse
from pydantic import BaseModel

from backend.app.auth import (
    TgUser, get_current_user, validate_init_data, dev_auth_from_values,
)
from backend.app.config import settings
from backend.app.music import player, rooms
from backend.app.utils import ApiError, clean_username, utcnow

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/music", tags=["music"])

PONG_TIMEOUT = 90.0


async def ws_auth(ws: WebSocket) -> TgUser:
    token = ws.query_params.get("token") or ""
    if token:
        return await validate_init_data(token)
    if settings.DEV_MODE:
        return dev_auth_from_values(
            ws.query_params.get("dev_id"), ws.query_params.get("dev_key"))
    raise ApiError(401, "UNAUTHORIZED", "Missing WebSocket credentials")


@router.get("/rooms/stats")
async def rooms_stats():
    return rooms.stats()


class CreateBody(BaseModel):
    name: str = ""
    visibility: str = "private"
    invite_ids: list[int] = []


@router.post("/rooms")
async def create_room(body: CreateBody, tg: TgUser = Depends(get_current_user)):
    room = await rooms.create(tg.to_dict(), body.name or None, body.visibility)
    if body.invite_ids:
        try:
            await rooms.invite(room, tg.id, body.invite_ids)
        except rooms.RoomError:
            pass
    return {
        "room_id": room["id"],
        "code": room["code"],
        "room": rooms.serialize(room, tg.id),
    }


@router.get("/rooms")
async def list_rooms(tg: TgUser = Depends(get_current_user)):
    # Membership-only. There is no public room directory.
    return rooms.list_my_rooms(tg.id)


@router.post("/rooms/{rid}/join")
async def join_room_by_id(rid: str, tg: TgUser = Depends(get_current_user)):
    room = await rooms.join_room(rid, tg.to_dict())
    return {
        "room_id": room["id"],
        "code": room["code"],
        "room": rooms.serialize(room, tg.id),
    }


class InviteBody(BaseModel):
    user_ids: list[int] = []


@router.post("/rooms/{rid}/invite")
async def invite_players(rid: str, body: InviteBody,
                         tg: TgUser = Depends(get_current_user)):
    room = rooms.get(rid)
    added = await rooms.invite(room, tg.id, body.user_ids)
    return {"invited": added, "count": len(added)}


@router.post("/rooms/{rid}/invite/decline")
async def decline_room_invite(rid: str, tg: TgUser = Depends(get_current_user)):
    removed = await rooms.decline_invite(rid, tg.id)
    return {"ok": True, "removed": removed}


class AdvanceBody(BaseModel):
    video_id: str = ""
    started_at: str = ""


@router.post("/rooms/{rid}/advance")
async def advance_room(rid: str, body: AdvanceBody,
                       tg: TgUser = Depends(get_current_user)):
    """Browser says the audio ended; advance only that exact song."""
    room = rooms.get(rid)
    if tg.id not in room["members"]:
        raise ApiError(403, "NOT_IN_ROOM", "You are not in this room")
    moved = await player.advance_after_end(
        room, body.video_id, body.started_at)
    return {"ok": True, "advanced": moved}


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


@router.get("/rooms/mine")
async def my_room(tg: TgUser = Depends(get_current_user)):
    data = rooms.list_my_rooms(tg.id)
    room = rooms.find_room_of(tg.id)
    resume = None
    if room is not None:
        cur = room["current"]
        resume = {
            "room_id": room["id"],
            "code": room["code"],
            "room_name": room.get("name", "Music Room"),
            "host_id": room["host_id"],
            "is_host": room["host_id"] == tg.id,
            "listeners": len(room["members"]),
            "playing": bool(cur),
            "paused": bool(cur and cur.get("paused")),
            "now_playing": (cur or {}).get("title"),
        }
    return {"room": resume, "items": data["items"], "total": data["total"]}


@router.get("/rooms/{rid}")
async def room_state(rid: str, tg: TgUser = Depends(get_current_user)):
    room = rooms.get(rid)
    if tg.id not in room["members"]:
        if room["host_id"] == tg.id:
            room["members"][tg.id] = {
                "id": tg.id,
                "name": (clean_username(tg.first_name, tg.id)
                         or f"Player {tg.id}"),
                "connected": False,
                "last_seen": utcnow(),
            }
            room["last_activity"] = utcnow()
        else:
            room = await rooms.join_room(rid, tg.to_dict())
    rooms._revoke_grace(room, tg.id)
    return {"room": rooms.serialize(room, tg.id)}


@router.post("/rooms/{rid}/leave")
async def leave_room(rid: str, tg: TgUser = Depends(get_current_user)):
    room = rooms.get(rid)
    closed = await rooms.leave(room, tg.id)
    return {"ok": True, "closed": closed}


class ChatBody(BaseModel):
    text: str = ""


@router.post("/rooms/{rid}/leave-beacon")
async def leave_beacon(rid: str, token: str = "", dev_id: str = "",
                       dev_key: str = "", soft: str = ""):
    try:
        if token:
            user = await validate_init_data(token)
        elif settings.DEV_MODE:
            user = dev_auth_from_values(dev_id, dev_key)
        else:
            return {"ok": False}
    except Exception:
        return {"ok": False}
    room = rooms.ROOMS.get(rid)
    if room and user.id in room["members"]:
        if soft == "1":
            await rooms.soft_leave(room, user.id)
        else:
            await rooms.leave(room, user.id)
    return {"ok": True}


@router.post("/rooms/{rid}/chat")
async def send_chat(rid: str, body: ChatBody,
                    tg: TgUser = Depends(get_current_user)):
    room = rooms.get(rid)
    if tg.id not in room["members"]:
        raise ApiError(403, "NOT_IN_ROOM", "You are not in this room")
    rooms._revoke_grace(room, tg.id)
    msg = await rooms.chat_message(room, tg.to_dict(), body.text)
    return {"msg": msg}


ALLOWED_ACTIONS = {"skip", "pause", "end", "play", "vplay", "queue", "help", "now", "room"}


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
                       f"Unknown action. Allowed: {', '.join(sorted(ALLOWED_ACTIONS))}")

    rooms._revoke_grace(room, tg.id)
    rooms.run_action(room, tg.to_dict(), action, (body.query or "").strip()[:100])
    return {"ok": True}


@router.websocket("/ws")
async def music_ws(ws: WebSocket):
    await ws.accept()
    try:
        user = await ws_auth(ws)
        room, q = await rooms.register_ws(
            ws.query_params.get("room", ""), user.id)
    except (ApiError, HTTPException) as e:
        detail = getattr(e, "detail", "Unauthorized")
        try:
            await ws.send_json({"t": "error", "detail": str(detail),
                                "code": getattr(e, "code", "UNAUTHORIZED")})
        except Exception:
            pass
        try:
            await ws.close(code=4403)
        except Exception:
            pass
        return
    except Exception:
        logger.exception("music ws handshake failed")
        try:
            await ws.close(code=1011)
        except Exception:
            pass
        return

    rid = room["id"]
    uid = user.id
    alive = {"last_msg": time.monotonic()}

    async def sender():
        first = {"t": "state", **rooms.serialize(room, uid)}
        await ws.send_json(first)
        while True:
            payload = await q.get()
            await ws.send_json(payload)

    async def receiver():
        while True:
            raw = await ws.receive_text()
            alive["last_msg"] = time.monotonic()
            if raw == "ping":
                rooms.touch_seen(rid, uid)
                try:
                    q.put_nowait({"t": "pong"})
                except Exception:
                    pass

    async def watchdog():
        while True:
            await asyncio.sleep(30)
            if time.monotonic() - alive["last_msg"] > PONG_TIMEOUT:
                try:
                    await ws.close(code=4408, reason="ping timeout")
                except Exception:
                    pass
                return

    send_task = asyncio.create_task(sender())
    recv_task = asyncio.create_task(receiver())
    watch_task = asyncio.create_task(watchdog())
    try:
        await asyncio.wait(
            {send_task, recv_task, watch_task},
            return_when=asyncio.FIRST_COMPLETED)
    finally:
        for t in (send_task, recv_task, watch_task):
            t.cancel()
        for t in (send_task, recv_task, watch_task):
            try:
                if t.done() and not t.cancelled() and t.exception():
                    logger.debug("ws task ended: %s", t.exception())
            except Exception:
                pass
        rooms.unregister_ws(rid, uid, q)
        try:
            await ws.close()
        except Exception:
            pass


def _sniff_mime(path: str, mode: str) -> str:
    try:
        with open(path, "rb") as f:
            head = f.read(12)
    except Exception:
        return "video/mp4" if mode == "video" else "audio/mpeg"

    if head[:3] == b"ID3":
        return "audio/mpeg"
    if len(head) >= 2 and head[0] == 0xFF and (head[1] & 0xE0) == 0xE0:
        return "audio/mpeg"
    if head[4:8] == b"ftyp":
        if head[8:12] in (b"M4A ", b"M4B ", b"M4P "):
            return "audio/mp4"
        return "video/mp4" if mode == "video" else "audio/mp4"
    if head[:4] == b"OggS":
        return "audio/ogg"
    if head[:4] == b"fLaC":
        return "audio/flac"
    if head[:4] == b"\x1a\x45\xdf\xa3":
        return "video/webm"
    if head[:4] == b"RIFF" and head[8:12] == b"WAVE":
        return "audio/wav"
    return "video/mp4" if mode == "video" else "audio/mpeg"


@router.get("/stream/{video_id}")
async def stream_media(video_id: str, mode: str = "audio"):
    from backend.app.music import downloader

    vid = downloader._clean_id(video_id)
    m = "video" if mode == "video" else "audio"
    if not downloader.has_audio(vid, mode=m):
        path = await downloader.get_audio(vid, mode=m)
    else:
        path = downloader._cache_path(vid, mode=m)
    if not path or not os.path.exists(path):
        raise HTTPException(status_code=404, detail="Media not available")

    content_type = _sniff_mime(path, m)

    return FileResponse(
        path,
        media_type=content_type,
        headers={
            "Accept-Ranges": "bytes",
            "Cache-Control": "public, max-age=86400",
        })
