import asyncio
import re
import time

from backend.app.config import settings
from backend.app.db import global_messages, miniapp_users
from backend.app.utils import ApiError, clean_username, iso, utcnow

_MAX_TEXT = settings.CHAT_MAX_MESSAGE_LENGTH
_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

_last_msg = {}
_bg_tasks: set[asyncio.Task] = set()


def _spawn(coro) -> None:
    """Run side effects (like bot DMs) without blocking the API response."""
    task = asyncio.create_task(coro)
    _bg_tasks.add(task)
    task.add_done_callback(_bg_tasks.discard)


def sanitize(text: str) -> str:
    return _CTRL_RE.sub("", text).strip()


def serialize_message(doc: dict) -> dict:
    return {
        "id": str(doc["_id"]),
        "user_id": doc["user_id"],
        "name": clean_username(
            doc.get("name"), doc.get("user_id")) or "Player",
        "username": clean_username(doc.get("username"), doc.get("user_id")) or None,
        "photo_url": doc.get("photo_url"),
        "text": doc.get("text"),
        "message_type": doc.get("message_type", "text"),
        "sticker_id": doc.get("sticker_id"),
        "sticker_pack_id": doc.get("sticker_pack_id"),
        "sticker_url": doc.get("sticker_url"),
        "sticker_is_video": doc.get("sticker_is_video"),
        "reply_to_message_id": doc.get("reply_to_message_id"),
        "reply_preview": doc.get("reply_preview"),
        "created_at": iso(doc.get("created_at")),
    }


async def send_global(me, text: str | None = None, *,
                      reply_to_message_id: str | None = None,
                      sticker_id: str | None = None,
                      sticker_pack_id: str | None = None) -> dict:
    now = utcnow()
    last = _last_msg.get(me.id)
    if last and (now - last).total_seconds() < 1.0:
        raise ApiError(429, "TOO_FAST", "You're sending messages too fast")
    _last_msg[me.id] = now

    msg_type = "text"
    sticker_url = None
    sticker_is_video = False

    if sticker_id:
        from backend.app.services.stickers import fetch_sticker_set
        entry = await fetch_sticker_set(sticker_pack_id)
        if not entry or not entry.get("stickers"):
            raise ApiError(400, "INVALID_PACK", "Sticker pack not found")
        match = None
        for s in entry["stickers"]:
            if s["id"] == sticker_id:
                match = s
                break
        if not match:
            raise ApiError(400, "INVALID_STICKER", "Sticker not found in pack")
        msg_type = "sticker"
        sticker_url = match["url"]
        sticker_is_video = bool(match.get("is_video"))

    if not text and msg_type != "sticker":
        raise ApiError(400, "EMPTY_MESSAGE", "Message cannot be empty")

    if text:
        text = sanitize(text[: _MAX_TEXT * 2])
        if not text:
            raise ApiError(400, "EMPTY_MESSAGE", "Message cannot be empty")
        if len(text) > _MAX_TEXT:
            raise ApiError(400, "MESSAGE_TOO_LONG", f"Max {_MAX_TEXT} characters")

    reply_preview = None
    reply_target_user = None
    if reply_to_message_id:
        try:
            from bson import ObjectId as _OID
            orig = await global_messages.find_one({"_id": _OID(reply_to_message_id)})
            if orig:
                reply_preview = {
                    "id": str(orig["_id"]),
                    "name": (orig.get("name") or "Player")[:32],
                    "text": (orig.get("text") or "")[:80],
                    "message_type": orig.get("message_type", "text"),
                }
                if orig.get("user_id") != me.id:
                    reply_target_user = orig["user_id"]
            else:
                reply_preview = {"unavailable": True}
        except Exception:
            reply_preview = None
        if reply_preview is None:
            reply_to_message_id = None

    doc = {
        "user_id": me.id,
        "name": (clean_username(me.first_name, me.id)
                 or f"Player {me.id}")[:64],
        "username": clean_username(me.username, me.id) or None,
        "photo_url": (me.photo_url or None),
        "text": text,
        "message_type": msg_type,
        "sticker_id": sticker_id if sticker_id else None,
        "sticker_pack_id": sticker_pack_id if sticker_id else None,
        "sticker_url": sticker_url,
        "sticker_is_video": sticker_is_video if sticker_id else None,
        "reply_to_message_id": reply_to_message_id,
        "reply_preview": reply_preview,
        "created_at": now,
    }
    res = await global_messages.insert_one(doc)

    # bot DM notification to the replied-to user (6h edit window, resets on read)
    if reply_target_user:
        from backend.app.services import bot_notify
        _spawn(bot_notify.notify_global_reply(reply_target_user, doc["name"]))

    await miniapp_users.update_one(
        {"telegram_id": me.id},
        {"$max": {"global_chat_last_read": now},
         "$set": {"miniapp_photo_url": me.photo_url or None}},
        upsert=True,
    )
    from backend.app.services.profile_view import profile_card

    ma = await miniapp_users.find_one({"telegram_id": me.id})
    card = await profile_card(ma or {
        "telegram_id": me.id,
        "first_name": me.first_name,
        "username": me.username,
    })
    doc["name"] = card["name"]
    doc["username"] = card["username"] or None
    doc["photo_url"] = card["photo_url"]
    doc["_id"] = res.inserted_id
    return serialize_message(doc)


