"""Fixed premium palettes and effective cosmetic resolution.

The client may only send palette IDs. The server owns every colour and
resolves the effective style and badge from the user document, so an expired
subscription never leaks a premium look. Premium and admin truth live in
``backend.app.status``; this module only styles the cosmetics.
"""
from datetime import datetime

from backend.app.config import settings
from backend.app.db import miniapp_users
from backend.app.status import (
    BADGES as BADGE_DEFS,
    DEFAULT_PREMIUM_BADGE,
    available_badges,
    effective_badge,
    is_admin,
    is_admin_doc,
    is_premium as status_is_premium,
    is_staff_doc as status_is_staff,
    premium_expires_at,
)
from backend.app.utils import ApiError, iso

# Fixed name colours. Every entry is bright enough on #000000 and on the
# other-user bubble #26262A without relying on glow or gradients.
NAME_COLORS = [
    {"id": "gold", "label": "Gold", "color": "#F5C453"},
    {"id": "rose", "label": "Rose", "color": "#FF8FA8"},
    {"id": "coral", "label": "Coral", "color": "#FF9F7A"},
    {"id": "mint", "label": "Mint", "color": "#5EEAD4"},
    {"id": "sky", "label": "Sky", "color": "#7DD3FC"},
    {"id": "lilac", "label": "Lilac", "color": "#C4B5FD"},
    {"id": "lime", "label": "Lime", "color": "#BEF264"},
    {"id": "pearl", "label": "Pearl", "color": "#E5E7EB"},
    {"id": "ruby", "label": "Ruby", "color": "#FF6B81"},
]

# Bubble styles only change the 1px border; the fill stays #D6335A for own
# messages and #26262A for everyone else. Default premium border is #8A6A1F.
BUBBLE_STYLES = [
    {"id": "gold", "label": "Gold", "border": "#8A6A1F"},
    {"id": "rose", "label": "Rose", "border": "#FF375F"},
    {"id": "violet", "label": "Violet", "border": "#8B5CF6"},
    {"id": "mint", "label": "Mint", "border": "#34D399"},
    {"id": "sky", "label": "Sky", "border": "#0A84FF"},
    {"id": "sand", "label": "Sand", "border": "#D9B36C"},
    {"id": "pearl", "label": "Pearl", "border": "#A1A1AA"},
]

DEFAULT_NAME_COLOR_ID = "gold"
DEFAULT_BUBBLE_STYLE_ID = "gold"

FREE_NAME_COLOR = "#8E8E93"

_NAME_BY_ID = {item["id"]: item for item in NAME_COLORS}
_BUBBLE_BY_ID = {item["id"]: item for item in BUBBLE_STYLES}


def _premium_badge_ids() -> list[dict]:
    return [
        {
            "id": badge_id,
            "label": meta["label"],
            "icon": "star-filled" if badge_id == "star" else "badge-check",
        }
        for badge_id, meta in BADGE_DEFS.items()
        if meta["requires"] == "premium"
    ]


def premium_until(doc: dict | None) -> datetime | None:
    return premium_expires_at(doc)


def is_premium(doc: dict | None, now: datetime | None = None) -> bool:
    return status_is_premium(doc, now)


def effective_style(doc: dict | None) -> dict:
    """Return the style clients should render for this user right now."""
    doc = doc or {}
    until = premium_until(doc)
    if not is_premium(doc):
        return {
            "premium": False,
            "name_color_id": None,
            "name_color": FREE_NAME_COLOR,
            "bubble_style_id": None,
            "bubble_border": None,
            "badge_id": None,
            "until": iso(until),
        }

    name_id = doc.get("name_color_id")
    if name_id not in _NAME_BY_ID:
        name_id = DEFAULT_NAME_COLOR_ID
    bubble_id = doc.get("bubble_style_id")
    if bubble_id not in _BUBBLE_BY_ID:
        bubble_id = DEFAULT_BUBBLE_STYLE_ID
    badge_id = doc.get("badge_selected") or doc.get("badge_id")
    meta = BADGE_DEFS.get(badge_id)
    if not meta or meta["requires"] != "premium":
        badge_id = DEFAULT_PREMIUM_BADGE

    return {
        "premium": True,
        "name_color_id": name_id,
        "name_color": _NAME_BY_ID[name_id]["color"],
        "bubble_style_id": bubble_id,
        "bubble_border": _BUBBLE_BY_ID[bubble_id]["border"],
        "badge_id": badge_id,
        "until": iso(until),
    }


