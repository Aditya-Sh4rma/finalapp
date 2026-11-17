"""Fixed premium palettes and effective cosmetic resolution.

The client may only send palette IDs. The server owns every colour and
resolves the effective style from the stored ``premium_until`` date, so an
expired subscription never leaks a premium look.
"""
from datetime import datetime, timezone

from backend.app.config import settings
from backend.app.db import miniapp_users
from backend.app.utils import ApiError, iso, utcnow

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

BADGES = [
    {"id": "star", "label": "Star", "icon": "star-filled"},
]

DEFAULT_NAME_COLOR_ID = "gold"
DEFAULT_BUBBLE_STYLE_ID = "gold"
DEFAULT_BADGE_ID = "star"

FREE_NAME_COLOR = "#8E8E93"

_NAME_BY_ID = {item["id"]: item for item in NAME_COLORS}
_BUBBLE_BY_ID = {item["id"]: item for item in BUBBLE_STYLES}
_BADGE_BY_ID = {item["id"]: item for item in BADGES}


def _as_dt(value) -> datetime | None:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if isinstance(value, str) and value:
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
            return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
        except ValueError:
            return None
    return None


def premium_until(doc: dict | None) -> datetime | None:
    return _as_dt((doc or {}).get("premium_until"))


def is_premium(doc: dict | None, now: datetime | None = None) -> bool:
    until = premium_until(doc)
    return bool(until and until > (now or utcnow()))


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
    badge_id = doc.get("badge_id")
    if badge_id not in _BADGE_BY_ID:
        badge_id = DEFAULT_BADGE_ID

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
        "badges": BADGES,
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
            "premium_until": 1,
            "name_color_id": 1,
            "bubble_style_id": 1,
            "badge_id": 1,
        },
    ) or {}
    active = is_premium(doc)
    return {
        "active": active,
        "until": iso(premium_until(doc)),
        "stored": {
            "name_color_id": doc.get("name_color_id"),
            "bubble_style_id": doc.get("bubble_style_id"),
            "badge_id": doc.get("badge_id"),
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
        {"premium_until": 1, "name_color_id": 1,
         "bubble_style_id": 1, "badge_id": 1},
    )
    if not is_premium(doc):
        raise ApiError(403, "PREMIUM_REQUIRED",
                       "Premium is required to change chat style")

    updates = {}
    name_id = _validate_id(name_color_id, _NAME_BY_ID, "name colour")
    bubble_id = _validate_id(bubble_style_id, _BUBBLE_BY_ID, "bubble style")
    badge_id = _validate_id(badge_id, _BADGE_BY_ID, "badge")
    if name_id is not None:
        updates["name_color_id"] = name_id
    if bubble_id is not None:
        updates["bubble_style_id"] = bubble_id
    if badge_id is not None:
        updates["badge_id"] = badge_id
    if updates:
        await miniapp_users.update_one(
            {"telegram_id": int(user_id)}, {"$set": updates})
    return await info_for_user(user_id)
