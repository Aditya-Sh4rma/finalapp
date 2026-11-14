from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel

from backend.app.auth import TgUser, get_current_user
from backend.app.services import announcements as service

router = APIRouter(prefix="/announcements", tags=["announcements"])


class AnnouncementBody(BaseModel):
    title: str = ""
    body: str = ""
    kind: str = "update"


class MarkReadBody(BaseModel):
    last_id: str | None = None


@router.get("")
async def list_announcements(
    before: str | None = Query(None),
    limit: int = Query(30, ge=1, le=50),
    tg: TgUser = Depends(get_current_user),
):
    return await service.list_feed(tg.id, before, limit)


@router.get("/unread")
async def unread(tg: TgUser = Depends(get_current_user)):
    return {"unread": await service.unread_count(tg.id)}


@router.post("/read")
async def mark_read(body: MarkReadBody | None = None,
                    tg: TgUser = Depends(get_current_user)):
    unread = await service.mark_read(
        tg.id, body.last_id if body else None)
    return {"ok": True, "unread": unread}


@router.post("")
async def publish(body: AnnouncementBody,
                  tg: TgUser = Depends(get_current_user)):
    return await service.create(tg, body.title, body.body, body.kind)
