"""Admin Panel API.

Every route resolves the caller's role from server-owned data through
``rbac.require_permission``. Query strings, bodies and frontend state are
never treated as authorization.
"""
from typing import Literal

from fastapi import APIRouter, Body, Depends, Path, Query
from pydantic import BaseModel, ConfigDict, Field

from backend.app import rbac
from backend.app.rate_limit import hit as rate_hit
from backend.app.services import admin as admin_service
from backend.app.utils import ApiError

router = APIRouter(prefix="/admin", tags=["admin"])

class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    reason: str = Field(default="", max_length=300)
    request_id: str | None = Field(
        default=None, min_length=8, max_length=64,
        pattern=r"^[A-Za-z0-9_-]+$",
    )


class BanBody(_Body):
    pass


class UnbanBody(_Body):
    pass


class HaremDeleteBody(_Body):
    confirm: bool
    expected_characters: int = Field(ge=0, le=10_000_000)


class PremiumGrantBody(_Body):
    telegram_id: int = Field(ge=1, le=10**12)
    days: Literal[30, 90]


class PremiumRevokeBody(_Body):
    telegram_id: int = Field(ge=1, le=10**12)


class ReportActionBody(_Body):
    pass


class AdminPromoteBody(_Body):
    telegram_id: int = Field(ge=1, le=10**12)
    role: Literal["admin", "moderator"]


class AdminRemoveBody(_Body):
    pass


def _read_hit(actor: rbac.AdminActor) -> None:
    rate_hit("admin_read", actor.id, 120, 60)


def _write_hit(actor: rbac.AdminActor) -> None:
    rate_hit("admin_write", actor.id, 30, 60)


def _destructive_hit(actor: rbac.AdminActor) -> None:
    rate_hit("admin_destructive", actor.id, 10, 60)


DASHBOARD = Depends(rbac.require_permission("dashboard:view"))
USERS_VIEW = Depends(rbac.require_permission("users:view"))
USERS_BAN = Depends(rbac.require_permission("users:ban"))
HAREM_DELETE = Depends(rbac.require_permission("users:harem_delete"))
PREMIUM_VIEW = Depends(rbac.require_permission("premium:view"))
PREMIUM_GRANT = Depends(rbac.require_permission("premium:grant"))
PREMIUM_REVOKE = Depends(rbac.require_permission("premium:revoke"))
REPORTS_VIEW = Depends(rbac.require_permission("reports:view"))
REPORTS_MODERATE = Depends(rbac.require_permission("reports:moderate"))
ADMINS_VIEW = Depends(rbac.require_permission("admins:view"))
ADMINS_MANAGE = Depends(rbac.require_permission("admins:manage"))
LOGS_VIEW = Depends(rbac.require_permission("logs:view"))


@router.get("/access")
async def access(actor: rbac.AdminActor = DASHBOARD):
    """Small bootstrap payload for the page shell; never used for auth."""
    _read_hit(actor)
    return {
        "role": actor.role,
        "role_label": rbac.role_label(actor.role),
        "is_owner": actor.is_owner,
        "permissions": rbac.permissions_for(actor.role),
    }


@router.get("/dashboard")
async def dashboard(actor: rbac.AdminActor = DASHBOARD):
    _read_hit(actor)
    return await admin_service.dashboard()


@router.get("/users/search")
async def search_user(
    telegram_id: int = Query(..., ge=1, le=10**12),
    actor: rbac.AdminActor = USERS_VIEW,
):
    _read_hit(actor)
    return await admin_service.find_user(telegram_id)


@router.get("/users/{telegram_id}")
async def user_detail(
    telegram_id: int = Path(..., ge=1, le=10**12),
    actor: rbac.AdminActor = USERS_VIEW,
):
    _read_hit(actor)
    return await admin_service.find_user(telegram_id)


@router.get("/users/{telegram_id}/harem")
async def user_harem(
    telegram_id: int = Path(..., ge=1, le=10**12),
    actor: rbac.AdminActor = USERS_VIEW,
):
    _read_hit(actor)
    return await admin_service.harem_summary(telegram_id)


@router.post("/users/{telegram_id}/ban")
async def ban_user(
    telegram_id: int = Path(..., ge=1, le=10**12),
    body: BanBody = Body(...),
    actor: rbac.AdminActor = USERS_BAN,
):
    _write_hit(actor)
    return await admin_service.set_ban(
        actor, telegram_id, True, body.reason.strip(), body.request_id)


@router.post("/users/{telegram_id}/unban")
async def unban_user(
    telegram_id: int = Path(..., ge=1, le=10**12),
    body: UnbanBody = Body(...),
    actor: rbac.AdminActor = USERS_BAN,
):
    _write_hit(actor)
    return await admin_service.set_ban(
        actor, telegram_id, False, body.reason.strip(), body.request_id)


