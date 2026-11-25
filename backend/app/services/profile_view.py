"""Resolved public/own profile payloads.

One place decides the profile image priority: custom B2 avatar, then Telegram
avatar, then the existing initials placeholder. API responses never expose B2
object keys or permanent object URLs.
"""
import asyncio

from backend.app.config import settings
from backend.app.db import miniapp_users, users
from backend.app.premium import effective_style
from backend.app.services import media, social
from backend.app.services.harem import build_pinned_cards
from backend.app.status import (
    can_pin_characters,
    effective_badge,
    pinned_limit,
)
from backend.app.utils import clean_username, iso


def telegram_avatar_url(user_id: int) -> str | None:
    if not settings.BOT_TOKEN:
        return None
    from backend.app.routers.avatars import avatar_token_for

    token = avatar_token_for(int(user_id))
    return f"{settings.API_PREFIX}/users/{int(user_id)}/avatar?t={token}"


async def resolved_avatar(doc: dict, user_id: int | None = None) -> tuple[str | None, str]:
    uid = int(user_id or doc.get("telegram_id") or doc.get("id"))
    key = doc.get("avatar_key")
    if key:
        url = media.presigned_get_url(key)
        return (url, "custom") if url else (None, "placeholder")

    fallback = telegram_avatar_url(uid)
    if fallback:
        return fallback, "telegram"

    legacy = doc.get("miniapp_photo_url") or doc.get("photo_url")
    if legacy:
        return legacy, "telegram"
    return None, "placeholder"


def resolved_banner(doc: dict) -> tuple[str | None, bool]:
    key = doc.get("banner_key")
    if not key:
        return None, False
    return media.presigned_get_url(key), True


async def profile_card(doc: dict) -> dict:
    uid = int(doc.get("telegram_id") or doc.get("id"))
    avatar_url, avatar_source = await resolved_avatar(doc, uid)
    custom_name = (doc.get("display_name") or "").strip()
    telegram_name = (doc.get("first_name") or "").strip()
    username = clean_username(doc.get("username"), uid)
    if telegram_name and not clean_username(telegram_name, uid):
        telegram_name = ""
    name = custom_name or telegram_name or f"Player {uid}"
    return {
        "id": uid,
        "display_name": custom_name,
        "first_name": name,
        "telegram_first_name": telegram_name,
        "username": username,
        "name": name,
        "bio": (doc.get("bio") or "").strip(),
        "photo_url": avatar_url,
        "avatar_url": avatar_url,
        "avatar_source": avatar_source,
        "avatar_is_custom": bool(doc.get("avatar_key")),
        "premium_style": effective_style(doc),
        "badge": effective_badge(uid, doc),
    }


async def profile_card_map(
    user_ids: list[int],
    fallback_docs: dict[int, dict] | None = None,
) -> dict[int, dict]:
    ids = list(dict.fromkeys(int(x) for x in user_ids if x is not None))
    if not ids:
        return {}
    docs = {
        row["telegram_id"]: row
        async for row in miniapp_users.find(
            {"telegram_id": {"$in": ids}},
            {
                "telegram_id": 1,
                "display_name": 1,
                "first_name": 1,
                "username": 1,
                "bio": 1,
                "avatar_key": 1,
                "miniapp_photo_url": 1,
                "photo_url": 1,
                "banner_key": 1,
                "premium_active": 1,
                "premium_expires_at": 1,
                "premium_until": 1,
                "name_color_id": 1,
                "bubble_style_id": 1,
                "profile_theme_id": 1,
                "badge_id": 1,
                "badge_selected": 1,
                "role": 1,
                "is_admin": 1,
            },
        )
    }
    fallback_docs = fallback_docs or {}
    cards = await asyncio.gather(*[
        profile_card(
            docs.get(uid)
            or fallback_docs.get(uid)
            or {"telegram_id": uid}
        )
        for uid in ids
    ])
    return {card["id"]: card for card in cards}


async def pinned_cards(uid: int, doc: dict | None) -> list[dict]:
    """Pins visible on a profile right now.

    Premium is checked at read time, so an expired membership hides the
    section immediately. Ownership is checked again here, so characters that
    were sold or traded disappear without needing a write.
    """
    if not can_pin_characters(uid, doc):
        return []
    return await build_pinned_cards(
        uid, (doc or {}).get("pinned_character_ids"),
        limit=pinned_limit(uid, doc))


