"""Telegram Bot API webhook for Stars payments.

This router has its own authentication: Telegram sends the secret configured
with ``setWebhook`` in the ``X-Telegram-Bot-Api-Secret-Token`` header. It is
the only API route that does not use Mini-App initData auth.
"""
import hmac
import logging

from fastapi import APIRouter, Header, HTTPException, Request

from backend.app.config import settings
from backend.app.services import bot_notify, premium_payments

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/telegram", tags=["telegram"])


@router.post("/webhook")
async def telegram_webhook(
    request: Request,
    x_telegram_bot_api_secret_token: str = Header(default=""),
):
    if not settings.WEBHOOK_SECRET:
        logger.error("webhook rejected reason=not_configured")
        raise HTTPException(status_code=403, detail="Forbidden")
    if not hmac.compare_digest(
            x_telegram_bot_api_secret_token, settings.WEBHOOK_SECRET):
        logger.warning("webhook rejected reason=bad_secret")
        raise HTTPException(status_code=403, detail="Forbidden")

    try:
        update = await request.json()
    except Exception:
        logger.warning("webhook rejected reason=bad_json")
        return {"ok": True}

    if isinstance(update, dict):
        try:
            message = update.get("message")
            if message:
                await bot_notify.handle_message_update(message)
            reaction = update.get("message_reaction")
            if reaction:
                from backend.app.services import tasks as tasks_service
                await tasks_service.handle_reaction_update(reaction)
            await premium_payments.handle_update(update)
        except Exception:
            # Always acknowledge Telegram. A 5xx makes it retry the same
            # update; idempotency above makes retries safe, but failing
            # silently here is still better than an unbounded retry loop.
            logger.exception("webhook update processing failed")
    return {"ok": True}
