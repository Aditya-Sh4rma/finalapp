from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict

from backend.app.auth import TgUser, get_current_user
from backend.app.config import settings
from backend.app.services import star_wallet
from backend.app.services.miniapp_users import ensure_user

router = APIRouter(prefix="/stars", tags=["stars"])


class TopupBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    amount: int


@router.get("/wallet")
async def wallet(tg: TgUser = Depends(get_current_user)):
    await ensure_user(tg)
    return {
        "balance": await star_wallet.balance(tg.id),
        "min_topup": int(settings.STAR_TOPUP_MIN),
    }


@router.post("/topup/invoice")
async def topup_invoice(body: TopupBody,
                        tg: TgUser = Depends(get_current_user)):
    await ensure_user(tg)
    link = await star_wallet.create_invoice(tg.id, body.amount)
    return {"invoice_link": link}
