from fastapi import APIRouter, Depends, HTTPException, Query

from backend.app.auth import TgUser, get_current_user
from backend.app.routers.common import page_params
from backend.app.services import characters as chars_service

router = APIRouter(prefix="/characters", tags=["characters"])


@router.get("")
async def search(
    q: str | None = Query(None),
    rarity: int | None = Query(None, ge=1, le=6),
    page: int = Query(1),
    limit: int = Query(24),
    tg: TgUser = Depends(get_current_user),
):
    page, limit = page_params(page, limit)
    return await chars_service.search_characters(q, page, limit, rarity)


@router.get("/latest")
async def latest(limit: int = Query(12, le=30), tg: TgUser = Depends(get_current_user)):
    items = await chars_service.latest_characters(limit)
    return {"items": items}


@router.get("/spin-odds")
async def spin_odds(tg: TgUser = Depends(get_current_user)):
    return {"odds": await chars_service.spin_odds()}


@router.get("/{character_id}")
async def detail(character_id: int, tg: TgUser = Depends(get_current_user)):
    char = await chars_service.get_character(character_id)
    if not char:
        return {"character": None}
    owners = await chars_service.top_owners(character_id, limit=5)
    return {"character": char, "top_owners": owners}


@router.get("/{character_id}/image")
async def image(character_id: int,
                w: int | None = Query(None, ge=64, le=1600),
                fmt: str = Query("jpg", pattern="^(jpg|webp)$")):
    """Artwork recovered from the game's public media channel.

    ``?w=800&fmt=webp`` returns a cached display-sized WebP for the detail
    hero. Without those parameters the original JPEG is served unchanged.
    """
    from fastapi.responses import FileResponse

    from backend.app.db import characters as chars_col
    from backend.app.services import char_images

    doc = await chars_col.find_one({"id": character_id},
                                   {"message_id": 1, "name": 1})
    if not doc:
        raise HTTPException(status_code=404, detail="Unknown character")
    path = await char_images.resolve_image(
        character_id, doc.get("message_id"), doc.get("name"))
    if not path:
        raise HTTPException(status_code=404, detail="Image unavailable")

    if fmt == "webp" or w:
        variant = await char_images.web_variant(path, character_id, w or 800)
        if variant:
            return FileResponse(variant, media_type="image/webp", headers={
                "Cache-Control": "public, max-age=86400, immutable"})

    return FileResponse(path, media_type="image/jpeg", headers={
        "Cache-Control": "public, max-age=300, must-revalidate"})
