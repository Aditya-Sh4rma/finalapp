from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel

from backend.app.auth import TgUser, get_current_user
from backend.app.routers.common import page_params
from backend.app.services import auctions as svc

router = APIRouter(prefix="/auctions", tags=["auctions"])


class CreateAuctionBody(BaseModel):
    character_id: int
    starting_bid: int
    buy_now_price: int | None = None
    duration_hours: int


class BidBody(BaseModel):
    amount: int


@router.get("")
async def list_auctions(
    status: str = Query("active", pattern="^(active|sold|completed|ended_unsold|cancelled)$"),
    mine: bool = Query(False),
    my_bids: bool = Query(False),
    sort: str = Query("ending", pattern="^(ending|newest|price_low|price_high)$"),
    rarity: int | None = Query(None, ge=1, le=6),
    q: str | None = Query(None, max_length=80),
    page: int = Query(1),
    limit: int = Query(20),
    tg: TgUser = Depends(get_current_user),
):
    page, limit = page_params(page, limit, max_limit=60)
    if mine:
        return await svc.list_auctions(
            page, limit, status="all", mine_for=tg.id, sort=sort,
            rarity=rarity, q=q, viewer_id=tg.id,
        )
    if my_bids:
        return await svc.list_auctions(
            page, limit, bidding_for=tg.id, sort=sort,
            rarity=rarity, q=q, viewer_id=tg.id,
        )
    return await svc.list_auctions(
        page, limit, status=status, sort=sort, rarity=rarity,
        q=q, viewer_id=tg.id,
    )


@router.post("")
async def create(body: CreateAuctionBody, tg: TgUser = Depends(get_current_user)):
    return await svc.create_auction(
        tg, body.character_id, body.starting_bid,
        body.buy_now_price, body.duration_hours,
    )


@router.get("/{auction_id}")
async def detail(auction_id: str, tg: TgUser = Depends(get_current_user)):
    auction = await svc.get_auction(auction_id)
    if not auction:
        from backend.app.utils import ApiError
        raise ApiError(404, "AUCTION_NOT_FOUND", "Auction not found")
    auction["bids"] = await svc.bid_history(auction_id)
    base = auction.get("current_bid")
    auction["min_next_bid"] = svc.min_bid_for(
        base if base is not None else auction["starting_bid"] - 1,
        auction["starting_bid"])
    return auction


@router.post("/{auction_id}/bid")
async def bid(auction_id: str, body: BidBody, tg: TgUser = Depends(get_current_user)):
    return await svc.place_bid(tg, auction_id, body.amount)


@router.post("/{auction_id}/buy-now")
async def buy_now(auction_id: str, tg: TgUser = Depends(get_current_user)):
    return await svc.buy_now(tg, auction_id)


@router.delete("/{auction_id}")
async def cancel(auction_id: str, tg: TgUser = Depends(get_current_user)):
    return await svc.cancel_auction(tg, auction_id)
