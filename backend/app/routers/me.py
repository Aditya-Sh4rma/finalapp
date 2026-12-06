import math

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from pydantic import BaseModel, ConfigDict, Field, field_validator

from backend.app import status
from backend.app.auth import TgUser, get_current_user
from backend.app.config import settings
from backend.app.rate_limit import hit as rate_hit
from backend.app.routers.common import page_params
from backend.app.services import coins, media, profile_media, users as users_service
from backend.app.services.harem import (
    build_pinned_cards,
    character_detail_for_user,
    get_harem_entries,
)
from backend.app.utils import ApiError, utcnow

router = APIRouter(tags=["me"])

PROFILE_NAME_MAX = 32


@router.post("/me/theme")
async def set_theme(body: dict, tg: TgUser = Depends(get_current_user)):
    from backend.app.db import miniapp_users
    val = body.get("theme_preference")
    if val not in ("light", "dark"):
        raise HTTPException(status_code=400, detail="Invalid theme value")
    await miniapp_users.update_one(
        {"telegram_id": tg.id},
        {"$set": {"theme_preference": val}},
        upsert=True,
    )
    return {"ok": True, "theme": val}


DEFAULT_NOTIFICATION_PREFS = {
    "auctions": True,
    "trades": True,
    "messages": True,
    "music": True,
}


