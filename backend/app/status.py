"""Premium, admin and badge resolution — the only source of truth.

Nothing in this module reads request bodies, query strings, headers or
client storage. Admin comes from the server env (ADMIN_IDS); Premium comes
from the user document. Every API response computes the effective badge
here, on the server, at read time.
"""
from datetime import datetime, timezone

from backend.app.config import settings

PREMIUM_PRICE_STARS = 50
MAX_PINNED_CHARACTERS = 4

# One server-side badge list. To add a badge later, add one entry here and
# one SVG entry in frontend/js/badges.js.
BADGES = {
    "star": {"requires": "premium", "label": "Premium"},
    "shield": {"requires": "admin", "label": "Admin"},
}

DEFAULT_PREMIUM_BADGE = "star"


def admin_ids() -> set[int]:
    """Read ADMIN_IDS on every call so configuration changes cannot be
    shadowed by a stale import-time cache."""
    out: set[int] = set()
    for raw in settings.ADMIN_IDS or []:
        try:
            out.add(int(raw))
        except (TypeError, ValueError):
            continue
    return out


def is_admin(uid: int) -> bool:
    return int(uid) in admin_ids()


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


def premium_expires_at(doc: dict | None) -> datetime | None:
    """New field first, then the legacy ``premium_until`` used by older
    Mini-App writes. ``None`` means either lifetime Premium or no Premium;
    use :func:`is_premium` to tell them apart."""
    doc = doc or {}
    return _as_dt(doc.get("premium_expires_at")) or _as_dt(
        doc.get("premium_until"))


def is_premium(doc: dict | None, now: datetime | None = None) -> bool:
    if not doc:
        return False
    now = now or datetime.now(timezone.utc)
    expires = premium_expires_at(doc)
    if expires is not None:
        return expires > now
    # No expiry set: only a live premium_active flag means lifetime access.
    return bool(doc.get("premium_active"))


def effective_badge(uid: int, doc: dict | None) -> str | None:
    if is_admin(uid):
        return "shield"
    if not is_premium(doc):
        return None
    doc = doc or {}
    selected = doc.get("badge_selected") or doc.get("badge_id")
    if selected in BADGES and BADGES[selected]["requires"] == "premium":
        return selected
    return DEFAULT_PREMIUM_BADGE


def available_badges(uid: int, doc: dict | None) -> list[str]:
    """Badge ids this user may select. Admins cannot change their shield."""
    if is_admin(uid) or not is_premium(doc):
        return []
    return [
        badge_id for badge_id, meta in BADGES.items()
        if meta["requires"] == "premium"
    ]


def can_pin_characters(uid: int, doc: dict | None) -> bool:
    """Pinned profile characters are a Premium feature; admins always get it."""
    return is_admin(uid) or is_premium(doc)


def badge_requires(badge_id: str) -> str | None:
    meta = BADGES.get(badge_id)
    return meta["requires"] if meta else None
