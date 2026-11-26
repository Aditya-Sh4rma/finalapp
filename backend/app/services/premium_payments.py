"""Telegram Stars premium purchases.

The client never sends a price. An order is created on the server, paid via
a Telegram invoice, and Premium is granted only from Telegram's
``successful_payment`` update after the order, amount, currency, user and
charge id all match. The payment charge id is unique, so Telegram retries
can never double-credit.
"""
import asyncio
import logging
import secrets
from datetime import timedelta

import httpx
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from backend.app import status
from backend.app.config import settings
from backend.app.db import miniapp_users, premium_orders, star_payments
from backend.app.rate_limit import hit as rate_hit
from backend.app.utils import ApiError, utcnow

logger = logging.getLogger(__name__)

PREMIUM_PRICE_STARS = status.PREMIUM_PRICE_STARS
INVOICE_RATE_LIMIT = 5
INVOICE_RATE_WINDOW = 3600
_invoice_locks: dict[int, asyncio.Lock] = {}


def _lock_for(user_id: int) -> asyncio.Lock:
    return _invoice_locks.setdefault(int(user_id), asyncio.Lock())


async def _bot_api(method: str, payload: dict) -> dict:
    """Call the Mini-App bot API without ever logging the token or URL."""
    if not settings.BOT_TOKEN:
        raise ApiError(503, "PAYMENTS_UNAVAILABLE",
                       "Payments are not configured")
    url = f"https://api.telegram.org/bot{settings.BOT_TOKEN}/{method}"
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.post(url, json=payload)
    except Exception as exc:
        logger.warning("Telegram %s request failed (%s)", method,
                       type(exc).__name__)
        raise ApiError(502, "TELEGRAM_UNAVAILABLE",
                       "Payment service is unavailable. Try again.")

    try:
        data = resp.json()
    except Exception:
        data = {}
    if resp.status_code != 200 or not data.get("ok"):
        logger.warning("Telegram %s rejected status=%s description=%s",
                       method, resp.status_code,
                       str(data.get("description") or "")[:160])
        raise ApiError(502, "TELEGRAM_UNAVAILABLE",
                       "Payment service is unavailable. Try again.")
    return data.get("result") or {}


async def create_invoice(user_id: int, plan_id: str | None = None) -> str:
    uid = int(user_id)
    plan = status.premium_plan(plan_id)
    if plan is None:
        raise ApiError(400, "INVALID_PLAN", "Choose a valid Premium plan")
    rate_hit("premium_invoice", uid, INVOICE_RATE_LIMIT, INVOICE_RATE_WINDOW)

    doc = await miniapp_users.find_one(
        {"telegram_id": uid},
        {"premium_active": 1, "premium_expires_at": 1, "premium_until": 1},
    )
    # A lifetime account cannot be extended without changing what it owns;
    # a normal active subscription can be extended from its future expiry.
    if status.is_premium(doc) and status.premium_expires_at(doc) is None:
        raise ApiError(409, "LIFETIME_PREMIUM",
                       "Lifetime Premium is already active")

    async with _lock_for(uid):
        now = utcnow()
        # At most one pending order per user. Expire the previous link before
        # creating a new one; the unique partial index closes the race.
        await premium_orders.update_many(
            {"user_id": uid, "status": "pending"},
            {"$set": {"status": "expired", "expired_at": now}},
        )
        order_id = secrets.token_urlsafe(16)
        try:
            await premium_orders.insert_one({
                "_id": order_id,
                "user_id": uid,
                "plan_id": plan["id"],
                "plan_name": plan["name"],
                "duration_days": int(plan["duration_days"]),
                "amount": int(plan["price_stars"]),
                "currency": "XTR",
                "status": "pending",
                "created_at": now,
            })
        except DuplicateKeyError:
            raise ApiError(409, "ORDER_PENDING",
                           "A payment is already being prepared. Try again.")

        title = f"Waifu Premium · {plan['name']}"
        link = await _bot_api("createInvoiceLink", {
            "title": title[:32],
            "description": (
                f"{plan['name']} of Waifu Premium · "
                f"{int(plan['duration_days'])} days of badges and chat perks"
            )[:255],
            "payload": order_id,
            "provider_token": "",
            "currency": "XTR",
            "prices": [{
                "label": plan["name"],
                "amount": int(plan["price_stars"]),
            }],
        })
    invoice_link = link.get("invoice_link") if isinstance(link, dict) else None
    if not invoice_link and isinstance(link, str):
        invoice_link = link
    if not invoice_link:
        raise ApiError(502, "INVOICE_FAILED",
                       "Could not create the invoice. Try again.")
    return invoice_link


