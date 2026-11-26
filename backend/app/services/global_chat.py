import asyncio
import re
import time
from collections import deque
from datetime import datetime

from backend.app.config import settings
from backend.app.db import chat_reports, global_messages, miniapp_users
from backend.app.premium import effective_style, is_premium
from backend.app.status import is_staff_doc
from backend.app.utils import ApiError, clean_username, iso, utcnow

_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

_rate_buckets: dict[int, deque[float]] = {}
_bg_tasks: set[asyncio.Task] = set()

# Fixed-size lock striping per event loop. Report creation is a check-then-
# insert; the lock closes the duplicate-report race without a schema change
# (the deployment runs one Uvicorn worker). Keys hash to one of 64 locks.
_report_lock_stripes: dict[int, list[asyncio.Lock]] = {}


def _report_lock(message_id: str, reporter_id: int) -> asyncio.Lock:
    loop_id = id(asyncio.get_running_loop())
    locks = _report_lock_stripes.setdefault(
        loop_id, [asyncio.Lock() for _ in range(64)])
    return locks[hash((str(message_id), int(reporter_id))) % len(locks)]


def _spawn(coro) -> None:
    """Run side effects (like bot DMs) without blocking the API response."""
    task = asyncio.create_task(coro)
    _bg_tasks.add(task)
    task.add_done_callback(_bg_tasks.discard)


def sanitize(text: str) -> str:
    return _CTRL_RE.sub("", text).strip()


def reset_rate_limits() -> None:
    """Test helper: clear all in-memory send buckets."""
    _rate_buckets.clear()


def _monotonic() -> float:
    """Indirection so tests can drive the rate-limit clock."""
    return time.monotonic()


def _check_rate(user_id: int) -> None:
    now = _monotonic()
    bucket = _rate_buckets.setdefault(int(user_id), deque())
    window = 10.0
    while bucket and now - bucket[0] >= window:
        bucket.popleft()

    per_second = max(1, int(settings.CHAT_RATE_PER_SECOND))
    per_ten = max(1, int(settings.CHAT_RATE_PER_10_SECONDS))
    min_interval = 1.0 / per_second
    if bucket and (now - bucket[-1]) < min_interval:
        raise ApiError(429, "RATE_LIMITED", "Slow down a little.")
    if len(bucket) >= per_ten:
        raise ApiError(429, "RATE_LIMITED", "Slow down a little.")
    bucket.append(now)


REACTION_EMOJIS = ("❤️", "👍", "😂", "😮", "😢", "🔥")


def serialize_reactions(doc: dict, viewer_id: int | None = None) -> list[dict]:
    counts: dict[str, int] = {}
    mine: set[str] = set()
    for row in doc.get("reactions") or []:
        emoji = row.get("emoji")
        if not emoji:
            continue
        counts[emoji] = counts.get(emoji, 0) + 1
        if viewer_id is not None and row.get("user_id") == viewer_id:
            mine.add(emoji)
    ordered = [e for e in REACTION_EMOJIS if e in counts]
    ordered += [e for e in counts if e not in ordered]
    return [
        {"emoji": e, "count": counts[e], "mine": e in mine}
        for e in ordered
    ]


def serialize_message(doc: dict, style: dict | None = None,
                      badge: str | None = None,
                      viewer_id: int | None = None) -> dict:
    return {
        "id": str(doc["_id"]),
        "user_id": doc["user_id"],
        "name": clean_username(
            doc.get("name"), doc.get("user_id")) or "Player",
        "username": clean_username(doc.get("username"), doc.get("user_id")) or None,
        "photo_url": doc.get("photo_url"),
        "badge": badge,
        "text": doc.get("text"),
        "message_type": doc.get("message_type", "text"),
        "sticker_id": doc.get("sticker_id"),
        "sticker_pack_id": doc.get("sticker_pack_id"),
        "sticker_url": doc.get("sticker_url"),
        "sticker_is_video": doc.get("sticker_is_video"),
        "reply_to_message_id": doc.get("reply_to_message_id"),
        "reply_preview": doc.get("reply_preview"),
        "deleted": bool(doc.get("deleted")),
        "edited_at": iso(doc.get("edited_at")) if doc.get("edited_at") else None,
        "reactions": serialize_reactions(doc, viewer_id),
        "style": style or effective_style(None),
        "created_at": iso(doc.get("created_at")),
    }


