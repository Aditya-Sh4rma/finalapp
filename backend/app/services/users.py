import re
import re


from backend.app.config import settings
from backend.app.db import users
from backend.app.utils import iso, serialize_doc


async def ensure_user(tg_user) -> dict:
    """Ensure the user exists in both bot DB and Mini-App DB.

    Bot DB: creates a minimal record so harem operations and user lookups
    work correctly (bot-compatible format).
    Mini-App DB: stores all Mini-App-owned state (coins, theme, etc).
    """
    from backend.app.services.miniapp_users import get_miniapp_profile
    ma = await get_miniapp_profile(tg_user)

    # Ensure a minimal record exists in bot DB for user lookups + harem ops.
    # Only additive/bot-compatible fields — never touches core game data.
    from backend.app.db import users
    await users.update_one(
        {"id": tg_user.id},
        {"$setOnInsert": {
            "id": tg_user.id,
            "username": tg_user.username or "",
            "first_name": tg_user.first_name or "",
            "characters": [],
            "character_count": 0,
            "favorites": [],
        }},
        upsert=True,
    )

    return ma


async def get_profile(tg_user) -> dict:
    """Build the full /me response combining bot + Mini-App data."""
    from backend.app.services.miniapp_users import get_miniapp_profile
    from backend.app.db import notifications

    ma = await get_miniapp_profile(tg_user)

    unread_notifs = await notifications.count_documents(
        {"user_id": tg_user.id, "read": {"$ne": True}}
    )
    from backend.app.services.global_chat import unread_count as gc_unread
    try:
        unread_global = await gc_unread(tg_user.id)
    except Exception:
        unread_global = 0

    out = {
        "id": tg_user.id,
        "username": tg_user.username or "",
        "first_name": tg_user.first_name or "",
        "photo_url": tg_user.photo_url or "",
        "coins": ma.get("coins", 0),
        "spin_count": ma.get("spin_count", 0),
        "theme_preference": ma.get("theme_preference", "light"),
        "avatar_token": None,
        "unread_notifications": unread_notifs,
        "unread_chats": 0,
        "unread_global": unread_global,
        "collection_value": 0,
        "character_count": await _bot_character_count(tg_user.id),
        "streak_count": await _bot_streak(tg_user.id),
    }
    return out


async def _bot_character_count(user_id: int) -> int:
    from backend.app.db import users
    doc = await users.find_one({"id": user_id}, {"character_count": 1})
    return doc.get("character_count", 0) if doc else 0


async def _bot_streak(user_id: int) -> int:
    from backend.app.db import users
    doc = await users.find_one({"id": user_id}, {"streak_count": 1})
    return doc.get("streak_count", 0) if doc else 0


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
    """Search both the bot's user collection AND miniapp_users."""
    ident = (identifier or "").strip().lstrip("@")
    if not ident:
        return None

    # Try bot DB first (players who interacted with the game bot)
    if ident.isdigit():
        doc = await users.find_one({"id": int(ident)}, {"id": 1, "username": 1, "first_name": 1})
        if doc:
            return {"id": doc["id"], "username": doc.get("username"), "first_name": doc.get("first_name")}

    escaped = re.escape(ident.lower())

    # Bot DB by username
    doc = await users.find_one(
        {"username": {"$regex": f"^{escaped}$", "$options": "i"}},
        {"id": 1, "username": 1, "first_name": 1})
    if doc:
        return {"id": doc["id"], "username": doc.get("username"), "first_name": doc.get("first_name")}

    # Mini-App DB by telegram_id
    from backend.app.db import miniapp_users
    try:
        uid = int(ident)
    except ValueError:
        pass
    else:
        doc = await miniapp_users.find_one({"telegram_id": uid},
                                           {"telegram_id": 1, "username": 1, "first_name": 1})
        if doc:
            return {"id": doc["telegram_id"], "username": doc.get("username"),
                    "first_name": doc.get("first_name")}

    return None


async def search_all_users(q: str, limit: int = 10):
    """Search both bot users and miniapp users."""
    from backend.app.db import miniapp_users
    results = []
    seen_ids = set()
    async for u in users.find(
            {"$or": [
                {"username": {"$regex": re.escape(q.lower()), "$options": "i"}},
                {"first_name": {"$regex": re.escape(q.lower()), "$options": "i"}},
            ]},
            {"id": 1, "username": 1, "first_name": 1}).limit(limit):
        if u["id"] not in seen_ids:
            results.append(u); seen_ids.add(u["id"])
    async for u in miniapp_users.find(
            {"$or": [
                {"username": {"$regex": re.escape(q.lower()), "$options": "i"}},
                {"first_name": {"$regex": re.escape(q.lower()), "$options": "i"}},
            ]},
            {"telegram_id": 1, "username": 1, "first_name": 1}).limit(limit):
        uid = u.get("telegram_id")
        if uid and uid not in seen_ids:
            results.append({"id": uid, "username": u.get("username"), "first_name": u.get("first_name")})
            seen_ids.add(uid)
    return results[:limit]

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


def display_name(doc: dict | None, fallback="Unknown") -> str:
    if not doc:
        return fallback
    return doc.get("first_name") or doc.get("username") or fallback
