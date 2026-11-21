"""Reusable auth-level gates.

Premium and admin are always resolved from the database / ADMIN_IDS on the
server, never from anything the client sends.
"""
from fastapi import Depends, HTTPException

from backend.app import rbac, status
from backend.app.auth import TgUser, get_current_user
from backend.app.db import miniapp_users


async def require_premium(tg: TgUser = Depends(get_current_user)) -> TgUser:
    doc = await miniapp_users.find_one(
        {"telegram_id": tg.id},
        {"premium_active": 1, "premium_expires_at": 1, "premium_until": 1},
    )
    if not status.is_premium(doc):
        raise HTTPException(status_code=403, detail="Premium is required")
    return tg


async def require_admin(tg: TgUser = Depends(get_current_user)) -> TgUser:
    role = await rbac.resolve_role(tg.id)
    if not rbac.has_permission(role, "admins:view"):
        raise HTTPException(status_code=403, detail="Admin only")
    return tg
