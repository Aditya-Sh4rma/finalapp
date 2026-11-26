from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel

from backend.app.auth import TgUser, get_current_user
from backend.app.routers.common import page_params
from backend.app.services import trades as trades_service

router = APIRouter(prefix="/trades", tags=["trades"])


class TradeItem(BaseModel):
    character_id: int
    quantity: int = 1


class CreateTradeBody(BaseModel):
    partner_username: str | None = None
    partner_id: int | None = None
    offered: list[TradeItem] = []
    requested: list[TradeItem] = []
    offered_coins: int = 0
    requested_coins: int = 0


@router.get("")
async def list_trades(
    box: str = Query("incoming", pattern="^(incoming|outgoing)$"),
    page: int = Query(1),
    limit: int = Query(20),
    tg: TgUser = Depends(get_current_user),
):
    page, limit = page_params(page, limit)
    return await trades_service.list_trades(tg.id, box, page, limit)


@router.post("")
async def create(body: CreateTradeBody, tg: TgUser = Depends(get_current_user)):
    if not body.partner_username and not body.partner_id:
        from backend.app.utils import ApiError
        raise ApiError(400, "PARTNER_REQUIRED", "Specify who you want to trade with")
    return await trades_service.create_trade(
        tg,
        {"id": body.partner_id, "username": body.partner_username},
        [i.model_dump() for i in body.offered],
        [i.model_dump() for i in body.requested],
        body.offered_coins,
        body.requested_coins,
    )


@router.post("/{trade_id}/accept")
async def accept(trade_id: int, tg: TgUser = Depends(get_current_user)):
    return await trades_service.respond_trade(tg, trade_id, "accept")


@router.post("/{trade_id}/decline")
async def decline(trade_id: int, tg: TgUser = Depends(get_current_user)):
    return await trades_service.respond_trade(tg, trade_id, "decline")


@router.post("/{trade_id}/cancel")
async def cancel(trade_id: int, tg: TgUser = Depends(get_current_user)):
    return await trades_service.respond_trade(tg, trade_id, "cancel")
