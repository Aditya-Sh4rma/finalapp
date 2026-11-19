from fastapi import APIRouter, Depends

from backend.app.auth import TgUser, get_current_user
from backend.app.services import premium_payments, users as users_service

router = APIRouter(prefix="/premium", tags=["premium"])


@router.post("/invoice")
async def create_premium_invoice(tg: TgUser = Depends(get_current_user)):
    # The payment webhook later grants Premium with an update keyed by
    # telegram_id, so the row must exist before Telegram can charge.
    await users_service.ensure_user(tg)
    link = await premium_payments.create_invoice(tg.id)
    return {"invoice_link": link}