async def _validate_order(payload, user_id, amount, currency,
                          allowed_statuses=("pending",),
                          ) -> tuple[dict | None, str | None]:
    if isinstance(payload, str) and payload.startswith("topup:"):
        from backend.app.services import star_wallet
        return await star_wallet.validate_order(
            payload, user_id, amount, currency, allowed_statuses)
    if not isinstance(payload, str) or not payload or len(payload) > 128:
        return None, "Order not found"
    try:
        uid = int(user_id)
        paid_amount = int(amount)
    except (TypeError, ValueError):
        return None, "Payment details do not match"
    if paid_amount <= 0 or str(currency) != "XTR":
        return None, "Payment amount does not match"

    order = await premium_orders.find_one({"_id": payload})
    if not order or order.get("status") not in allowed_statuses:
        return None, "Order is not payable"
    if int(order.get("user_id") or 0) != uid:
        return None, "Order does not belong to this user"

    # Every number is compared against the server-created order snapshot.
    # Old orders created before plans existed remain payable for 30 days.
    try:
        order_amount = int(order.get("amount") or 0)
        duration_days = int(order.get("duration_days")
                            or settings.PREMIUM_DURATION_DAYS or 30)
    except (TypeError, ValueError):
        return None, "Order snapshot is invalid"
    if order_amount <= 0 or paid_amount != order_amount:
        return None, "Order amount does not match"
    if str(order.get("currency") or "XTR") != "XTR":
        return None, "Order currency does not match"
    if duration_days <= 0:
        return None, "Order duration is invalid"
    plan_id = order.get("plan_id")
    if plan_id is not None and status.premium_plan(plan_id) is None:
        return None, "Order plan is invalid"
    return order, None


async def precheckout_check(payload, user_id, amount, currency) -> tuple[bool, str | None]:
    """Validate everything Telegram will later repeat in successful_payment."""
    _, reason = await _validate_order(payload, user_id, amount, currency)
    return (reason is None), reason


def _premium_expiry(now, days: int | None = None):
    if days is None:
        days = settings.PREMIUM_DURATION_DAYS
    return now + timedelta(days=int(days)) if days else None


async def grant_premium(user_id: int, *, now=None, days: int | None = None,
                       source: str = "telegram_stars",
                       granted_by: int | None = None,
                       order_id: str | None = None) -> None:
    """Extend Premium from the later of now and the current expiry.

    The whole entitlement is written in one update, so readers can never see
    a half-granted document. A lifetime subscription is left lifetime.
    """
    now = now or utcnow()
    uid = int(user_id)
    doc = await miniapp_users.find_one(
        {"telegram_id": uid},
        {"premium_active": 1, "premium_expires_at": 1, "premium_until": 1,
         "premium_since": 1, "badge_selected": 1, "badge_id": 1},
    ) or {}
    current = status.premium_expires_at(doc)
    lifetime = status.is_premium(doc) and current is None
    if lifetime:
        expires = None
    else:
        base = current if current and current > now else now
        expires = _premium_expiry(base, days)

    fields = {
        "premium_active": True,
        "premium_since": doc.get("premium_since") or now,
        "premium_expires_at": expires,
        # Keep the legacy cosmetic reader in sync until it is retired.
        "premium_until": expires,
        "premium_source": source,
        "premium_source_updated_at": now,
        "premium_revoked_at": None,
        "premium_revoked_by": None,
        "premium_revoke_reason": None,
    }
    if doc.get("badge_selected") in (None, ""):
        fields["badge_selected"] = status.DEFAULT_PREMIUM_BADGE
    if granted_by is not None:
        fields["premium_granted_by"] = int(granted_by)

    flt = {"telegram_id": uid}
    update = {"$set": fields}
    if order_id:
        # The marker makes a retried webhook idempotent even after a crash
        # between the order update and the entitlement grant.
        flt["premium_applied_orders"] = {"$ne": order_id}
        update["$addToSet"] = {"premium_applied_orders": order_id}
    await miniapp_users.update_one(flt, update)


