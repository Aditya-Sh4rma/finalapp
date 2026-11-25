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
    bio_limit as status_bio_limit,
    pinned_limit as status_pinned_limit,
    premium_expires_at,
    PREMIUM_PLANS,
    DEFAULT_PREMIUM_PLAN_ID,
    PREMIUM_PRICE_STARS,
)
from backend.app.utils import ApiError, iso

# Canonical Premium palette. Dark and light variants are both server-owned so
# a name stays legible when the client switches theme without a reload.
NAME_COLORS = [
    {"id": "gold", "label": "Gold", "color": "#F5C453", "color_light": "#9A6B00"},
    {"id": "rose", "label": "Rose", "color": "#FF8FB8", "color_light": "#B8325F"},
    {"id": "sky", "label": "Sky", "color": "#7AB8FF", "color_light": "#1F62B8"},
    {"id": "mint", "label": "Mint", "color": "#5BE0A8", "color_light": "#0E7A52"},
    {"id": "violet", "label": "Violet", "color": "#C19BFF", "color_light": "#6A3FD0"},
    {"id": "orange", "label": "Orange", "color": "#FF9A5C", "color_light": "#B4530F"},
    {"id": "lime", "label": "Lime", "color": "#B6F04A", "color_light": "#4F7A00"},
    {"id": "aqua", "label": "Aqua", "color": "#4FD8F0", "color_light": "#0A7388"},
    {"id": "coral", "label": "Coral", "color": "#FF7A7A", "color_light": "#B93030"},
    {"id": "silver", "label": "Silver", "color": "#D0D0D8", "color_light": "#555560"},
]

# Bubble styles only change the 1px border. The canonical ids mirror the
# palette; legacy stored ids are mapped below instead of being deleted.
BUBBLE_STYLES = [
    {"id": "gold", "label": "Gold", "border": "#F5C453", "border_light": "#9A6B00"},
    {"id": "rose", "label": "Rose", "border": "#FF8FB8", "border_light": "#B8325F"},
    {"id": "sky", "label": "Sky", "border": "#7AB8FF", "border_light": "#1F62B8"},
    {"id": "mint", "label": "Mint", "border": "#5BE0A8", "border_light": "#0E7A52"},
    {"id": "violet", "label": "Violet", "border": "#C19BFF", "border_light": "#6A3FD0"},
    {"id": "orange", "label": "Orange", "border": "#FF9A5C", "border_light": "#B4530F"},
    {"id": "lime", "label": "Lime", "border": "#B6F04A", "border_light": "#4F7A00"},
    {"id": "aqua", "label": "Aqua", "border": "#4FD8F0", "border_light": "#0A7388"},
    {"id": "coral", "label": "Coral", "border": "#FF7A7A", "border_light": "#B93030"},
    {"id": "silver", "label": "Silver", "border": "#D0D0D8", "border_light": "#555560"},
]

DEFAULT_NAME_COLOR_ID = "gold"
DEFAULT_BUBBLE_STYLE_ID = "gold"

FREE_NAME_COLOR = "#8E8E93"

# Full-profile backdrops. The ids are server-owned; the client owns the CSS
# renderer so a theme can stay readable in every app theme. ``default`` clears
# the field instead of storing a theme id.
PROFILE_THEMES = [
    {"id": "default", "label": "Default", "description": "Your normal profile",
     "accent": "#D63359", "light": False},
    {"id": "sakura", "label": "Sakura", "description": "Ink, plum and falling petals",
     "accent": "#FFA9C6", "light": False},
    {"id": "blush", "label": "Blush", "description": "Soft rose paper",
     "accent": "#B3244B", "light": True},
    {"id": "midnight", "label": "Midnight", "description": "Starry indigo",
     "accent": "#A78BFA", "light": False},
    {"id": "aurora", "label": "Aurora", "description": "Green and violet light",
     "accent": "#6FF2C8", "light": False},
    {"id": "royal", "label": "Royal", "description": "Burgundy and gold",
     "accent": "#F2C879", "light": False},
    {"id": "mono", "label": "Mono", "description": "Ink and silver lines",
     "accent": "#D0D0D8", "light": False},
]
DEFAULT_PROFILE_THEME_ID = "default"

_NAME_BY_ID = {item["id"]: item for item in NAME_COLORS}
_BUBBLE_BY_ID = {item["id"]: item for item in BUBBLE_STYLES}
_PROFILE_THEME_BY_ID = {item["id"]: item for item in PROFILE_THEMES}

# Old palette ids remain readable; new writes use the canonical ids above.
_NAME_ALIASES = {
    "lilac": "violet",
    "pearl": "silver",
    "ruby": "coral",
}
_BUBBLE_ALIASES = {
    "sand": "gold",
    "pearl": "silver",
    "lilac": "violet",
    "ruby": "coral",
}


def _canonical_name_id(value):
    if not isinstance(value, str):
        return None
    value = _NAME_ALIASES.get(value, value)
    return value if value in _NAME_BY_ID else None


def _canonical_bubble_id(value):
    if not isinstance(value, str):
        return None
    value = _BUBBLE_ALIASES.get(value, value)
    return value if value in _BUBBLE_BY_ID else None


