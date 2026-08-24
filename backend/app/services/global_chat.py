"""Global community chat: one shared room for all Mini App users.

Additive design:
- new collection `global_messages` (never touches bot collections)
- identity comes ONLY from verified Telegram initData
- profile snapshot (name/username/photo) is stored per message from the
  server-verified session, so clients can never spoof another user
"""
import re

from backend.app.config import settings
from backend.app.db import global_messages, miniapp_users
from backend.app.utils import ApiError, iso, utcnow

_MAX_TEXT = settings.CHAT_MAX_MESSAGE_LENGTH
_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

# naive in-process flood guard: >= 1 message/second per user
_last_msg = {}


def sanitize(text: str) -> str:
    return _CTRL_RE.sub("", text).strip()


def serialize_message(doc: dict) -> dict:
    return {
        "id": str(doc["_id"]),
        "user_id": doc["user_id"],
        "name": doc.get("name") or "Player",
        "username": doc.get("username"),
        "photo_url": doc.get("photo_url"),
        "text": doc.get("text"),
        "created_at": iso(doc.get("created_at")),
    }


async def send_global(me, text: str | None) -> dict:
    text = sanitize((text or "")[: _MAX_TEXT * 2])
    if not text:
        raise ApiError(400, "EMPTY_MESSAGE", "Message cannot be empty")
    if len(text) > _MAX_TEXT:
        raise ApiError(400, "MESSAGE_TOO_LONG",
                       f"Max {_MAX_TEXT} characters")

    now = utcnow()
    last = _last_msg.get(me.id)
    if last and (now - last).total_seconds() < 1.0:
        raise ApiError(429, "TOO_FAST", "You're sending messages too fast")
    _last_msg[me.id] = now

    doc = {
        "user_id": me.id,
        "name": (me.first_name or me.username or "Player")[:64],
        "username": (me.username or None),
        "photo_url": (me.photo_url or None),
        "text": text,
        "created_at": now,
    }
    res = await global_messages.insert_one(doc)

    # remember where the user has read up to + persist photo for avatar reuse
    await miniapp_users.update_one(
        {"telegram_id": me.id},
        {"$max": {"global_chat_last_read": now},
         "$set": {"miniapp_photo_url": me.photo_url or None}},
        upsert=True,
    )
    doc["_id"] = res.inserted_id
    return serialize_message(doc)


async def list_global(after_iso: str | None = None,
                      before_iso: str | None = None,
                      limit: int = 50) -> list[dict]:
    """Default: NEWEST `limit` messages in ascending order.
    before_iso: page of OLDER messages preceding the given timestamp."""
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
    direction = 1 if before_iso else -1   # before-page: oldest→newer; normal: newest slice
    cursor = (
        global_messages.find(flt)
        .sort("created_at", direction)
        .limit(lim)
    )
    rows = [serialize_message(d) async for d in cursor]
    if not before_iso:
        rows.reverse()                     # present ascending for the UI
    return rows


async def mark_read(me) -> int:
    """Return count of unread messages and advance the reader's watermark."""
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
    return unread


async def unread_count(me_id: int) -> int:
    udoc = await miniapp_users.find_one({"telegram_id": me_id}, {"global_chat_last_read": 1})
    since = (udoc or {}).get("global_chat_last_read")
    flt = {"user_id": {"$ne": me_id}}
    if since:
        flt["created_at"] = {"$gt": since}
    return await global_messages.count_documents(flt)
