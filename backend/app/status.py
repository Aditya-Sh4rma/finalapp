"""Premium, admin and badge resolution — the only source of truth.

Nothing in this module reads request bodies, query strings, headers or
client storage. Admin comes from the server env (ADMIN_IDS); Premium comes
from the user document. Every API response computes the effective badge
here, on the server, at read time.
"""
from datetime import datetime, timezone

from backend.app.config import settings

# Server-owned Premium catalogue. The client sends only one of these ids;
# prices, durations and names are never trusted from the request.
PREMIUM_PLANS = (
    {
        "id": "premium_1m",
        "name": "1 month",
        "label": "Monthly",
        "price_stars": max(1, int(settings.PREMIUM_PLAN_1M_STARS)),
        "duration_days": 30,
    },
    {
        "id": "premium_3m",
        "name": "3 months",
        "label": "Quarterly",
        "price_stars": max(1, int(settings.PREMIUM_PLAN_3M_STARS)),
        "duration_days": 90,
    },
    {
        "id": "premium_12m",
        "name": "1 year",
        "label": "Yearly",
        "price_stars": max(1, int(settings.PREMIUM_PLAN_12M_STARS)),
        "duration_days": 365,
    },
)
DEFAULT_PREMIUM_PLAN_ID = "premium_3m"
PREMIUM_PRICE_STARS = min(plan["price_stars"] for plan in PREMIUM_PLANS)

PREMIUM_PLAN_BY_ID = {plan["id"]: plan for plan in PREMIUM_PLANS}

# Absolute API cap; the per-user cap is resolved by pinned_limit().
MAX_PINNED_CHARACTERS = max(
    int(settings.PINNED_CHARACTERS_FREE),
    int(settings.PINNED_CHARACTERS_PREMIUM),
)

# One server-side badge list. To add a badge later, add one entry here and
# one SVG entry in frontend/js/badges.js.
BADGES = {
    "star": {"requires": "premium", "label": "Premium"},
    "verified": {"requires": "premium", "label": "Verified"},
    "waifu": {"requires": "premium", "label": "Waifu"},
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


def is_staff_doc(uid: int, doc: dict | None) -> bool:
    """Staff status resolved from a user document already loaded for the
    request. The deployment-level Owner check stays the final authority."""
    if is_admin(uid):
        return True
    doc = doc or {}
    return doc.get("role") in ("admin", "moderator") or bool(
        doc.get("is_admin") is True)


def is_admin_doc(uid: int, doc: dict | None) -> bool:
    if is_admin(uid):
        return True
    doc = doc or {}
    return doc.get("role") == "admin" or doc.get("is_admin") is True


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
    if is_staff_doc(uid, doc):
        return "shield"
    if not is_premium(doc):
        return None
    doc = doc or {}
    selected = doc.get("badge_selected") or doc.get("badge_id")
    if selected in BADGES and BADGES[selected]["requires"] == "premium":
        return selected
    return DEFAULT_PREMIUM_BADGE


def available_badges(uid: int, doc: dict | None) -> list[str]:
    """Badge ids this user may select. Staff cannot change their shield."""
    if is_staff_doc(uid, doc) or not is_premium(doc):
        return []
    return [
        badge_id for badge_id, meta in BADGES.items()
        if meta["requires"] == "premium"
    ]


def premium_plan(plan_id: str | None) -> dict | None:
    """Resolve a client plan id against the server catalogue."""
    if plan_id is None:
        return PREMIUM_PLAN_BY_ID.get(DEFAULT_PREMIUM_PLAN_ID)
    if not isinstance(plan_id, str):
        return None
    return PREMIUM_PLAN_BY_ID.get(plan_id)


def pinned_limit(uid: int, doc: dict | None) -> int:
    """Free accounts get a small pin strip; Premium and staff get the full one."""
    if is_staff_doc(uid, doc) or is_premium(doc):
        return max(0, int(settings.PINNED_CHARACTERS_PREMIUM))
    return max(0, int(settings.PINNED_CHARACTERS_FREE))


def bio_limit(doc: dict | None) -> int:
    if is_premium(doc):
        return max(1, int(settings.PROFILES_BIO_LIMIT_PREMIUM))
    return max(1, int(settings.PROFILES_BIO_LIMIT_FREE))


def can_pin_characters(uid: int, doc: dict | None) -> bool:
    """Every account can pin; the cap differs between Free and Premium."""
    return pinned_limit(uid, doc) > 0


def badge_requires(badge_id: str) -> str | None:
    meta = BADGES.get(badge_id)
    return meta["requires"] if meta else None