def _parse_message_id(raw: str):
    from bson import ObjectId

    try:
        return ObjectId(str(raw))
    except Exception:
        return None


async def send_global(me, msg_type: str | None = None, text: str | None = None, *,
                      reply_to_message_id: str | None = None,
                      sticker_id: str | None = None) -> dict:
    if msg_type not in ("text", "sticker"):
        raise ApiError(400, "INVALID_MESSAGE_TYPE",
                       "Only text and sticker messages are supported")

    if msg_type == "text":
        if sticker_id:
            raise ApiError(400, "INVALID_MESSAGE",
                           "A text message cannot contain a sticker")
        if not isinstance(text, str):
            raise ApiError(400, "EMPTY_MESSAGE", "Message cannot be empty")
    else:
        if text:
            raise ApiError(400, "INVALID_MESSAGE",
                           "A sticker message cannot contain text")
        if not isinstance(sticker_id, str) or not sticker_id.strip():
            raise ApiError(400, "INVALID_STICKER", "Sticker is required")
        sticker_id = sticker_id.strip()

    udoc = await miniapp_users.find_one(
        {"telegram_id": me.id},
        {"telegram_id": 1, "premium_active": 1, "premium_expires_at": 1,
         "premium_until": 1, "name_color_id": 1,
         "bubble_style_id": 1, "profile_theme_id": 1,
         "badge_id": 1, "badge_selected": 1,
         "role": 1, "is_admin": 1},
    ) or {}
    staff = is_staff_doc(me.id, udoc)

    sticker_url = None
    sticker_is_video = False
    sticker_pack_id = None

    if msg_type == "text":
        text = sanitize(text)
        if not text:
            raise ApiError(400, "EMPTY_MESSAGE", "Message cannot be empty")
        limit = (max(1, int(settings.CHAT_TEXT_LIMIT_PREMIUM))
                 if (is_premium(udoc) or staff)
                 else max(1, int(settings.CHAT_TEXT_LIMIT_FREE)))
        if len(text) > limit:
            raise ApiError(400, "MESSAGE_TOO_LONG",
                           f"Max {limit} characters")
    else:
        from backend.app.services.stickers import find_sticker

        found = await find_sticker(sticker_id)
        if not found:
            raise ApiError(400, "INVALID_STICKER", "Sticker not found")
        pack = found["pack"]
        if pack.get("premium") and not (is_premium(udoc) or staff):
            raise ApiError(403, "PREMIUM_REQUIRED",
                           "This sticker pack requires Premium")
        sticker = found["sticker"]
        sticker_pack_id = pack["set_name"]
        sticker_url = sticker["url"]
        sticker_is_video = bool(sticker.get("is_video"))

    reply_preview = None
    reply_target_user = None
    reply_to_message_id = (reply_to_message_id or "").strip() or None
    if reply_to_message_id:
        oid = _parse_message_id(reply_to_message_id)
        if not oid:
            raise ApiError(400, "INVALID_REPLY", "Invalid reply message")
        orig = await global_messages.find_one({"_id": oid})
        if not orig:
            raise ApiError(404, "REPLY_NOT_FOUND",
                           "The replied-to message no longer exists")
        deleted = bool(orig.get("deleted"))
        reply_preview = {
            "id": str(orig["_id"]),
            "name": clean_username(orig.get("name"), orig.get("user_id")) or "Player",
            "text": "" if deleted else (orig.get("text") or "")[:80],
            "message_type": orig.get("message_type", "text"),
            "deleted": deleted,
        }
        if not deleted and orig.get("user_id") != me.id:
            reply_target_user = orig["user_id"]

    # Rate limit only counts sends that passed every validation check.
    _check_rate(me.id)

    now = utcnow()
    doc = {
        "user_id": me.id,
        "name": (clean_username(me.first_name, me.id)
                 or f"Player {me.id}")[:64],
        "username": clean_username(me.username, me.id) or None,
        "photo_url": (me.photo_url or None),
        "text": text if msg_type == "text" else None,
        "message_type": msg_type,
        "sticker_id": sticker_id if msg_type == "sticker" else None,
        "sticker_pack_id": sticker_pack_id,
        "sticker_url": sticker_url,
        "sticker_is_video": sticker_is_video if msg_type == "sticker" else None,
        "reply_to_message_id": reply_to_message_id,
        "reply_preview": reply_preview,
        "deleted": False,
        "created_at": now,
    }
    res = await global_messages.insert_one(doc)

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
    return serialize_message(doc, card.get("premium_style"),
                             card.get("badge"), viewer_id=me.id)