async def decorate_own_profile(out: dict, ma: dict) -> dict:
    uid = int(out["id"])
    card = await profile_card(ma)
    counts, reputation, pinned = await asyncio.gather(
        social.social_counts(uid),
        social.reputation_percent(uid),
        pinned_cards(uid, ma),
    )
    banner_url, banner_custom = resolved_banner(ma)
    out.update({
        "name": card["name"],
        "photo_url": card["photo_url"],
        "avatar_url": card["avatar_url"],
        "avatar_source": card["avatar_source"],
        "avatar_is_custom": bool(ma.get("avatar_key")),
        "banner_url": banner_url,
        "banner_is_custom": banner_custom,
        "followers_count": counts["followers_count"],
        "following_count": counts["following_count"],
        "reputation_percent": reputation,
        "is_self": True,
        "badge": card["badge"],
        "pinned_character_ids": [c["id"] for c in pinned],
        "pinned_characters": pinned,
        "can_pin_characters": can_pin_characters(uid, ma),
        "max_pinned_characters": pinned_limit(uid, ma),
    })
    return out


async def public_profile(target_id: int, viewer_id: int) -> dict | None:
    mini_doc, bot_doc = await asyncio.gather(
        miniapp_users.find_one({"telegram_id": target_id}),
        users.find_one(
            {"id": target_id},
            {"id": 1, "first_name": 1, "username": 1,
             "character_count": 1, "created_at": 1},
        ),
    )
    if not mini_doc and not bot_doc:
        return None

    base = dict(mini_doc or {})
    base["telegram_id"] = target_id
    if bot_doc:
        base.setdefault("first_name", bot_doc.get("first_name") or "")
        base.setdefault("username", bot_doc.get("username") or "")
    base["username"] = clean_username(base.get("username"), target_id)
    if not base.get("first_name"):
        base["first_name"] = f"Player {target_id}"

    card = await profile_card(base)
    is_registered = mini_doc is not None
    if not is_registered:
        # Bot-only players did not set up a Mini-App profile. Keep the public
        # page clean: no Telegram photo, banner or bio borrowed from elsewhere.
        card["photo_url"] = None
        card["avatar_url"] = None
        card["avatar_source"] = "placeholder"
        card["avatar_is_custom"] = False
        card["bio"] = ""
    counts, rep, pinned = await asyncio.gather(
        social.social_counts(target_id),
        social.rep_status(target_id, viewer_id),
        pinned_cards(target_id, base),
    )
    if not is_registered:
        counts = {"followers_count": 0, "following_count": 0}
        rep = {"reputation_percent": 0.0, "rep_given": False,
               "can_give_rep": False}
    is_following = (
        await social.is_following(viewer_id, target_id)
        if viewer_id != target_id else False
    )
    is_self = viewer_id == target_id
    banner_url, banner_custom = resolved_banner(base) if is_registered else (None, False)
    created_at = base.get("created_at") or (bot_doc or {}).get("created_at")

    return {
        "id": target_id,
        "username": card["username"],
        "display_name": card["display_name"],
        "first_name": card["first_name"],
        "name": card["name"],
        "bio": card["bio"],
        "photo_url": card["photo_url"],
        "avatar_url": card["avatar_url"],
        "avatar_source": card["avatar_source"],
        "avatar_is_custom": card["avatar_is_custom"],
        "banner_url": banner_url,
        "banner_is_custom": banner_custom,
        "followers_count": counts["followers_count"],
        "following_count": counts["following_count"],
        "is_following": is_following,
        "is_self": is_self,
        "is_registered": is_registered,
        "can_follow": is_registered and not is_self,
        "reputation_percent": rep["reputation_percent"],
        "rep_given": rep["rep_given"],
        "can_give_rep": rep["can_give_rep"] and is_registered and not is_self,
        "character_count": (bot_doc or {}).get("character_count", 0),
        "joined_at": iso(created_at),
        "badge": card["badge"],
        "premium_style": card.get("premium_style"),
        "pinned_character_ids": [c["id"] for c in pinned],
        "pinned_characters": pinned,
        "can_pin_characters": can_pin_characters(target_id, base),
        "max_pinned_characters": pinned_limit(target_id, base),
    }