class NotificationPrefsBody(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    auctions: bool = True
    trades: bool = True
    messages: bool = True
    music: bool = True


@router.get("/me/notification-prefs")
async def get_notification_prefs(tg: TgUser = Depends(get_current_user)):
    from backend.app.db import miniapp_users

    doc = await miniapp_users.find_one(
        {"telegram_id": tg.id}, {"notification_prefs": 1}) or {}
    stored = doc.get("notification_prefs") or {}
    prefs = {
        key: bool(stored.get(key, default))
        for key, default in DEFAULT_NOTIFICATION_PREFS.items()
    }
    return {"prefs": prefs}


@router.put("/me/notification-prefs")
async def set_notification_prefs(
    body: NotificationPrefsBody,
    tg: TgUser = Depends(get_current_user),
):
    from backend.app.db import miniapp_users

    prefs = body.model_dump()
    await miniapp_users.update_one(
        {"telegram_id": tg.id},
        {"$set": {"notification_prefs": prefs}},
        upsert=True,
    )
    return {"ok": True, "prefs": prefs}


@router.get("/public-config")
async def public_config():
    """Safe values the launch gate can read without Telegram auth."""
    from backend.app.config import settings as s

    return {
        "bot_username": s.BOT_USERNAME,
        "mini_app_short_name": s.MINI_APP_SHORT_NAME,
        "support_chat_url": s.SUPPORT_CHAT_URL,
    }


@router.get("/meta")
async def meta(tg: TgUser = Depends(get_current_user)):
    import time as _time

    from backend.app.config import settings as s

    return {
        "chat_max_message_length": s.CHAT_MAX_MESSAGE_LENGTH,
        "chat_text_limit_free": s.CHAT_TEXT_LIMIT_FREE,
        "chat_text_limit_premium": s.CHAT_TEXT_LIMIT_PREMIUM,
        "chat_rate_per_second": s.CHAT_RATE_PER_SECOND,
        "chat_rate_per_10_seconds": s.CHAT_RATE_PER_10_SECONDS,
        "bio_limit_free": s.PROFILES_BIO_LIMIT_FREE,
        "bio_limit_premium": s.PROFILES_BIO_LIMIT_PREMIUM,
        "pin_limit_free": s.PINNED_CHARACTERS_FREE,
        "pin_limit_premium": s.PINNED_CHARACTERS_PREMIUM,
        "support_chat_url": s.SUPPORT_CHAT_URL,
        "img_ver": str(int(_time.time())) if not hasattr(s, "_BOOT") else s._BOOT,
    }


@router.get("/me")
async def me(tg: TgUser = Depends(get_current_user)):
    profile = await users_service.get_profile(tg)
    return profile


class BadgeBody(BaseModel):
    """Only a plain string from the server badge whitelist is accepted."""

    model_config = ConfigDict(extra="forbid", strict=True)

    badge: str = Field(min_length=1, max_length=32)

    @field_validator("badge")
    @classmethod
    def _known_badge(cls, value: str) -> str:
        if value not in status.BADGES:
            raise ValueError("Unknown badge")
        return value


@router.put("/me/badge")
async def set_badge(body: BadgeBody, tg: TgUser = Depends(get_current_user)):
    from backend.app.db import miniapp_users

    rate_hit("badge_change", tg.id, 10, 60)

    doc = await miniapp_users.find_one(
        {"telegram_id": tg.id},
        {"premium_active": 1, "premium_expires_at": 1,
         "premium_until": 1, "badge_selected": 1, "badge_id": 1,
         "role": 1, "is_admin": 1},
    )
    if status.is_staff_doc(tg.id, doc):
        raise ApiError(403, "ADMIN_BADGE_FIXED",
                       "The admin badge is assigned automatically")
    if not status.is_premium(doc):
        raise ApiError(403, "PREMIUM_REQUIRED", "Premium is required")
    if body.badge not in status.available_badges(tg.id, doc):
        raise ApiError(403, "BADGE_NOT_AVAILABLE",
                       "This badge is not available")

    await miniapp_users.update_one(
        {"telegram_id": tg.id},
        {"$set": {"badge_selected": body.badge,
                  "badge_id": body.badge}},
    )
    updated = dict(doc or {})
    updated["badge_selected"] = body.badge
    return {"ok": True, "badge": status.effective_badge(tg.id, updated)}


class PinnedBody(BaseModel):
    """Owned character ids in display order; the cap depends on the plan."""

    model_config = ConfigDict(extra="forbid", strict=True)

    character_ids: list[int] = Field(
        default_factory=list, max_length=status.MAX_PINNED_CHARACTERS)

    @field_validator("character_ids")
    @classmethod
    def _unique_ids(cls, value: list[int]) -> list[int]:
        if len(set(value)) != len(value):
            raise ValueError("Duplicate character ids")
        return value


@router.put("/me/pinned")
async def set_pinned_characters(
    body: PinnedBody,
    tg: TgUser = Depends(get_current_user),
):
    from backend.app.db import miniapp_users

    rate_hit("pinned_characters", tg.id, 20, 60)

    doc = await miniapp_users.find_one(
        {"telegram_id": tg.id},
        {"premium_active": 1, "premium_expires_at": 1,
         "premium_until": 1, "pinned_character_ids": 1,
         "role": 1, "is_admin": 1},
    )
    pin_limit = status.pinned_limit(tg.id, doc)
    if len(body.character_ids) > pin_limit:
        raise ApiError(403, "PIN_LIMIT",
                       f"You can pin up to {pin_limit} characters")
    if any(int(cid) <= 0 for cid in body.character_ids):
        raise ApiError(400, "INVALID_CHARACTER", "Invalid character id")

    entries = await get_harem_entries(tg.id)
    owned = {int(e["id"]) for e in entries if e.get("id") is not None}
    if any(int(cid) not in owned for cid in body.character_ids):
        raise ApiError(403, "NOT_OWNED",
                       "You can only pin characters you own")

    ids = [int(cid) for cid in body.character_ids]
    await miniapp_users.update_one(
        {"telegram_id": tg.id},
        {"$set": {"pinned_character_ids": ids}},
    )
    cards = await build_pinned_cards(tg.id, ids, limit=pin_limit)
    return {
        "ok": True,
        "pinned_character_ids": [card["id"] for card in cards],
        "pinned_characters": cards,
        "can_pin_characters": True,
        "max_pinned_characters": pin_limit,
    }


@router.post("/me/profile")
async def update_profile(body: dict, tg: TgUser = Depends(get_current_user)):
    from backend.app.db import miniapp_users

    raw_name = body.get("display_name")
    raw_bio = body.get("bio")
    if not isinstance(raw_name, str) or not isinstance(raw_bio, str):
        raise ApiError(400, "INVALID_PROFILE", "Display name and bio must be text")

    name = " ".join(raw_name.split())
    bio = "\n".join(line.rstrip() for line in raw_bio.replace("\r\n", "\n").replace("\r", "\n").split("\n")).strip()

    if not name:
        raise ApiError(400, "INVALID_NAME", "Display name cannot be empty")
    if len(name) > PROFILE_NAME_MAX:
        raise ApiError(400, "INVALID_NAME", f"Display name must be {PROFILE_NAME_MAX} characters or fewer")

    doc = await miniapp_users.find_one(
        {"telegram_id": tg.id},
        {"premium_active": 1, "premium_expires_at": 1, "premium_until": 1},
    )
    bio_limit = status.bio_limit(doc)
    if len(bio) > bio_limit:
        raise ApiError(400, "INVALID_BIO",
                       f"Bio must be {bio_limit} characters or fewer")

    await users_service.ensure_user(tg)
    await miniapp_users.update_one(
        {"telegram_id": tg.id},
        {"$set": {
            "display_name": name,
            "bio": bio,
            "profile_updated_at": utcnow(),
        }},
    )
    return await users_service.get_profile(tg)


@router.get("/me/collection-value")
async def collection_value(tg: TgUser = Depends(get_current_user)):
    doc = await users_service.ensure_user(tg)
    value = await users_service.compute_collection_value(doc)
    return {"value": value}


async def _read_upload(file: UploadFile) -> bytes:
    data = await file.read(media.MAX_UPLOAD_BYTES + 1)
    if len(data) > media.MAX_UPLOAD_BYTES:
        raise ApiError(413, "IMAGE_TOO_LARGE", "Image must be 8 MB or smaller")
    if not data:
        raise ApiError(400, "INVALID_IMAGE", "Choose an image to upload")
    return data


async def _replace_profile_media(tg: TgUser, kind: str, file: UploadFile) -> dict:
    await users_service.ensure_user(tg)
    data = await _read_upload(file)
    await profile_media.replace_image(tg.id, kind, data)
    return await users_service.get_profile(tg)


@router.post("/me/avatar")
async def upload_avatar(
    file: UploadFile = File(...),
    tg: TgUser = Depends(get_current_user),
):
    return await _replace_profile_media(tg, "avatar", file)


@router.delete("/me/avatar")
async def delete_avatar(tg: TgUser = Depends(get_current_user)):
    await users_service.ensure_user(tg)
    await profile_media.remove_image(tg.id, "avatar")
    return await users_service.get_profile(tg)


@router.post("/me/banner")
async def upload_banner(
    file: UploadFile = File(...),
    tg: TgUser = Depends(get_current_user),
):
    return await _replace_profile_media(tg, "banner", file)


@router.delete("/me/banner")
async def delete_banner(tg: TgUser = Depends(get_current_user)):
    await users_service.ensure_user(tg)
    await profile_media.remove_image(tg.id, "banner")
    return await users_service.get_profile(tg)


@router.get("/me/transactions")
async def my_transactions(
    page: int = Query(1), limit: int = Query(20),
    type: str | None = Query(None),
    tg: TgUser = Depends(get_current_user),
):
    page, limit = page_params(page, limit)
    return await coins.list_transactions(tg.id, page, limit, type)


@router.post("/harem/{character_id}/favorite")
async def toggle_favorite(character_id: int, tg: TgUser = Depends(get_current_user)):
    detail = await character_detail_for_user(tg.id, character_id)
    if not detail:
        raise ApiError(404, "CHARACTER_NOT_FOUND", "Character does not exist")
    favorited = await users_service.toggle_favorite(tg.id, character_id)
    return {"favorited": favorited}


@router.get("/users/search")
async def user_search(
    q: str = Query(..., min_length=2),
    limit: int = Query(10, ge=1, le=30),
    page: int = Query(1, ge=1),
    tg: TgUser = Depends(get_current_user),
):
    from backend.app.services.users import search_all_users
    offset = (page - 1) * limit
    rows, total = await search_all_users(
        q, limit=limit, offset=offset, exclude_id=tg.id)
    return {
        "items": rows,
        "total": total,
        "page": page,
        "limit": limit,
        "has_more": offset + len(rows) < total,
    }
