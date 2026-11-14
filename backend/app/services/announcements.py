"""Official read-only announcements.

Announcements are published by admins and can be read by every Mini App
user. The per-user read position is stored as the last announcement id the
user has actually seen, so unread counts stay accurate even when several
announcements share the same timestamp.
"""
import re

from bson import ObjectId

from backend.app.config import settings
from backend.app.db import announcements, miniapp_users
from backend.app.utils import ApiError, clean_username, iso, utcnow

MAX_TITLE = 120
MAX_BODY = 4000
KINDS = ("update", "character", "feature", "event", "notice")
_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def _clean(value: str, limit: int) -> str:
    return _CTRL_RE.sub("", value or "").strip()[:limit]


def serialize(doc: dict) -> dict:
    return {
        "id": str(doc["_id"]),
        "title": doc.get("title") or "",
        "body": doc.get("body") or "",
        "kind": doc.get("kind") or "update",
        "author_id": doc.get("author_id"),
        "author_name": doc.get("author_name") or "Team",
        "created_at": iso(doc.get("created_at")),
    }


async def is_admin(user_id: int) -> bool:
    """Admins come from ADMIN_IDS or a per-user Mini App flag.

    The DB flag makes it possible to promote moderators without restarting
    the service, while ADMIN_IDS is the deployment-level source of truth.
    """
    if user_id in set(settings.ADMIN_IDS):
        return True
    doc = await miniapp_users.find_one(
        {"telegram_id": user_id}, {"is_admin": 1})
    return bool((doc or {}).get("is_admin"))


async def create(me, title: str, body: str, kind: str = "update") -> dict:
    if not await is_admin(me.id):
        raise ApiError(403, "ADMIN_ONLY",
                       "Only admins can publish announcements")

    title = _clean(title, MAX_TITLE)
    body = _clean(body, MAX_BODY)
    if not title:
        raise ApiError(400, "EMPTY_TITLE", "Title cannot be empty")
    if not body:
        raise ApiError(400, "EMPTY_BODY", "Message cannot be empty")

    kind = (kind or "update").strip().lower()
    if kind not in KINDS:
        kind = "update"

    doc = {
        "title": title,
        "body": body,
        "kind": kind,
        "author_id": me.id,
        "author_name": clean_username(me.first_name, me.id) or "Team",
        "created_at": utcnow(),
    }
    res = await announcements.insert_one(doc)
    doc["_id"] = res.inserted_id
    return serialize(doc)


async def list_feed(user_id: int, before: str | None = None,
                    limit: int = 30) -> dict:
    flt = {}
    if before:
        try:
            flt["_id"] = {"$lt": ObjectId(before)}
        except Exception:
            raise ApiError(400, "BAD_CURSOR", "Invalid announcement cursor")

    lim = min(max(limit, 1), 50)
    rows = []
    cursor = announcements.find(flt).sort("_id", -1).limit(lim)
    async for doc in cursor:
        rows.append(serialize(doc))

    return {
        "items": rows,
        "unread": await unread_count(user_id),
        "can_publish": await is_admin(user_id),
    }


async def _read_id(user_id: int) -> str | None:
    doc = await miniapp_users.find_one(
        {"telegram_id": user_id}, {"announcements_last_read_id": 1})
    value = (doc or {}).get("announcements_last_read_id")
    return value or None


async def unread_count(user_id: int) -> int:
    last_id = await _read_id(user_id)
    flt = {"author_id": {"$ne": user_id}}
    if last_id:
        try:
            flt["_id"] = {"$gt": ObjectId(last_id)}
        except Exception:
            pass
    return await announcements.count_documents(flt)


async def mark_read(user_id: int, last_id: str | None = None) -> int:
    """Advance the read cursor to a specific seen announcement (or latest)."""
    if last_id:
        try:
            oid = ObjectId(last_id)
        except Exception:
            raise ApiError(400, "BAD_ID", "Invalid announcement id")
        seen = await announcements.find_one({"_id": oid}, {"_id": 1})
        if not seen:
            raise ApiError(404, "NOT_FOUND", "Announcement not found")
    else:
        latest = await announcements.find_one({}, {"_id": 1},
                                              sort=[("_id", -1)])
        if not latest:
            await miniapp_users.update_one(
                {"telegram_id": user_id},
                {"$setOnInsert": {"telegram_id": user_id}},
                upsert=True,
            )
            return 0
        oid = latest["_id"]

    await miniapp_users.update_one(
        {"telegram_id": user_id},
        {"$max": {"announcements_last_read_id": str(oid)},
         "$setOnInsert": {"telegram_id": user_id}},
        upsert=True,
    )
    return await unread_count(user_id)
