import asyncio
import re
from datetime import timedelta

from backend.app.db import users
from backend.app.config import settings
from backend.app.utils import clean_username

IST_OFFSET = timedelta(hours=5, minutes=30)


async def ensure_user(tg_user) -> dict:
    from backend.app.services.miniapp_users import get_miniapp_profile
    ma = await get_miniapp_profile(tg_user)

    from backend.app.db import users
    await users.update_one(
        {"id": tg_user.id},
        {"$setOnInsert": {
            "id": tg_user.id,
            "username": clean_username(tg_user.username, tg_user.id),
            "first_name": tg_user.first_name or "",
            "characters": [],
            "character_count": 0,
            "favorites": [],
        }},
        upsert=True,
    )

    return ma


async def get_profile(tg_user) -> dict:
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
        "username": clean_username(tg_user.username, tg_user.id),
        "first_name": (ma.get("display_name")
                       or clean_username(tg_user.first_name, tg_user.id)
                       or ""),
        "display_name": ma.get("display_name") or "",
        "bio": ma.get("bio") or "",
        "photo_url": "",
        "avatar_url": None,
        "avatar_source": "placeholder",
        "avatar_is_custom": False,
        "banner_url": None,
        "banner_is_custom": False,
        "coins": ma.get("coins", 0),
        "spin_count": ma.get("spin_count", 0),
        "theme_preference": ma.get("theme_preference", "light"),
        "avatar_token": None,
        "unread_notifications": unread_notifs,
        "unread_chats": 0,
        "unread_global": unread_global,
        "collection_value": 0,
        "character_count": await _bot_character_count(tg_user.id),
        "streak_count": await _daily_streak(tg_user.id),
    }
    from backend.app.services.profile_view import decorate_own_profile
    return await decorate_own_profile(out, ma)


async def _daily_streak(user_id: int) -> int:
    from backend.app.db import miniapp_users
    from backend.app.utils import utcnow

    doc = await miniapp_users.find_one(
        {"telegram_id": user_id}, {"streak_day": 1, "streak_last_date": 1})
    if not doc:
        return 0
    day = doc.get("streak_day", 0)
    last = doc.get("streak_last_date")
    if not last or not day:
        return 0
    now_ist = utcnow() + IST_OFFSET
    today = now_ist.strftime("%Y-%m-%d")
    yesterday = (now_ist - timedelta(days=1)).strftime("%Y-%m-%d")
    if last not in (today, yesterday):
        return 0
    return day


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
    ident = (identifier or "").strip().lstrip("@")
    if not ident:
        return None

    if ident.isdigit():
        doc = await users.find_one({"id": int(ident)}, {"id": 1, "username": 1, "first_name": 1})
        if doc:
            return {
                "id": doc["id"],
                "username": clean_username(doc.get("username"), doc["id"]),
                "first_name": doc.get("first_name"),
            }

    escaped = re.escape(ident.lower())

    doc = await users.find_one(
        {"username": {"$regex": f"^{escaped}$", "$options": "i"}},
        {"id": 1, "username": 1, "first_name": 1})
    if doc:
        return {
            "id": doc["id"],
            "username": clean_username(doc.get("username"), doc["id"]),
            "first_name": doc.get("first_name"),
        }

    from backend.app.db import miniapp_users
    try:
        uid = int(ident)
    except ValueError:
        pass
    else:
        doc = await miniapp_users.find_one({"telegram_id": uid},
                                           {"telegram_id": 1, "username": 1, "first_name": 1})
        if doc:
            return {
                "id": doc["telegram_id"],
                "username": clean_username(
                    doc.get("username"), doc["telegram_id"]),
                "first_name": doc.get("first_name"),
            }

    return None


def _search_rank(card: dict, raw: str) -> tuple:
    """Prefer exact user IDs, then exact handles/names, then prefixes."""
    name = (card.get("name") or "").strip().lower()
    display_name = (card.get("display_name") or "").strip().lower()
    username = (card.get("username") or "").strip().lower()
    term = raw.strip().lower().lstrip("@")
    if str(card.get("id")) == raw.strip():
        return (0, name)
    if term and term in (name, display_name, username):
        return (1, name)
    if term and any(v.startswith(term) for v in (name, display_name, username)):
        return (2, name)
    return (3, name)


async def search_all_users(q: str, limit: int = 10):
    """Search Mini-App and bot players by name, username or Telegram ID.

    Bot-only players are deliberately returned without a photo: their profile
    is readable, but the Mini App does not pretend they have set one up.
    """
    from backend.app.db import miniapp_users
    from backend.app.services.profile_view import profile_card_map

    raw = (q or "").strip().lstrip("@")
    if len(raw) < 2:
        return []

    term = re.escape(raw.lower())
    found_ids: list[int] = []
    seen_ids: set[int] = set()
    bot_docs: dict[int, dict] = {}

    # A numeric query is also a direct ID lookup, so IDs that do not appear
    # in either name field remain searchable.
    if raw.isdigit():
        uid = int(raw)
        bot_doc, mini_doc = await asyncio.gather(
            users.find_one(
                {"id": uid},
                {"id": 1, "username": 1, "first_name": 1,
                 "character_count": 1}),
            miniapp_users.find_one(
                {"telegram_id": uid},
                {"telegram_id": 1}),
        )
        if bot_doc or mini_doc:
            found_ids.append(uid)
            seen_ids.add(uid)
            if bot_doc:
                bot_docs[uid] = bot_doc

    mini_flt = {"$or": [
        {"username": {"$regex": term, "$options": "i"}},
        {"first_name": {"$regex": term, "$options": "i"}},
        {"display_name": {"$regex": term, "$options": "i"}},
    ]}
    async for u in miniapp_users.find(
            mini_flt,
            {"telegram_id": 1, "username": 1, "first_name": 1}).limit(limit):
        uid = u.get("telegram_id")
        if uid and uid not in seen_ids:
            found_ids.append(uid)
            seen_ids.add(uid)

    async for u in users.find(
            {"$or": [
                {"username": {"$regex": term, "$options": "i"}},
                {"first_name": {"$regex": term, "$options": "i"}},
            ]},
            {"id": 1, "username": 1, "first_name": 1,
             "character_count": 1}).limit(limit):
        uid = u.get("id")
        if uid and uid not in seen_ids:
            found_ids.append(uid)
            seen_ids.add(uid)
        if uid:
            bot_docs[uid] = u

    if not found_ids:
        return []

    registered_ids = {
        row["telegram_id"]
        async for row in miniapp_users.find(
            {"telegram_id": {"$in": found_ids}},
            {"telegram_id": 1},
        )
    }
    cards = await profile_card_map(found_ids, fallback_docs=bot_docs)
    out = []
    for uid in found_ids:
        card = cards.get(uid)
        if not card:
            continue
        registered = uid in registered_ids
        card["is_registered"] = registered
        card["character_count"] = int(
            (bot_docs.get(uid) or {}).get("character_count") or 0)
        if not registered:
            card["photo_url"] = None
            card["avatar_url"] = None
            card["avatar_source"] = "placeholder"
            card["avatar_is_custom"] = False
        out.append(card)

    out.sort(key=lambda card: _search_rank(card, raw))
    return out[:limit]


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
            "username": clean_username(u.get("username"), u["id"]),
            "first_name": u.get("first_name"),
        })
    return rows


def display_name(doc: dict | None, fallback="Unknown") -> str:
    if not doc:
        return fallback
    uid = doc.get("id") or doc.get("telegram_id")
    return (clean_username(doc.get("first_name"), uid)
            or clean_username(doc.get("username"), uid)
            or fallback)
