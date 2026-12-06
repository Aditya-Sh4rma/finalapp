"""Earn Coins / Tasks API for Mini-App users."""
from fastapi import APIRouter, Depends, Path

from backend.app.auth import TgUser, get_current_user
from backend.app.services import tasks as tasks_service
from backend.app.services.miniapp_users import ensure_user

router = APIRouter(prefix="/tasks", tags=["tasks"])

TASK_PATH = Path(..., min_length=6, max_length=40,
                 pattern=r"^task_[a-z0-9]+$")


async def _user(tg: TgUser) -> dict:
    return await ensure_user(tg)


@router.get("")
async def list_tasks(tg: TgUser = Depends(get_current_user)):
    await _user(tg)
    return await tasks_service.list_for_user(tg.id)


@router.get("/home")
async def home_tasks(tg: TgUser = Depends(get_current_user)):
    await _user(tg)
    return await tasks_service.home_summary(tg.id)


@router.get("/referral")
async def referral(tg: TgUser = Depends(get_current_user)):
    await _user(tg)
    return await tasks_service.referral_summary(tg.id)


@router.post("/{task_id}/start")
async def start(task_id: str = TASK_PATH,
                tg: TgUser = Depends(get_current_user)):
    await _user(tg)
    return await tasks_service.start_task(tg.id, task_id)


@router.post("/{task_id}/claim")
async def claim(task_id: str = TASK_PATH,
                tg: TgUser = Depends(get_current_user)):
    await _user(tg)
    return await tasks_service.claim_task(tg.id, task_id)