async def revoke_premium(user_id: int, *, now=None,
                         revoked_by: int | None = None,
                         reason: str | None = None) -> None:
    """Drop access immediately while leaving payment history untouched."""
    now = now or utcnow()
    fields = {
        "premium_active": False,
        "premium_expires_at": None,
        "premium_until": None,
        "premium_revoked_at": now,
        "premium_revoke_reason": (reason or "revoked")[:200],
    }
    if revoked_by is not None:
        fields["premium_revoked_by"] = int(revoked_by)
    await miniapp_users.update_one(
        {"telegram_id": int(user_id)}, {"$set": fields})


async def handle_successful_payment(payment: dict, from_user_id) -> bool:
    if not isinstance(payment, dict):
        return False
    payload = payment.get("invoice_payload")
    if isinstance(payload, str) and payload.startswith("topup:"):
        from backend.app.services import star_wallet
        return await star_wallet.handle_successful_payment(payment, from_user_id)

    amount = payment.get("total_amount")
    currency = payment.get("currency")
    charge_id = payment.get("telegram_payment_charge_id")
    if not isinstance(charge_id, str) or not charge_id:
        logger.warning("successful_payment rejected reason=missing_charge_id")
        return False
    try:
        uid = int(from_user_id)
    except (TypeError, ValueError):
        logger.warning("successful_payment rejected reason=missing_user")
        return False

    # An order may have been expired by a newer invoice between the
    # pre-checkout answer and Telegram charging; the user still paid, so the
    # matching charge must be honoured. Paid/refunded orders stay rejected.
    order, reason = await _validate_order(
        payload, uid, amount, currency, ("pending", "expired"))
    if reason is not None:
        logger.warning("successful_payment rejected user=%s reason=%s",
                       uid, reason)
        return False

    now = utcnow()
    try:
        await star_payments.insert_one({
            "telegram_payment_charge_id": charge_id,
            "order_id": payload,
            "user_id": uid,
            "amount": int(amount),
            "currency": "XTR",
            "plan_id": order.get("plan_id"),
            "duration_days": int(order.get("duration_days") or 30),
            "created_at": now,
        })
    except DuplicateKeyError:
        # A retry after a partial failure may need to finish the grant, but
        # a charge that was already applied must never extend twice.
        existing = await star_payments.find_one(
            {"telegram_payment_charge_id": charge_id})
        if (not existing or existing.get("applied_at")
                or existing.get("order_id") != payload
                or int(existing.get("user_id") or 0) != uid):
            logger.info("successful_payment duplicate user=%s", uid)
            return False
        existing_order = await premium_orders.find_one(
            {"_id": payload, "user_id": uid}) or order
        if existing_order.get("status") in ("refunded", "cancelled"):
            logger.info("successful_payment duplicate user=%s", uid)
            return False
        if existing_order.get("status") in ("pending", "expired"):
            existing_order = await premium_orders.find_one_and_update(
                {"_id": payload, "user_id": uid,
                 "status": {"$in": ["pending", "expired"]}},
                {"$set": {"status": "paid", "paid_at": now}},
                return_document=ReturnDocument.AFTER,
            )
        if not existing_order or existing_order.get("status") != "paid":
            return False
        days = int(existing_order.get("duration_days") or 30)
        await grant_premium(uid, now=now, days=days, order_id=payload)
        await star_payments.update_one(
            {"telegram_payment_charge_id": charge_id},
            {"$set": {"applied_at": now}},
        )
        logger.warning("premium grant healed user=%s", uid)
        return True

    order = await premium_orders.find_one_and_update(
        {"_id": payload, "user_id": uid,
         "status": {"$in": ["pending", "expired"]}},
        {"$set": {"status": "paid", "paid_at": now}},
        return_document=ReturnDocument.AFTER,
    )
    if not order:
        logger.warning("successful_payment order mismatch user=%s", uid)
        return False

    days = int(order.get("duration_days") or 30)
    await grant_premium(uid, now=now, days=days, order_id=payload)
    await star_payments.update_one(
        {"telegram_payment_charge_id": charge_id},
        {"$set": {"applied_at": now}},
    )
    logger.info("premium granted user=%s plan=%s days=%s",
                uid, order.get("plan_id"), days)
    return True


