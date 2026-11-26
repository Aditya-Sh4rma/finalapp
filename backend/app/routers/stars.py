from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict

from backend.app.auth import TgUser, get_current_user
from backend.app.config import settings
from backend.app.services import star_wallet
from backend.app.services.miniapp_users import ensure_user
from backend.app.routers.common import page_params
from backend.app.utils import ApiError

router = APIRouter(prefix="/stars", tags=["stars"])


class TopupBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    amount: int


class ConvertBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    stars: int
    request_id: str


@router.get("/wallet")
async def wallet(tg: TgUser = Depends(get_current_user)):
    await ensure_user(tg)
    return await star_wallet.summary(tg.id)


@router.post("/convert")
async def convert(body: ConvertBody,
                  tg: TgUser = Depends(get_current_user)):
    await ensure_user(tg)
    return await star_wallet.convert_to_coins(
        tg.id, body.stars, body.request_id)


@router.get("/history")
async def history(
    page: int = Query(1), limit: int = Query(20),
    kind: str | None = Query(None),
    tg: TgUser = Depends(get_current_user),
):
    await ensure_user(tg)
    if kind not in (None, "", "all", "star", "coin"):
        raise ApiError(400, "INVALID_KIND", "Unknown history filter")
    page, limit = page_params(page, limit)
    return await star_wallet.combined_history(tg.id, page, limit, kind)


@router.post("/topup/invoice")
async def topup_invoice(body: TopupBody,
                        tg: TgUser = Depends(get_current_user)):
    await ensure_user(tg)
    link = await star_wallet.create_invoice(tg.id, body.amount)
    return {"invoice_link": link}