@router.post("/users/{telegram_id}/harem/delete")
async def delete_harem(
    telegram_id: int = Path(..., ge=1, le=10**12),
    body: HaremDeleteBody = Body(...),
    actor: rbac.AdminActor = HAREM_DELETE,
):
    _destructive_hit(actor)
    if body.confirm is not True:
        raise ApiError(400, "CONFIRMATION_REQUIRED",
                       "Explicit confirmation is required")
    return await admin_service.delete_harem(
        actor, telegram_id, body.expected_characters,
        body.reason.strip(), body.request_id)


@router.get("/premium")
async def premium_list(
    telegram_id: int | None = Query(None, ge=1, le=10**12),
    page: int = Query(1, ge=1, le=100000),
    limit: int = Query(20, ge=1, le=100),
    actor: rbac.AdminActor = PREMIUM_VIEW,
):
    _read_hit(actor)
    return await admin_service.list_premium(page, limit, telegram_id)


@router.post("/premium/grant")
async def premium_grant(
    body: PremiumGrantBody = Body(...),
    actor: rbac.AdminActor = PREMIUM_GRANT,
):
    _write_hit(actor)
    return await admin_service.grant_premium(
        actor, body.telegram_id, int(body.days),
        body.reason.strip(), body.request_id)


@router.post("/premium/revoke")
async def premium_revoke(
    body: PremiumRevokeBody = Body(...),
    actor: rbac.AdminActor = PREMIUM_REVOKE,
):
    _destructive_hit(actor)
    return await admin_service.revoke_premium(
        actor, body.telegram_id, body.reason.strip(), body.request_id)


@router.get("/reports")
async def reports_list(
    status: Literal["pending", "resolved", "dismissed", "all"] = Query("pending"),
    page: int = Query(1, ge=1, le=100000),
    limit: int = Query(20, ge=1, le=50),
    actor: rbac.AdminActor = REPORTS_VIEW,
):
    _read_hit(actor)
    return await admin_service.list_reports(status, page, limit)


@router.get("/reports/{report_id}")
async def report_detail(
    report_id: str = Path(..., min_length=1, max_length=40),
    actor: rbac.AdminActor = REPORTS_VIEW,
):
    _read_hit(actor)
    return await admin_service.get_report(report_id)


@router.post("/reports/{report_id}/delete-message")
async def report_delete_message(
    report_id: str = Path(..., min_length=1, max_length=40),
    body: ReportActionBody = Body(...),
    actor: rbac.AdminActor = REPORTS_MODERATE,
):
    _write_hit(actor)
    return await admin_service.delete_reported_message(
        actor, report_id, body.reason.strip(), body.request_id)


@router.post("/reports/{report_id}/ban-sender")
async def report_ban_sender(
    report_id: str = Path(..., min_length=1, max_length=40),
    body: ReportActionBody = Body(...),
    actor: rbac.AdminActor = REPORTS_MODERATE,
):
    _write_hit(actor)
    return await admin_service.ban_reported_sender(
        actor, report_id, body.reason.strip(), body.request_id)


@router.post("/reports/{report_id}/dismiss")
async def report_dismiss(
    report_id: str = Path(..., min_length=1, max_length=40),
    body: ReportActionBody = Body(...),
    actor: rbac.AdminActor = REPORTS_MODERATE,
):
    _write_hit(actor)
    return await admin_service.dismiss_report(
        actor, report_id, body.reason.strip(), body.request_id)


@router.get("/admins")
async def admins_list(actor: rbac.AdminActor = ADMINS_VIEW):
    _read_hit(actor)
    return await admin_service.list_admins()


@router.post("/admins/promote")
async def admins_promote(
    body: AdminPromoteBody = Body(...),
    actor: rbac.AdminActor = ADMINS_MANAGE,
):
    _destructive_hit(actor)
    return await admin_service.promote_admin(
        actor, body.telegram_id, body.role,
        body.reason.strip(), body.request_id)


@router.post("/admins/{telegram_id}/remove")
async def admins_remove(
    telegram_id: int = Path(..., ge=1, le=10**12),
    body: AdminRemoveBody = Body(...),
    actor: rbac.AdminActor = ADMINS_MANAGE,
):
    _destructive_hit(actor)
    return await admin_service.remove_admin(
        actor, telegram_id, body.reason.strip(), body.request_id)


@router.get("/logs")
async def logs_list(
    page: int = Query(1, ge=1, le=100000),
    limit: int = Query(30, ge=1, le=100),
    action: str | None = Query(None, max_length=64),
    admin_id: int | None = Query(None, ge=1, le=10**12),
    target_id: int | None = Query(None, ge=1, le=10**12),
    actor: rbac.AdminActor = LOGS_VIEW,
):
    _read_hit(actor)
    return await admin_service.list_logs(
        page, limit, action, admin_id, target_id)
