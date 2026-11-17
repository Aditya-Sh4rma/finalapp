"""Official read-only announcements.

Announcements are published by admins and can be read by every Mini App
user. The per-user read position is stored as the last announcement id the
user has actually seen, so unread counts stay accurate even when several
announcements share the same timestamp.
"""
import re

from bson import ObjectId
from pymongo import ReturnDocument

from backend.app.config import settings
from backend.app.db import announcement_settings, announcements, miniapp_users
from backend.app.services import media
from backend.app.utils import ApiError, clean_username, iso, utcnow

MAX_TITLE = 120
MAX_BODY = 4000
MAX_CAPTION = 800
KINDS = ("update", "character", "feature", "event", "notice")
THEMES = ("sakura", "pearl", "midnight", "mint", "ember")
DEFAULT_THEME = "sakura"
_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def _clean(value: str, limit: int) -> str:
    return _CTRL_RE.sub("", value or "").strip()[:limit]


def serialize(doc: dict) -> dict:
    image_url = doc.get("image_url") or None
    if doc.get("image_key"):
        image_url = media.presigned_get_url(doc["image_key"]) or image_url
    return {
        "id": str(doc["_id"]),
        "title": doc.get("title") or "",
        "body": doc.get("body") or "",
        "kind": doc.get("kind") or "update",
        "author_id": doc.get("author_id"),
        "author_name": doc.get("author_name") or "Team",
        "image_url": image_url,
        "caption": doc.get("caption") or "",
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


async def get_channel() -> dict:
    doc = await announcement_settings.find_one({"_id": "channel"}) or {}
    theme = doc.get("theme")
    if theme not in THEMES:
        theme = DEFAULT_THEME
    wallpaper_key = doc.get("wallpaper_key") or None
    return {
        "theme": theme,
        "wallpaper_url": media.presigned_get_url(wallpaper_key),
        "has_wallpaper": bool(wallpaper_key),
    }


async def set_channel_theme(user_id: int, theme: str) -> dict:
    if not await is_admin(user_id):
        raise ApiError(403, "ADMIN_ONLY",
                       "Only admins can change the channel theme")
    value = (theme or "").strip().lower()
    if value not in THEMES:
        raise ApiError(400, "BAD_THEME", "Unknown channel theme")
    await announcement_settings.update_one(
        {"_id": "channel"},
        {"$set": {"theme": value, "updated_at": utcnow(),
                  "updated_by": int(user_id)}},
        upsert=True,
    )
    return await get_channel()


async def replace_wallpaper(user_id: int, data: bytes) -> dict:
    if not await is_admin(user_id):
        raise ApiError(403, "ADMIN_ONLY",
                       "Only admins can change the channel wallpaper")
    info = await media.upload_image(user_id, "wallpaper", data)
    try:
        previous = await announcement_settings.find_one_and_update(
            {"_id": "channel"},
            {"$set": {"wallpaper_key": info["key"], "updated_at": utcnow(),
                      "updated_by": int(user_id)}},
            upsert=True,
            return_document=ReturnDocument.BEFORE,
        )
    except Exception:
        await media.delete_image(info["key"])
        raise ApiError(500, "WALLPAPER_SAVE_FAILED",
                       "Could not save the wallpaper")
    old_key = (previous or {}).get("wallpaper_key")
    if old_key and old_key != info["key"]:
        await media.delete_image(old_key)
    return await get_channel()


async def remove_wallpaper(user_id: int) -> dict:
    if not await is_admin(user_id):
        raise ApiError(403, "ADMIN_ONLY",
                       "Only admins can change the channel wallpaper")
    previous = await announcement_settings.find_one_and_update(
        {"_id": "channel", "wallpaper_key": {"$exists": True}},
        {"$unset": {"wallpaper_key": ""},
         "$set": {"updated_at": utcnow(), "updated_by": int(user_id)}},
    )
    if previous:
        await media.delete_image(previous.get("wallpaper_key"))
    return await get_channel()


async def upload_media(user_id: int, data: bytes) -> dict:
    if not await is_admin(user_id):
        raise ApiError(403, "ADMIN_ONLY",
                       "Only admins can upload announcement media")
    info = await media.upload_image(user_id, "announcement", data)
    return {
        "key": info["key"],
        "url": media.presigned_get_url(info["key"]),
        "width": info["width"],
        "height": info["height"],
    }


async def delete_media(user_id: int, key: str) -> dict:
    """Delete an announcement image the admin attached but did not publish."""
    if not await is_admin(user_id):
        raise ApiError(403, "ADMIN_ONLY",
                       "Only admins can delete announcement media")
    key = (key or "").strip()
    prefix = f"announcements/{int(user_id)}/"
    if not key.startswith(prefix) or len(key) > 300:
        raise ApiError(400, "BAD_IMAGE", "Invalid announcement image")
    ok = await media.delete_image(key)
    return {"ok": ok}


async def create(me, title: str, body: str, kind: str = "update",
                 image_key: str = "", image_url: str = "",
                 caption: str = "") -> dict:
    if not await is_admin(me.id):
        raise ApiError(403, "ADMIN_ONLY",
                       "Only admins can publish announcements")

    title = _clean(title, MAX_TITLE)
    body = _clean(body, MAX_BODY)
    caption = _clean(caption, MAX_CAPTION)
    image_key = (image_key or "").strip()[:300]
    image_url = (image_url or "").strip()[:500]

    if image_key and not image_key.startswith("announcements/"):
        raise ApiError(400, "BAD_IMAGE", "Invalid announcement image")
    if image_url and not image_url.startswith(("https://", "http://")):
        raise ApiError(400, "BAD_IMAGE", "Image link must start with http(s)://")
    if image_key:
        image_url = ""
    elif not image_url:
        caption = ""

    if not title:
        raise ApiError(400, "EMPTY_TITLE", "Title cannot be empty")
    if not body and not image_key and not image_url:
        raise ApiError(400, "EMPTY_BODY", "Write a message or add an image")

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
    if image_key:
        doc["image_key"] = image_key
    elif image_url:
        doc["image_url"] = image_url
    if caption:
        doc["caption"] = caption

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
        "channel": await get_channel(),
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
