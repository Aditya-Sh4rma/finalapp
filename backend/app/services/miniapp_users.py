"""Mini-App user store.

All Mini-App-owned user state lives here, keyed by Telegram ID.
The bot's `user_collection_lmaoooo` remains untouched for core game data
(harem/ownership). The Mini App reads character ownership from there but
never writes its own fields into it.
"""
import re
import secrets

from backend.app.config import settings
from backend.app.db import miniapp_users
from backend.app.utils import clean_username, utcnow

DEFAULT_THEME = "light"


async def ensure_user(tg_user) -> dict:
    """Find or create a miniapp_users record for this Telegram user."""
    verified = bool(getattr(tg_user, "verified", False))
    signup_token = secrets.token_hex(8)
    doc = await miniapp_users.find_one_and_update(
        {"telegram_id": tg_user.id},
        {
            "$setOnInsert": {
                "telegram_id": tg_user.id,
                "username": clean_username(tg_user.username, tg_user.id),
                "first_name": tg_user.first_name or "",
                "photo_url": tg_user.photo_url or None,
                "coins": 0,
                "star_balance": 0,
                "spin_day": "",
                "spin_free_used": False,
                "spin_ad_used": False,
                "spin_paid_step": 0,
                "spin_count": 0,
                "last_spin_at": None,
                "theme_preference": DEFAULT_THEME,
                "welcome_granted": False,
                "global_chat_last_read": None,
                "announcements_last_read_id": None,
                # Legacy premium fields remain for older rows/clients; new
                # payments write both representations until the old cosmetics
                # path is retired.
                "premium_active": False,
                "premium_since": None,
                "premium_expires_at": None,
                "premium_until": None,
                "badge_selected": None,
                "name_color_id": None,
                "bubble_style_id": None,
                "profile_theme_id": None,
                "badge_id": None,
                "pinned_character_ids": [],
                "created_at": utcnow(),
                "_signup_token": signup_token,
            }
        },
        upsert=True,
        return_document=True,
    )
    existing = doc.pop("_signup_token", None) != signup_token

    # Sync identity fields only for verified Telegram users. Dev auth must
    # never overwrite a real player's username/first name.
    updates = {}
    username = clean_username(tg_user.username, tg_user.id)
    if verified:
        if username != (doc.get("username") or ""):
            updates["username"] = username
        if tg_user.first_name and tg_user.first_name != doc.get("first_name"):
            updates["first_name"] = tg_user.first_name
        if tg_user.photo_url and tg_user.photo_url != doc.get("photo_url"):
            updates["photo_url"] = tg_user.photo_url
    if updates:
        await miniapp_users.update_one(
            {"_id": doc["_id"]}, {"$set": updates})
        doc.update(updates)

    # Grant welcome bonus exactly once, and only to verified Telegram users.
    if verified and settings.WELCOME_COINS > 0 and not doc.get("welcome_granted"):
        from backend.app.services.coins import credit
        result = await miniapp_users.find_one_and_update(
            {"_id": doc["_id"], "welcome_granted": {"$ne": True}},
            {"$set": {"welcome_granted": True},
             "$inc": {"coins": settings.WELCOME_COINS}},
            return_document=True,
        )
        if result:
            from backend.app.db import coin_transactions
            from datetime import datetime, timezone
            await coin_transactions.insert_one({
                "user_id": tg_user.id,
                "amount": settings.WELCOME_COINS,
                "transaction_type": "welcome",
                "source": "miniapp_signup",
                "balance_after": result["coins"],
                "related_character_id": None,
                "related_auction_id": None,
                "related_trade_id": None,
                "created_at": utcnow(),
            })
            doc["coins"] = result["coins"]

    # Referral attribution happens only for accounts created by this request.
    # Existing users never have their referrer changed by a launch parameter.
    if not existing:
        try:
            from backend.app.services import tasks as tasks_service
            await tasks_service.attribute_referral(tg_user)
        except Exception:
            import logging
            logging.getLogger(__name__).exception(
                "referral attribution failed user=%s", tg_user.id)

    doc["photo_url"] = tg_user.photo_url or doc.get("photo_url")
    return doc


async def get_miniapp_profile(tg_user) -> dict:
    """Return the full Mini-App profile for /me endpoint."""
    doc = await ensure_user(tg_user)
    out = {k: v for k, v in doc.items() if k not in ("_id",)}
    out["id"] = out.pop("telegram_id")
    out["photo_url"] = tg_user.photo_url or ""
    return out


def display_name(doc: dict | None) -> str:
    if not doc:
        return "Player"
    uid = doc.get("telegram_id") or doc.get("id")
    return (clean_username(doc.get("first_name"), uid)
            or (f"Player {uid}" if uid else "Player"))
