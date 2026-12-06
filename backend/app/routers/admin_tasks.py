"""Admin Panel task management.

Owner and Admin only; Moderators are explicitly denied by ``rbac``. Every
mutation writes an activity row through the task service.
"""
from typing import Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field

from backend.app import rbac
from backend.app.rate_limit import hit as rate_hit
from backend.app.services import tasks as tasks_service
from backend.app.utils import ApiError

router = APIRouter(prefix="/admin/tasks", tags=["admin-tasks"])

TASK_TYPES = Literal[
    "join_channel", "join_group", "invite_friend", "bio_link",
    "react_post", "react_group_post", "open_link", "daily_spin",
]


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    reason: str = Field(default="", max_length=300)


class CreateBody(_Body):
    title: str = Field(min_length=1, max_length=80)
    description: str = Field(default="", max_length=300)
    reward: int = Field(ge=1, le=100_000)
    type: TASK_TYPES
    category: Literal["daily", "one_time"] = "one_time"
    target: str = Field(default="", max_length=500)
    target_count: int = Field(default=1, ge=1, le=1000)
    verify: dict = Field(default_factory=dict)
    enabled: bool = True
    sort_order: int = Field(default=0, ge=0, le=100_000)
    ends_at: str | None = None


class UpdateBody(_Body):
    title: str | None = Field(default=None, min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=300)
    reward: int | None = Field(default=None, ge=1, le=100_000)
    type: TASK_TYPES | None = None
    category: Literal["daily", "one_time"] | None = None
    target: str | None = Field(default=None, max_length=500)
    target_count: int | None = Field(default=None, ge=1, le=1000)
    verify: dict | None = None
    enabled: bool | None = None
    sort_order: int | None = Field(default=None, ge=0, le=100_000)
    ends_at: str | None = None


class EnabledBody(_Body):
    enabled: bool


class ReorderBody(_Body):
    order: list[str] = Field(default_factory=list, max_length=500)


VIEW = Depends(rbac.require_permission("tasks:view"))
MANAGE = Depends(rbac.require_permission("tasks:manage"))


def _read_hit(actor: rbac.AdminActor) -> None:
    rate_hit("admin_tasks_read", actor.id, 120, 60)


def _write_hit(actor: rbac.AdminActor) -> None:
    rate_hit("admin_tasks_write", actor.id, 40, 60)


def _payload(body: BaseModel) -> dict:
    return body.model_dump(exclude_unset=True)


@router.get("")
async def list_tasks(actor: rbac.AdminActor = VIEW):
    _read_hit(actor)
    return await tasks_service.admin_list()


@router.post("")
async def create_task(body: CreateBody, actor: rbac.AdminActor = MANAGE):
    _write_hit(actor)
    return await tasks_service.admin_create(actor, _payload(body))


@router.patch("/{task_id}")
async def update_task(task_id: str, body: UpdateBody,
                      actor: rbac.AdminActor = MANAGE):
    _write_hit(actor)
    if not task_id.startswith("task_"):
        raise ApiError(400, "BAD_TASK_ID", "Invalid task id")
    return await tasks_service.admin_update(actor, task_id, _payload(body))


@router.post("/{task_id}/enabled")
async def set_enabled(task_id: str, body: EnabledBody,
                      actor: rbac.AdminActor = MANAGE):
    _write_hit(actor)
    return await tasks_service.admin_set_enabled(
        actor, task_id, body.enabled, body.reason)


@router.delete("/{task_id}")
async def delete_task(task_id: str, body: _Body | None = None,
                      actor: rbac.AdminActor = MANAGE):
    _write_hit(actor)
    reason = body.reason if body else ""
    return await tasks_service.admin_delete(actor, task_id, reason)


@router.post("/reorder")
async def reorder(body: ReorderBody, actor: rbac.AdminActor = MANAGE):
    _write_hit(actor)
    return await tasks_service.admin_reorder(actor, body.order)


@router.get("/activity")
async def activity(limit: int = Query(default=100, ge=1, le=200),
                   actor: rbac.AdminActor = VIEW):
    _read_hit(actor)
    return {"items": await tasks_service.admin_activity(limit)}


@router.get("/referrals")
async def referrals(limit: int = Query(default=100, ge=1, le=200),
                    status: str = Query(default="", max_length=20),
                    actor: rbac.AdminActor = VIEW):
    _read_hit(actor)
    return {"items": await tasks_service.admin_referrals(limit, status)}
