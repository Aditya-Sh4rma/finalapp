"""Server-side role resolution and permission checks for the Admin Panel.

Roles are never accepted from the client. The Owner role is deployment-level
(``ADMIN_IDS``) and immutable from the API. Admin and Moderator roles are
persisted in ``miniapp_users.role`` and are re-read on every sensitive request.

The legacy ``miniapp_users.is_admin`` flag is still honoured as an Admin role
so existing deployments do not lose access. New promotions always write the
``role`` field and keep ``is_admin`` in sync for older code paths.
"""
from dataclasses import dataclass

from fastapi import Depends, HTTPException

from backend.app.auth import TgUser, get_current_user
from backend.app.config import settings

OWNER = "owner"
ADMIN = "admin"
MODERATOR = "moderator"

STAFF_ROLES = (OWNER, ADMIN, MODERATOR)
MANAGEABLE_ROLES = (ADMIN, MODERATOR)

PERMISSIONS: dict[str, frozenset[str]] = {
    OWNER: frozenset({
        "dashboard:view",
        "users:view", "users:ban", "users:harem_delete",
        "premium:view", "premium:grant", "premium:revoke",
        "reports:view", "reports:moderate",
        "admins:view", "admins:manage",
        "logs:view",
        "tasks:view", "tasks:manage",
    }),
    ADMIN: frozenset({
        "dashboard:view",
        "users:view", "users:ban", "users:harem_delete",
        "premium:view", "premium:grant", "premium:revoke",
        "reports:view", "reports:moderate",
        "admins:view",
        "logs:view",
        "tasks:view", "tasks:manage",
    }),
    MODERATOR: frozenset({
        "dashboard:view",
        "reports:view", "reports:moderate",
    }),
}

ROLE_LABELS = {
    OWNER: "Owner",
    ADMIN: "Admin",
    MODERATOR: "Moderator",
}


def owner_ids() -> set[int]:
    out: set[int] = set()
    for raw in settings.ADMIN_IDS or []:
        try:
            out.add(int(raw))
        except (TypeError, ValueError):
            continue
    return out


def is_owner(user_id: int) -> bool:
    return int(user_id) in owner_ids()


def _db_role(doc: dict | None) -> str | None:
    doc = doc or {}
    role = doc.get("role")
    if role == ADMIN:
        return ADMIN
    if role == MODERATOR:
        return MODERATOR
    if doc.get("is_admin") is True:
        return ADMIN
    return None


async def resolve_role(user_id: int) -> str | None:
    """Return the current role from server-owned data only."""
    uid = int(user_id)
    if is_owner(uid):
        return OWNER
    from backend.app.db import miniapp_users

    doc = await miniapp_users.find_one(
        {"telegram_id": uid}, {"role": 1, "is_admin": 1})
    return _db_role(doc)


def permissions_for(role: str | None) -> list[str]:
    if role not in PERMISSIONS:
        return []
    return sorted(PERMISSIONS[role])


def has_permission(role: str | None, permission: str) -> bool:
    if role not in PERMISSIONS:
        return False
    return permission in PERMISSIONS[role]


def role_label(role: str | None) -> str:
    return ROLE_LABELS.get(role or "", "")


@dataclass(frozen=True)
class AdminActor:
    id: int
    role: str
    tg: TgUser

    @property
    def is_owner(self) -> bool:
        return self.role == OWNER


async def actor_for(tg: TgUser) -> AdminActor | None:
    role = await resolve_role(tg.id)
    if role is None:
        return None
    return AdminActor(id=int(tg.id), role=role, tg=tg)


def require_permission(permission: str):
    """FastAPI dependency; denies unknown roles and missing permissions."""

    async def _dep(tg: TgUser = Depends(get_current_user)) -> AdminActor:
        actor = await actor_for(tg)
        if actor is None or not has_permission(actor.role, permission):
            # Deliberately identical for "not staff" and "wrong role" so the
            # endpoint cannot be used to enumerate staff memberships.
            raise HTTPException(status_code=403, detail="Admin access required")
        return actor

    return _dep


async def has_any_role(user_id: int, *roles: str) -> bool:
    role = await resolve_role(user_id)
    return role in roles
