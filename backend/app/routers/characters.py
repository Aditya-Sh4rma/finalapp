from fastapi import APIRouter, Depends, Query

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
