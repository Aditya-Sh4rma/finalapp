from fastapi import APIRouter, Body, Depends
from pydantic import BaseModel, ConfigDict

from backend.app import status
from backend.app.auth import TgUser, get_current_user
from backend.app.config import settings
from backend.app.services import premium_payments, users as users_service

router = APIRouter(prefix="/premium", tags=["premium"])


class PremiumInvoiceBody(BaseModel):
    """The client chooses a plan id; it never sends a price or duration."""

    model_config = ConfigDict(extra="forbid", strict=True)

    plan_id: str | None = None


def _limits() -> dict:
    return {
        "free": {
            "chat": max(1, int(settings.CHAT_TEXT_LIMIT_FREE)),
            "bio": max(1, int(settings.PROFILES_BIO_LIMIT_FREE)),
            "pins": max(0, int(settings.PINNED_CHARACTERS_FREE)),
        },
        "premium": {
            "chat": max(1, int(settings.CHAT_TEXT_LIMIT_PREMIUM)),
            "bio": max(1, int(settings.PROFILES_BIO_LIMIT_PREMIUM)),
            "pins": max(0, int(settings.PINNED_CHARACTERS_PREMIUM)),
        },
    }


@router.get("/plans")
async def premium_plans(tg: TgUser = Depends(get_current_user)):
    return {
        "currency": "XTR",
        "plans": [dict(plan) for plan in status.PREMIUM_PLANS],
        "default_plan_id": status.DEFAULT_PREMIUM_PLAN_ID,
        "limits": _limits(),
    }


@router.post("/invoice")
async def create_premium_invoice(
    body: PremiumInvoiceBody | None = Body(default=None),
    tg: TgUser = Depends(get_current_user),
):
    # The payment webhook later grants Premium with an update keyed by
    # telegram_id, so the row must exist before Telegram can charge.
    await users_service.ensure_user(tg)
    link = await premium_payments.create_invoice(
        tg.id, plan_id=(body.plan_id if body else None))
    return {"invoice_link": link}
