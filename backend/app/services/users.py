import re
from datetime import datetime, timezone

from pymongo import ReturnDocument

from backend.app.config import settings
from backend.app.db import users
from backend.app.utils import iso, serialize_doc


async def ensure_user(tg_user) -> dict:
    """Find or create the user document; grant one-time welcome coins.

    Compatible with bot-created documents: never overwrites game fields.
    """
    previous = await users.find_one_and_update(
        {"id": tg_user.id},
        {"$setOnInsert": {
            "id": tg_user.id,
            "username": tg_user.username or "",
            "first_name": tg_user.first_name or "",
            "characters": [],
            "character_count": 0,
            "favorites": [],
            "coins": 0,
            "spin_count": 0,
            "miniapp_created_at": datetime.now(timezone.utc),
        }},
        upsert=True,
        return_document=ReturnDocument.BEFORE,
    )

    identity = {}
    if tg_user.username and tg_user.username != (previous or {}).get("username"):
        identity["username"] = tg_user.username
    if tg_user.first_name and tg_user.first_name != (previous or {}).get("first_name"):
        identity["first_name"] = tg_user.first_name
    patch = {}
    if previous is not None and "coins" not in previous:
        patch["coins"] = 0
    if identity or patch:
        await users.update_one({"id": tg_user.id}, {"$set": {**identity, **patch}})

    from backend.app.services import coins as coins_service

    if previous is None and settings.WELCOME_COINS > 0:
        await users.update_one(
            {"id": tg_user.id},
            {"$set": {"miniapp_bonus_granted": True}},
        )
        await coins_service.credit(
            tg_user.id, settings.WELCOME_COINS, "welcome", source="miniapp_signup"
        )

    return await users.find_one({"id": tg_user.id})


async def get_profile(tg_user, include_value: bool = True) -> dict:
    doc = await ensure_user(tg_user)
    out = serialize_doc(doc)
    out["photo_url"] = tg_user.photo_url

    from backend.app.db import notifications, conversations
    from backend.app.services.global_chat import unread_count as gc_unread

    unread_notifs = await notifications.count_documents(
        {"user_id": tg_user.id, "read": {"$ne": True}}
    )
    unread_chats = 0
    async for conv in conversations.find({"participants": tg_user.id}):
        unread_chats += (conv.get("unread") or {}).get(str(tg_user.id), 0)
    out["unread_notifications"] = unread_notifs
    out["unread_chats"] = unread_chats
    try:
        out["unread_global"] = await gc_unread(tg_user.id)
    except Exception:
        out["unread_global"] = 0

    if include_value:
        out["collection_value"] = await compute_collection_value(doc)

    out.pop("characters", None)
    out.pop("_id", None)
    return attach_avatar_token(out)


async def compute_collection_value(user_doc: dict) -> int:
    entries = {c["id"]: c.get("count", 0) for c in user_doc.get("characters", [])}
    if not entries:
        return 0
    from backend.app.db import characters
    from backend.app.services.coins import sell_value

    total = 0
    async for ch in characters.find(
        {"id": {"$in": list(entries.keys())}}, {"id": 1, "rarity": 1, "event": 1}
    ):
        total += sell_value(ch.get("rarity", 1), bool(ch.get("event"))) * entries[ch["id"]]
    return total


async def toggle_favorite(user_id: int, character_id: int) -> bool:
    doc = await users.find_one({"id": user_id, "favorites": character_id}, {"_id": 1})
    if doc:
        await users.update_one(
            {"id": user_id}, {"$pull": {"favorites": character_id}}
        )
        return False
    await users.update_one(
        {"id": user_id},
        {"$addToSet": {"favorites": character_id}},
        upsert=True,
    )
    return True


async def find_user_by_identifier(identifier: str) -> dict | None:
    ident = (identifier or "").strip().lstrip("@")
    if not ident:
        return None
    if ident.isdigit():
        return await users.find_one({"id": int(ident)}, {"id": 1, "username": 1, "first_name": 1})
    escaped = re.escape(ident.lower())
    return await users.find_one(
        {"username": {"$regex": f"^{escaped}$", "$options": "i"}},
        {"id": 1, "username": 1, "first_name": 1},
    )


async def search_users(q: str, limit: int = 10) -> list[dict]:
    term = (q or "").strip().lstrip("@")
    if len(term) < 2:
        return []
    escaped = re.escape(term.lower())
    flt = {
        "$or": [
            {"username": {"$regex": escaped, "$options": "i"}},
            {"first_name": {"$regex": escaped, "$options": "i"}},
        ]
    }
    rows = []
    async for u in users.find(flt, {"id": 1, "username": 1, "first_name": 1}).limit(limit):
        rows.append({
            "id": u["id"],
            "username": u.get("username"),
            "first_name": u.get("first_name"),
        })
    return rows


def attach_avatar_token(profile: dict) -> dict:
    """Daily HMAC token so <img> tags can fetch avatars without leaking the bot token."""
    from backend.app.routers.avatars import avatar_token_for

    profile["avatar_token"] = avatar_token_for(profile["id"])
    return profile


def display_name(doc: dict | None, fallback="Unknown") -> str:
    if not doc:
        return fallback
    return doc.get("first_name") or doc.get("username") or fallback
