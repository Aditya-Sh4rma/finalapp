import asyncio
import logging
import os
import time

from fastapi import APIRouter, Depends, HTTPException, WebSocket
from fastapi.responses import FileResponse
from pydantic import BaseModel

from backend.app.auth import TgUser, get_current_user, validate_init_data
from backend.app.config import settings
from backend.app.music import rooms
from backend.app.utils import ApiError

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/music", tags=["music"])

# WS zombie timeout — mini-player.js ke PONG_TIMEOUT (90s) ke barabar.
# Client 90s tak koi bhi message (ping/pong/state) nahi bhej/payi
# to connection dead maan kar band — stale clients ka fix.
PONG_TIMEOUT = 90.0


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
    # P3 FIX: reload ke baad wapas aaya — soft-leave grace TURANT
    # revoke. (WS baad mein connect hoga; ye pehla touch hai.)
    rooms._revoke_grace(room, tg.id)
    return {"room": rooms.serialize(room, tg.id)}


@router.post("/rooms/{rid}/leave")
async def leave_room(rid: str, tg: TgUser = Depends(get_current_user)):
    room = rooms.get(rid)
    closed = await rooms.leave(room, tg.id)   # instant leave (explicit LEAVE button)
    return {"ok": True, "closed": closed}


class ChatBody(BaseModel):
    text: str = ""


@router.post("/rooms/{rid}/leave-beacon")
async def leave_beacon(rid: str, token: str = "", dev_id: str = "", soft: str = ""):
    """sendBeacon wala auto-leave — miniapp band/reload hone pe.
    sendBeacon Authorization headers nahi bhej sakta, isliye
    token query param me aata hai.

    P3 FIX: soft=1 → rooms.soft_leave() (grace 45s — reload pe room
    band NAHI hota). soft ke bina = purana instant leave
    (compatibility). mini-player.js ab soft=1 bhejta hai.
    """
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
    # P3: active user — grace revoke
    rooms._revoke_grace(room, tg.id)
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

    # P3: active user — grace revoke
    rooms._revoke_grace(room, tg.id)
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
    # mutable state — receiver updates, watchdog reads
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
                # FIX: pong reply — client zombie-detection ke liye
                # (mini-player.js ab 90s no-message par WS close karta hai)
                try:
                    await ws.send_json({"t": "pong"})
                except Exception:
                    return

    async def watchdog():
        """FIX 🔴: zombie connection kill. Telegram WebView background
        hone par WS half-dead ho jata tha (onclose fire nahi hota) —
        member connected dikhta rehta tha, listeners count galat,
        stale client hamesha jam jata tha. Ab 90s silence = close,
        receiver exception = cleanup, reconnect/polling fallback."""
        while True:
            await asyncio.sleep(30)
            if time.monotonic() - alive["last_msg"] > PONG_TIMEOUT:
                try:
                    await ws.close(code=4408, reason="ping timeout")
                except Exception:
                    pass
                return

    # FIX: create_task (deprecated get_event_loop() ki jagah)
    send_task = asyncio.create_task(sender())
    recv_task = asyncio.create_task(receiver())
    watch_task = asyncio.create_task(watchdog())
    try:
        # FIX: FIRST_COMPLETED — pehle FIRST_EXCEPTION tha, par
        # asyncio.wait task exceptions RAISE nahi karta (wo
        # completed tasks me return hote hain) — isliye purana
        # `except WebSocketDisconnect` DEAD CODE tha (kabhi nahi
        # chalta tha). Ab: koi bhi task khatam = connection band.
        await asyncio.wait(
            {send_task, recv_task, watch_task},
            return_when=asyncio.FIRST_COMPLETED)
    finally:
        for t in (send_task, recv_task, watch_task):
            t.cancel()
        # FIX: task exceptions retrieve — warna asyncio
        # "exception was never retrieved" warnings se log bhar jata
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


# ============================================================
# MEDIA STREAM — P0 FIX 🔴
# ============================================================
# PEHLE (purana code):
#   with open(path, "rb") as f: data = f.read()
#   → POORA file RAM me (100-300MB video per user! = OOM)
#   → SYNC read async endpoint me → EVENT LOOP FREEZE
#     (ek user ka video seek = DOOSRE rooms ke WS/broadcast stall)
#   → browsers Range: bytes=0- bhejte hain = full-file path hi
#     normal path tha!
#
# AB: FileResponse —
#   → disk se chunked async streaming (zero RAM buffering)
#   → built-in Range support (206 partial, Starlette >= 0.33)
#   → ETag/Last-Modified free bonus (browser 304 caching)
#   NOTE: Starlette < 0.33 ho to Range support nahi — full 200
#   response jayega (browsers handle kar lete hain, bas seek
#   efficient nahi). `pip install -U fastapi` kar lena.
# ============================================================

def _sniff_mime(path: str, mode: str) -> str:
    """FIX 🔴: file ke pehle bytes se REAL container detect karo.
    Extension/param par bharosa GALAT tha — download API kabhi
    webm/m4a bhej deti hai .mp3 naam ke file me. Galat MIME +
    Safari/iOS ka strict decoding = song 'Now playing' dikhta hai,
    progress chalta hai, awaaz KABHI nahi aati (silent failure)."""
    try:
        with open(path, "rb") as f:
            head = f.read(12)
    except Exception:
        return "video/mp4" if mode == "video" else "audio/mpeg"

    # MP3: ID3v2 header ya MPEG frame sync (0xFFEx)
    if head[:3] == b"ID3":
        return "audio/mpeg"
    if len(head) >= 2 and head[0] == 0xFF and (head[1] & 0xE0) == 0xE0:
        return "audio/mpeg"
    # MP4 family: "ftyp" at 4..8, brand at 8..12
    if head[4:8] == b"ftyp":
        if head[8:12] in (b"M4A ", b"M4B ", b"M4P "):
            return "audio/mp4"       # AAC — Safari-safe
        return "video/mp4" if mode == "video" else "audio/mp4"
    if head[:4] == b"OggS":
        return "audio/ogg"
    if head[:4] == b"fLaC":
        return "audio/flac"
    if head[:4] == b"\x1a\x45\xdf\xa3":
        return "video/webm"          # EBML (webm/matroska)
    if head[:4] == b"RIFF" and head[8:12] == b"WAVE":
        return "audio/wav"
    # unknown — old fallback
    return "video/mp4" if mode == "video" else "audio/mpeg"


@router.get("/stream/{video_id}")
async def stream_media(video_id: str, mode: str = "audio"):
    """Media stream — FileResponse (async chunked, Range support,
    zero RAM). Browser audio/video elements auth headers nahi bhej
    sakte isliye public hai (waise pehle bhi tha)."""
    from backend.app.music import downloader

    vid = downloader._clean_id(video_id)
    m = "video" if mode == "video" else "audio"
    path = downloader._cache_path(vid, mode=m)
    if not (os.path.exists(path) and os.path.getsize(path) > 10000):
        # cache miss — on-demand download (downloader fix ke baad
        # max 90s, dedup-lock ke saath)
        path = await downloader.get_audio(vid, mode=m)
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
