from fastapi import APIRouter, Depends, Query

from backend.app.auth import TgUser, get_current_user
from backend.app.routers.common import page_params
from backend.app.services.harem import (
    list_notifications,
    mark_all_read,
    mark_notification_read,
)

router = APIRouter(prefix="/notifications", tags=["notifications"])


@router.get("")
async def list_notifs(
    page: int = Query(1),
    limit: int = Query(30),
    tg: TgUser = Depends(get_current_user),
):
    page, limit = page_params(page, limit, max_limit=50)
    return await list_notifications(tg.id, page, limit)


@router.post("/{notification_id}/read")
async def read_one(notification_id: str, tg: TgUser = Depends(get_current_user)):
    ok = await mark_notification_read(tg.id, notification_id)
    return {"ok": ok}


@router.post("/read-all")
async def read_all(tg: TgUser = Depends(get_current_user)):
    count = await mark_all_read(tg.id)
    return {"ok": True, "marked": count}