async def handle_refunded_payment(payment: dict, user_id=None) -> bool:
    if not isinstance(payment, dict):
        return False
    from backend.app.services import star_wallet
    topup = await star_wallet.handle_refunded_payment(payment)
    if topup is not None:
        return topup
    charge_id = payment.get("telegram_payment_charge_id")
    if not isinstance(charge_id, str) or not charge_id:
        return False
    charge = await star_payments.find_one(
        {"telegram_payment_charge_id": charge_id})
    uid = int((charge or {}).get("user_id") or user_id or 0)
    if not uid:
        logger.warning("refunded_payment unknown charge")
        return False

    now = utcnow()
    if charge and not charge.get("refunded_at"):
        await star_payments.update_one(
            {"telegram_payment_charge_id": charge_id},
            {"$set": {"refunded_at": now}},
        )
    if charge and charge.get("order_id"):
        await premium_orders.update_one(
            {"_id": charge["order_id"]},
            {"$set": {"status": "refunded", "refunded_at": now}},
        )
    await revoke_premium(uid, reason="Telegram Stars payment refunded")
    logger.warning("premium revoked user=%s reason=refunded", uid)
    return True


async def refund_payment(charge_id: str, admin_id: int) -> dict:
    if not status.is_admin(int(admin_id)):
        raise ApiError(403, "ADMIN_REQUIRED", "Admin only")
    charge_id = (charge_id or "").strip()
    if not charge_id or len(charge_id) > 128:
        raise ApiError(400, "INVALID_CHARGE_ID", "Invalid charge id")

    charge = await star_payments.find_one(
        {"telegram_payment_charge_id": charge_id})
    if not charge:
        raise ApiError(404, "CHARGE_NOT_FOUND", "Payment not found")

    uid = int(charge.get("user_id") or 0)
    if not uid:
        raise ApiError(404, "CHARGE_NOT_FOUND", "Payment not found")

    # Telegram rejects a second refund for the same charge, so short-circuit
    # here and keep the admin command safe to retry.
    if charge.get("refunded_at"):
        return {"ok": True, "already_refunded": True}

    await _bot_api("refundStarPayment", {
        "user_id": uid,
        "telegram_payment_charge_id": charge_id,
    })
    now = utcnow()
    await star_payments.update_one(
        {"telegram_payment_charge_id": charge_id},
        {"$set": {"refunded_at": now}},
    )
    if charge.get("order_id"):
        await premium_orders.update_one(
            {"_id": charge["order_id"]},
            {"$set": {"status": "refunded", "refunded_at": now}},
        )
    await revoke_premium(uid, revoked_by=int(admin_id),
                         reason="Telegram Stars payment refunded")
    logger.warning("premium refunded user=%s admin=%s", uid, int(admin_id))
    return {"ok": True}


async def _answer_precheckout(query_id: str, ok: bool,
                              error: str | None = None) -> None:
    payload = {"pre_checkout_query_id": query_id, "ok": bool(ok)}
    if not ok:
        payload["error_message"] = (error or "Payment could not be verified")[:200]
    await _bot_api("answerPreCheckoutQuery", payload)


async def _send_message(chat_id, text: str) -> None:
    if not chat_id:
        return
    try:
        await _bot_api("sendMessage", {"chat_id": chat_id, "text": text[:400]})
    except Exception:
        logger.warning("Telegram sendMessage failed")


async def handle_update(update: dict) -> None:
    """Handle the bot updates needed for Stars payments."""
    if not isinstance(update, dict):
        return

    query = update.get("pre_checkout_query")
    if isinstance(query, dict):
        ok, error = await precheckout_check(
            query.get("invoice_payload"),
            (query.get("from") or {}).get("id"),
            query.get("total_amount"),
            query.get("currency"),
        )
        await _answer_precheckout(str(query.get("id") or ""), ok, error)
        return

    message = update.get("message")
    if not isinstance(message, dict):
        return
    sender = message.get("from") or {}
    uid = sender.get("id")

    payment = message.get("successful_payment")
    if isinstance(payment, dict):
        await handle_successful_payment(payment, uid)
        return

    refunded = message.get("refunded_payment")
    if isinstance(refunded, dict):
        await handle_refunded_payment(refunded, uid)
        return

    text = message.get("text") or ""
    if isinstance(text, str) and text.startswith("/refund"):
        if not status.is_admin(int(uid or 0)):
            return
        parts = text.split()
        charge_id = parts[1] if len(parts) > 1 else ""
        chat_id = (message.get("chat") or {}).get("id")
        try:
            await refund_payment(charge_id, int(uid))
        except ApiError as exc:
            await _send_message(chat_id, exc.detail)
        else:
            await _send_message(chat_id, "Refund issued and Premium revoked.")
