from fastapi import APIRouter, Depends, File, Query, UploadFile
from pydantic import BaseModel

from backend.app.auth import TgUser, get_current_user
from backend.app.services import announcements as service
from backend.app.services import media
from backend.app.utils import ApiError

router = APIRouter(prefix="/announcements", tags=["announcements"])


class AnnouncementBody(BaseModel):
    title: str = ""
    body: str = ""
    kind: str = "update"
    image_key: str = ""
    image_url: str = ""
    caption: str = ""


class MarkReadBody(BaseModel):
    last_id: str | None = None


class ThemeBody(BaseModel):
    theme: str = ""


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


@router.post("/image")
async def upload_image(
    file: UploadFile = File(...),
    tg: TgUser = Depends(get_current_user),
):
    data = await file.read(media.MAX_UPLOAD_BYTES + 1)
    if len(data) > media.MAX_UPLOAD_BYTES:
        raise ApiError(413, "IMAGE_TOO_LARGE",
                       "Image must be 8 MB or smaller")
    if not data:
        raise ApiError(400, "INVALID_IMAGE", "Choose an image to upload")
    return await service.upload_media(tg.id, data)


@router.delete("/image")
async def delete_image(
    key: str = Query(..., min_length=1, max_length=300),
    tg: TgUser = Depends(get_current_user),
):
    return await service.delete_media(tg.id, key)


@router.put("/theme")
async def set_theme(body: ThemeBody,
                    tg: TgUser = Depends(get_current_user)):
    return await service.set_channel_theme(tg.id, body.theme)


@router.post("/wallpaper")
async def upload_wallpaper(
    file: UploadFile = File(...),
    tg: TgUser = Depends(get_current_user),
):
    data = await file.read(media.MAX_UPLOAD_BYTES + 1)
    if len(data) > media.MAX_UPLOAD_BYTES:
        raise ApiError(413, "IMAGE_TOO_LARGE",
                       "Image must be 8 MB or smaller")
    if not data:
        raise ApiError(400, "INVALID_IMAGE", "Choose an image to upload")
    return await service.replace_wallpaper(tg.id, data)


@router.delete("/wallpaper")
async def delete_wallpaper(tg: TgUser = Depends(get_current_user)):
    return await service.remove_wallpaper(tg.id)


@router.post("")
async def publish(body: AnnouncementBody,
                  tg: TgUser = Depends(get_current_user)):
    return await service.create(
        tg, body.title, body.body, body.kind,
        image_key=body.image_key, image_url=body.image_url,
        caption=body.caption,
    )