async def list_global(after_iso: str | None = None,
                      before_iso: str | None = None,
                      limit: int = 20,
                      viewer_id: int | None = None) -> list[dict]:
    flt = {}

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
    # Newest-first for the initial page and for older-history pages, so the
    # limit always returns the slice adjacent to the cursor. ``after`` polls
    # read forward from the oldest unseen message, which never skips a gap.
    newest_first = not after_iso
    cursor = (
        global_messages.find(flt)
        .sort("created_at", -1 if newest_first else 1)
        .limit(lim)
    )
    rows = [serialize_message(d, viewer_id=viewer_id) async for d in cursor]
    if newest_first:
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
                row["style"] = card.get("premium_style") or effective_style(None)
                row["badge"] = card.get("badge")
    return rows


async def toggle_reaction(me, message_id: str, emoji: str) -> dict:
    oid = _parse_message_id(message_id)
    if not oid:
        raise ApiError(400, "INVALID_MESSAGE_ID", "Invalid message id")
    emoji = (emoji or "").strip()
    if emoji not in REACTION_EMOJIS:
        raise ApiError(400, "INVALID_REACTION", "Unsupported reaction")
    doc = await global_messages.find_one({"_id": oid})
    if not doc or doc.get("deleted"):
        raise ApiError(404, "MESSAGE_NOT_FOUND", "Message not found")

    reactions = list(doc.get("reactions") or [])
    already = any(
        row.get("user_id") == me.id and row.get("emoji") == emoji
        for row in reactions
    )
    if already:
        reactions = [
            row for row in reactions
            if not (row.get("user_id") == me.id and row.get("emoji") == emoji)
        ]
    else:
        # One reaction per player per message keeps counts readable.
        reactions = [row for row in reactions if row.get("user_id") != me.id]
        reactions.append({"emoji": emoji, "user_id": me.id})

    await global_messages.update_one(
        {"_id": oid}, {"$set": {"reactions": reactions}})
    return {"reactions": serialize_reactions(
        {"reactions": reactions}, viewer_id=me.id)}


