from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel

from backend.app.auth import TgUser, get_current_user
from backend.app.config import settings
from backend.app.db import users
from backend.app.routers.common import page_params
from backend.app.services import coins
from backend.app.services.characters import get_character
from backend.app.services.harem import (
    build_harem_cards,
    character_detail_for_user,
)
from backend.app.services.locks import available_qty
from backend.app.services.ownership import remove_copies
from backend.app.utils import ApiError

router = APIRouter(prefix="/harem", tags=["harem"])


@router.get("")
async def list_harem(
    q: str | None = Query(None),
    rarity: int | None = Query(None, ge=1, le=6),
    sort: str = Query("recent"),
    favorite: bool = Query(False),
    page: int = Query(1),
    limit: int = Query(24),
    tg: TgUser = Depends(get_current_user),
):
    page, limit = page_params(page, limit, max_limit=60)
    result = await build_harem_cards(tg.id, q=q, rarity=rarity, sort=sort,
                                     page=page, limit=limit)
    if favorite:
        favs_doc = await users.find_one({"id": tg.id}, {"favorites": 1})
        favs = set((favs_doc or {}).get("favorites") or [])
        result["items"] = [c for c in result["items"] if c["id"] in favs]
        result["total"] = len(result["items"])
    return result


@router.get("/{character_id}")
async def detail(character_id: int, tg: TgUser = Depends(get_current_user)):
    item = await character_detail_for_user(tg.id, character_id)
    if not item:
        raise ApiError(404, "NOT_OWNED_OR_MISSING", "Character not found in your harem")
    return item


class SellBody(BaseModel):
    quantity: int = 1


@router.post("/{character_id}/sell")
async def sell(character_id: int, body: SellBody,
               tg: TgUser = Depends(get_current_user)):
    qty = int(body.quantity)
    if qty < 1:
        raise ApiError(400, "BAD_QUANTITY", "Quantity must be at least 1")

    char = await get_character(character_id)
    if not char:
        raise ApiError(404, "CHARACTER_NOT_FOUND", "Character does not exist")

    avail = await available_qty(tg.id, character_id)
    if avail < qty:
        raise ApiError(409, "NOT_ENOUGH_COPIES",
                       f"You only have {avail} unlocked copy(ies) of this character")

    unit_value = char["value"]
    total = unit_value * qty
    ok = await remove_copies(tg.id, character_id, qty)
    if not ok:
        raise ApiError(409, "TRANSFER_FAILED", "Could not remove copies; try again")
    balance_after = await coins.credit(
        tg.id, total, "sell",
        source="sell_to_system",
        related_character_id=character_id,
    )
    return {
        "ok": True,
        "sold_quantity": qty,
        "unit_value": unit_value,
        "total_coins": total,
        "balance_after": balance_after,
    }