def _canonical_profile_theme_id(value):
    if not isinstance(value, str):
        return None
    value = value.strip()
    if value == DEFAULT_PROFILE_THEME_ID:
        return DEFAULT_PROFILE_THEME_ID
    return value if value in _PROFILE_THEME_BY_ID else None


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
    """Return the style clients should render for this user right now.

    Staff keep their cosmetics without buying Premium. Their badge is still
    resolved by ``effective_badge``, so the admin shield cannot be replaced.
    """
    doc = doc or {}
    until = premium_until(doc)
    uid = doc.get("telegram_id") or doc.get("id")
    staff = bool(uid) and status_is_staff(int(uid), doc)
    active = is_premium(doc)
    if not (active or staff):
        return {
            "premium": False,
            "staff": False,
            "name_color_id": None,
            "name_color": FREE_NAME_COLOR,
            "name_color_light": FREE_NAME_COLOR,
            "bubble_style_id": None,
            "bubble_border": None,
            "bubble_border_light": None,
            "profile_theme_id": None,
            "profile_theme": None,
            "badge_id": None,
            "until": iso(until),
        }

    name_id = _canonical_name_id(doc.get("name_color_id"))
    if name_id is None:
        name_id = DEFAULT_NAME_COLOR_ID
    bubble_id = _canonical_bubble_id(doc.get("bubble_style_id"))
    if bubble_id is None:
        bubble_id = DEFAULT_BUBBLE_STYLE_ID
    theme_id = _canonical_profile_theme_id(doc.get("profile_theme_id"))
    if theme_id == DEFAULT_PROFILE_THEME_ID:
        theme_id = None
    badge_id = doc.get("badge_selected") or doc.get("badge_id")
    meta = BADGE_DEFS.get(badge_id)
    if not meta or meta["requires"] != "premium":
        badge_id = DEFAULT_PREMIUM_BADGE
    if staff and uid:
        badge_id = effective_badge(int(uid), doc)
    name_meta = _NAME_BY_ID[name_id]
    bubble_meta = _BUBBLE_BY_ID[bubble_id]

    return {
        "premium": active,
        "staff": staff,
        "name_color_id": name_id,
        "name_color": name_meta["color"],
        "name_color_light": name_meta.get("color_light", name_meta["color"]),
        "bubble_style_id": bubble_id,
        "bubble_border": bubble_meta["border"],
        "bubble_border_light": bubble_meta.get(
            "border_light", bubble_meta["border"]),
        "profile_theme_id": theme_id,
        "profile_theme": _PROFILE_THEME_BY_ID.get(theme_id),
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
        "profile_themes": PROFILE_THEMES,
        "badges": _premium_badge_ids(),
    }


def _validate_id(value: str | None, table: dict, kind: str,
                 canonical=None) -> str | None:
    if value is None:
        return None
    resolved = canonical(value) if canonical else value
    if not isinstance(value, str) or resolved not in table:
        raise ApiError(400, "INVALID_PREMIUM_STYLE", f"Unknown {kind} id")
    return resolved


async def info_for_user(user_id: int) -> dict:
    doc = await miniapp_users.find_one(
        {"telegram_id": int(user_id)},
        {
            "telegram_id": 1,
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
        "price_stars": PREMIUM_PRICE_STARS,
        "plans": [dict(plan) for plan in PREMIUM_PLANS],
        "default_plan_id": DEFAULT_PREMIUM_PLAN_ID,
        "until": iso(premium_until(doc)),
        "premium_expires_at": iso(premium_until(doc)),
        "stored": {
            "name_color_id": doc.get("name_color_id"),
            "bubble_style_id": doc.get("bubble_style_id"),
            "profile_theme_id": doc.get("profile_theme_id"),
            "badge_id": doc.get("badge_selected") or doc.get("badge_id"),
        },
        "style": effective_style(doc),
        "palette": palette_payload(),
        "limits": {
            "free": {
                "chat": max(1, int(settings.CHAT_TEXT_LIMIT_FREE)),
                "bio": max(1, int(settings.PROFILES_BIO_LIMIT_FREE)),
                "pins": max(0, int(settings.PINNED_CHARACTERS_FREE)),
            },
            "premium": {
                "chat": max(1, int(settings.CHAT_TEXT_LIMIT_PREMIUM)),
                "bio": max(1, int(settings.PROFILES_BIO_LIMIT_PREMIUM)),
                "pins": max(0, int(settings.PINNED_CHARACTERS_PREMIUM)),
            },
        },
        "current_limits": {
            "chat": text_limit(doc),
            "bio": status_bio_limit(doc),
            "pins": status_pinned_limit(int(user_id), doc),
        },
        "text_limit": text_limit(doc),
        "rate": {
            "per_second": max(1, int(settings.CHAT_RATE_PER_SECOND)),
            "per_ten_seconds": max(1, int(settings.CHAT_RATE_PER_10_SECONDS)),
        },
    }


async def set_style(user_id: int, *, name_color_id: str | None = None,
                    bubble_style_id: str | None = None,
                    profile_theme_id: str | None = None,
                    badge_id: str | None = None) -> dict:
    doc = await miniapp_users.find_one(
        {"telegram_id": int(user_id)},
        {
            "telegram_id": 1,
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
    if not (is_premium(doc) or status_is_staff(int(user_id), doc)):
        raise ApiError(403, "PREMIUM_REQUIRED",
                       "Premium is required to change chat style")

    updates = {}
    name_id = _validate_id(
        name_color_id, _NAME_BY_ID, "name colour", _canonical_name_id)
    bubble_id = _validate_id(
        bubble_style_id, _BUBBLE_BY_ID, "bubble style", _canonical_bubble_id)
    theme_id = _validate_id(
        profile_theme_id, _PROFILE_THEME_BY_ID, "profile theme",
        _canonical_profile_theme_id)
    if name_id is not None:
        updates["name_color_id"] = name_id
    if bubble_id is not None:
        updates["bubble_style_id"] = bubble_id
    if theme_id is not None:
        updates["profile_theme_id"] = (
            None if theme_id == DEFAULT_PROFILE_THEME_ID else theme_id)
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
    "PROFILE_THEMES",
    "DEFAULT_PROFILE_THEME_ID",
    "effective_style",
    "info_for_user",
    "is_premium",
    "palette_payload",
    "premium_until",
    "set_style",
    "text_limit",
]