async def edit_message(me, message_id: str, text: str) -> dict:
    oid = _parse_message_id(message_id)
    if not oid:
        raise ApiError(400, "INVALID_MESSAGE_ID", "Invalid message id")
    doc = await global_messages.find_one({"_id": oid})
    if not doc or doc.get("deleted"):
        raise ApiError(404, "MESSAGE_NOT_FOUND", "Message not found")
    if doc.get("user_id") != me.id:
        raise ApiError(403, "NOT_YOUR_MESSAGE", "You can only edit your own messages")
    if doc.get("message_type") != "text":
        raise ApiError(400, "NOT_EDITABLE", "Only text messages can be edited")

    udoc = await miniapp_users.find_one(
        {"telegram_id": me.id},
        {"premium_active": 1, "premium_expires_at": 1, "premium_until": 1},
    ) or {}
    if not (is_premium(udoc) or is_staff_doc(me.id, udoc)):
        raise ApiError(403, "PREMIUM_REQUIRED", "Editing messages requires Premium")

    if not isinstance(text, str) or not text.strip():
        raise ApiError(400, "EMPTY_MESSAGE", "Message cannot be empty")
    limit = max(1, int(settings.CHAT_TEXT_LIMIT_PREMIUM))
    if len(text) > limit:
        raise ApiError(400, "MESSAGE_TOO_LONG", f"Max {limit} characters")

    now = utcnow()
    clean = text.strip()
    await global_messages.update_one(
        {"_id": oid}, {"$set": {"text": clean, "edited_at": now}})
    return {
        "id": str(oid),
        "text": clean,
        "edited_at": iso(now),
    }


async def delete_message(me, message_id: str) -> dict:
    oid = _parse_message_id(message_id)
    if not oid:
        raise ApiError(400, "INVALID_MESSAGE_ID", "Invalid message id")
    doc = await global_messages.find_one({"_id": oid})
    if not doc:
        raise ApiError(404, "MESSAGE_NOT_FOUND", "Message not found")
    if doc.get("user_id") != me.id:
        raise ApiError(403, "NOT_YOUR_MESSAGE", "You can only delete your own messages")

    await global_messages.update_one(
        {"_id": oid},
        {
            "$set": {
                "deleted": True,
                "text": None,
                "sticker_url": None,
                "sticker_id": None,
                "sticker_pack_id": None,
                "sticker_is_video": None,
                "deleted_at": utcnow(),
            }
        },
    )
    # Replies already in the channel must immediately show that the original
    # is gone, even though the soft-deleted row remains for tap-to-scroll.
    await global_messages.update_many(
        {"reply_to_message_id": message_id},
        {"$set": {"reply_preview.deleted": True, "reply_preview.text": ""}},
    )
    return {"ok": True}


async def report_message(me, message_id: str, reason: str = "") -> dict:
    oid = _parse_message_id(message_id)
    if not oid:
        raise ApiError(400, "INVALID_MESSAGE_ID", "Invalid message id")
    doc = await global_messages.find_one(
        {"_id": oid},
        {"_id": 1, "user_id": 1, "deleted": 1, "text": 1,
         "message_type": 1, "sticker_id": 1, "created_at": 1},
    )
    if not doc:
        raise ApiError(404, "MESSAGE_NOT_FOUND", "Message not found")
    if doc.get("deleted"):
        raise ApiError(409, "MESSAGE_DELETED", "That message was already deleted")

    # One live report per reporter per message. Repeated taps, retries or
    # parallel connections must not create duplicate moderation work.
    async with _report_lock(str(oid), me.id):
        existing = await chat_reports.find_one({
            "message_id": str(oid),
            "reporter_id": me.id,
            "status": {"$nin": ["resolved", "dismissed"]},
        }, {"_id": 1})
        if existing:
            return {"ok": True, "already_reported": True}

        reason = sanitize(str(reason or ""))[:200]
        await chat_reports.insert_one({
            "message_id": str(oid),
            "reporter_id": me.id,
            "message_user_id": doc.get("user_id"),
            "reason": reason,
            "status": "pending",
            # Preserve what was reported even if the sender deletes it while
            # the report is waiting. Only the admin endpoints expose this
            # snapshot.
            "message_snapshot": {
                "user_id": doc.get("user_id"),
                "text": doc.get("text"),
                "message_type": doc.get("message_type", "text"),
                "sticker_id": doc.get("sticker_id"),
                "created_at": doc.get("created_at"),
                "deleted": False,
            },
            "created_at": utcnow(),
        })
    return {"ok": True}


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