async def list_global(after_iso: str | None = None,
                      before_iso: str | None = None,
                      limit: int = 50) -> list[dict]:
    flt = {}
    from datetime import datetime

    def parse(v):
        return datetime.fromisoformat(v.replace("Z", "+00:00"))

    try:
        if after_iso:
            flt["created_at"] = {"$gt": parse(after_iso)}
        elif before_iso:
            flt["created_at"] = {"$lt": parse(before_iso)}
    except Exception:
        raise ApiError(400, "BAD_CURSOR", "Invalid cursor")

    lim = min(max(limit, 1), 100)
    direction = 1 if before_iso else -1
    cursor = (
        global_messages.find(flt)
        .sort("created_at", direction)
        .limit(lim)
    )
    rows = [serialize_message(d) async for d in cursor]
    if not before_iso:
        rows.reverse()
    if rows:
        from backend.app.services.profile_view import profile_card_map

        fallback = {}
        for row in rows:
            fallback.setdefault(row["user_id"], {
                "telegram_id": row["user_id"],
                "first_name": row.get("name"),
                "username": row.get("username"),
            })
        cards = await profile_card_map(
            [r["user_id"] for r in rows], fallback_docs=fallback)
        for row in rows:
            card = cards.get(row["user_id"])
            if card:
                row["name"] = card["name"]
                row["photo_url"] = card["photo_url"]
    return rows


async def mark_read(me) -> int:
    udoc = await miniapp_users.find_one({"telegram_id": me.id}, {"global_chat_last_read": 1})
    since = (udoc or {}).get("global_chat_last_read")
    flt = {}
    if since:
        flt["created_at"] = {"$gt": since}
        flt["user_id"] = {"$ne": me.id}
    unread = await global_messages.count_documents(flt)
    await miniapp_users.update_one(
        {"telegram_id": me.id},
        {"$set": {"global_chat_last_read": utcnow()}},
        upsert=True,
    )

    from backend.app.services import bot_notify
    await bot_notify.reset_global_notif(me.id)

    return unread


async def unread_count(me_id: int) -> int:
    udoc = await miniapp_users.find_one({"telegram_id": me_id}, {"global_chat_last_read": 1})
    since = (udoc or {}).get("global_chat_last_read")
    flt = {"user_id": {"$ne": me_id}}
    if since:
        flt["created_at"] = {"$gt": since}
    return await global_messages.count_documents(flt)


_presence: dict[int, float] = {}
_PRESENCE_TTL = 90.0


async def heartbeat(user_id: int):
    _presence[user_id] = time.time()


def online_count() -> int:
    cutoff = time.time() - _PRESENCE_TTL
    stale = [k for k, v in _presence.items() if v < cutoff]
    for k in stale:
        del _presence[k]
    return len(_presence)
