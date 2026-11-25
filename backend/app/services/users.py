import asyncio
import re
from datetime import timedelta

from backend.app.db import users
from backend.app.config import settings
from backend.app.utils import clean_username, iso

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
    from backend.app import rbac, status

    uid = int(tg_user.id)
    role = await rbac.resolve_role(uid)
    from backend.app.config import settings
    from backend.app.premium import effective_style

    out.update({
        "user_id": uid,
        "role": role,
        "role_label": rbac.role_label(role),
        "is_admin": role in (rbac.OWNER, rbac.ADMIN),
        "is_staff": role is not None,
        "is_premium": status.is_premium(ma),
        "premium_expires_at": iso(status.premium_expires_at(ma)),
        "premium_style": effective_style(ma),
        "badge": status.effective_badge(uid, ma),
        "available_badges": status.available_badges(uid, ma),
        "bio_limit": status.bio_limit(ma),
        "chat_text_limit": (
            max(1, int(settings.CHAT_TEXT_LIMIT_PREMIUM))
            if status.is_premium(ma)
            else max(1, int(settings.CHAT_TEXT_LIMIT_FREE))
        ),
        "max_pinned_characters": status.pinned_limit(uid, ma),
        "premium_limits": {
            "chat": {
                "free": max(1, int(settings.CHAT_TEXT_LIMIT_FREE)),
                "premium": max(1, int(settings.CHAT_TEXT_LIMIT_PREMIUM)),
            },
            "bio": {
                "free": max(1, int(settings.PROFILES_BIO_LIMIT_FREE)),
                "premium": max(1, int(settings.PROFILES_BIO_LIMIT_PREMIUM)),
            },
            "pins": {
                "free": max(0, int(settings.PINNED_CHARACTERS_FREE)),
                "premium": max(0, int(settings.PINNED_CHARACTERS_PREMIUM)),
            },
        },
        "notification_prefs": {
            "auctions": True,
            "trades": True,
            "messages": True,
            "music": True,
            **((ma.get("notification_prefs") or {})),
        },
    })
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


def _id_prefix_ranges(raw: str) -> list[dict]:
    """Mongo ranges matching Telegram IDs whose decimal form starts with raw."""
    try:
        prefix = int(raw)
    except (TypeError, ValueError):
        return []
    if prefix < 0:
        return []
    ranges = []
    for exponent in range(0, 13):
        scale = 10 ** exponent
        ranges.append({
            "gte": prefix * scale,
            "lte": (prefix + 1) * scale - 1,
        })
    return ranges


async def search_all_users(q: str, limit: int = 10, offset: int = 0,
                           exclude_id: int | None = None):
    """Search Mini-App and bot players by name, username or Telegram ID.

    Bot-only players are deliberately returned without a photo: their profile
    is readable, but the Mini App does not pretend they have set one up.
    """
    from backend.app.db import miniapp_users
    from backend.app.services.profile_view import profile_card_map

    raw = (q or "").strip().lstrip("@")
    if len(raw) < 2:
        return [], 0

    term = re.escape(raw.lower())
    candidates: dict[int, dict] = {}
    bot_docs: dict[int, dict] = {}

    def add_candidate(uid, doc: dict, mini: bool):
        if not uid or uid == exclude_id:
            return
        card = candidates.setdefault(uid, {"id": uid})
        if mini:
            card["username"] = doc.get("username") or card.get("username")
            card["first_name"] = doc.get("first_name") or card.get("first_name")
            card["display_name"] = doc.get("display_name") or card.get("display_name")
            card["name"] = (doc.get("display_name") or doc.get("first_name")
                            or doc.get("username") or card.get("name"))
        else:
            card["username"] = doc.get("username") or card.get("username")
            card["first_name"] = doc.get("first_name") or card.get("first_name")
            card["name"] = (doc.get("first_name") or doc.get("username")
                            or card.get("name"))
            bot_docs[uid] = doc

    # Numeric searches also match IDs by decimal prefix. This avoids making
    # an attacker guess a full 10-digit ID one request at a time.
    id_ranges = _id_prefix_ranges(raw) if raw.isdigit() else []

    mini_clauses = [
        {"username": {"$regex": term, "$options": "i"}},
        {"first_name": {"$regex": term, "$options": "i"}},
        {"display_name": {"$regex": term, "$options": "i"}},
    ]
    mini_clauses += [{"telegram_id": {"$gte": r["gte"], "$lte": r["lte"]}}
                     for r in id_ranges]
    async for u in miniapp_users.find(
            {"$or": mini_clauses},
            {"telegram_id": 1, "username": 1, "first_name": 1,
             "display_name": 1}):
        add_candidate(u.get("telegram_id"), u, mini=True)

    bot_clauses = [
        {"username": {"$regex": term, "$options": "i"}},
        {"first_name": {"$regex": term, "$options": "i"}},
    ]
    bot_clauses += [{"id": {"$gte": r["gte"], "$lte": r["lte"]}}
                    for r in id_ranges]
    async for u in users.find(
            {"$or": bot_clauses},
            {"id": 1, "username": 1, "first_name": 1,
             "character_count": 1}):
        add_candidate(u.get("id"), u, mini=False)

    ordered = sorted(candidates.values(), key=lambda card: _search_rank(card, raw))
    total = len(ordered)
    page_cards = ordered[offset:offset + limit]
    page_ids = [card["id"] for card in page_cards]
    if not page_ids:
        return [], total

    registered_ids = {
        row["telegram_id"]
        async for row in miniapp_users.find(
            {"telegram_id": {"$in": page_ids}},
            {"telegram_id": 1},
        )
    }
    cards = await profile_card_map(page_ids, fallback_docs=bot_docs)
    out = []
    for card in page_cards:
        uid = card["id"]
        full = cards.get(uid)
        if not full:
            continue
        registered = uid in registered_ids
        full["is_registered"] = registered
        full["character_count"] = int(
            (bot_docs.get(uid) or {}).get("character_count") or 0)
        if not registered:
            full["photo_url"] = None
            full["avatar_url"] = None
            full["avatar_source"] = "placeholder"
            full["avatar_is_custom"] = False
        out.append(full)

    return out, total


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
            or (f"Player {uid}" if uid else fallback))