def text_limit(doc: dict | None) -> int:
    if is_premium(doc):
        return max(1, int(settings.CHAT_TEXT_LIMIT_PREMIUM))
    return max(1, int(settings.CHAT_TEXT_LIMIT_FREE))


def palette_payload() -> dict:
    return {
        "name_colors": NAME_COLORS,
        "bubble_styles": BUBBLE_STYLES,
        "badges": _premium_badge_ids(),
    }


def _validate_id(value: str | None, table: dict, kind: str) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str) or value not in table:
        raise ApiError(400, "INVALID_PREMIUM_STYLE", f"Unknown {kind} id")
    return value


async def info_for_user(user_id: int) -> dict:
    doc = await miniapp_users.find_one(
        {"telegram_id": int(user_id)},
        {
            "premium_active": 1,
            "premium_expires_at": 1,
            "premium_until": 1,
            "name_color_id": 1,
            "bubble_style_id": 1,
            "badge_id": 1,
            "badge_selected": 1,
            "role": 1,
            "is_admin": 1,
        },
    ) or {}
    active = is_premium(doc)
    staff = status_is_staff(int(user_id), doc)
    if is_admin(int(user_id)):
        role = "owner"
    elif doc.get("role") in ("admin", "moderator"):
        role = doc["role"]
    elif doc.get("is_admin") is True:
        role = "admin"
    else:
        role = None
    return {
        "active": active,
        "is_premium": active,
        "is_admin": is_admin_doc(int(user_id), doc),
        "is_staff": staff,
        "role": role,
        "badge": effective_badge(int(user_id), doc),
        "available_badges": available_badges(int(user_id), doc),
        "price_stars": 50,
        "until": iso(premium_until(doc)),
        "premium_expires_at": iso(premium_until(doc)),
        "stored": {
            "name_color_id": doc.get("name_color_id"),
            "bubble_style_id": doc.get("bubble_style_id"),
            "badge_id": doc.get("badge_selected") or doc.get("badge_id"),
        },
        "style": effective_style(doc),
        "palette": palette_payload(),
        "limits": {
            "free": max(1, int(settings.CHAT_TEXT_LIMIT_FREE)),
            "premium": max(1, int(settings.CHAT_TEXT_LIMIT_PREMIUM)),
        },
        "text_limit": text_limit(doc),
        "rate": {
            "per_second": max(1, int(settings.CHAT_RATE_PER_SECOND)),
            "per_ten_seconds": max(1, int(settings.CHAT_RATE_PER_10_SECONDS)),
        },
    }


async def set_style(user_id: int, *, name_color_id: str | None = None,
                    bubble_style_id: str | None = None,
                    badge_id: str | None = None) -> dict:
    doc = await miniapp_users.find_one(
        {"telegram_id": int(user_id)},
        {
            "premium_active": 1,
            "premium_expires_at": 1,
            "premium_until": 1,
            "name_color_id": 1,
            "bubble_style_id": 1,
            "badge_id": 1,
            "badge_selected": 1,
            "role": 1,
            "is_admin": 1,
        },
    )
    if not is_premium(doc):
        raise ApiError(403, "PREMIUM_REQUIRED",
                       "Premium is required to change chat style")

    updates = {}
    name_id = _validate_id(name_color_id, _NAME_BY_ID, "name colour")
    bubble_id = _validate_id(bubble_style_id, _BUBBLE_BY_ID, "bubble style")
    if name_id is not None:
        updates["name_color_id"] = name_id
    if bubble_id is not None:
        updates["bubble_style_id"] = bubble_id
    if badge_id is not None:
        if is_admin_doc(int(user_id), doc):
            raise ApiError(403, "ADMIN_BADGE_FIXED",
                           "Admin badge is assigned automatically")
        meta = BADGE_DEFS.get(badge_id)
        if not meta:
            raise ApiError(400, "INVALID_PREMIUM_STYLE", "Unknown badge id")
        if meta["requires"] != "premium":
            raise ApiError(403, "BADGE_NOT_AVAILABLE",
                           "This badge is not available")
        updates["badge_selected"] = badge_id
        updates["badge_id"] = badge_id  # keep legacy reader in sync
    if updates:
        await miniapp_users.update_one(
            {"telegram_id": int(user_id)}, {"$set": updates})
    return await info_for_user(user_id)


__all__ = [
    "NAME_COLORS",
    "BUBBLE_STYLES",
    "effective_style",
    "info_for_user",
    "is_premium",
    "palette_payload",
    "premium_until",
    "set_style",
    "text_limit",
]
