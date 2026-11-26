"""Telegram Stars top-ups and the in-app Star wallet.

Only a Telegram ``successful_payment`` credits Stars. The client receives an
invoice link, never a price or a balance change. Charge ids and order markers
make webhook retries idempotent.
"""
import asyncio
import logging
import secrets

from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from backend.app.config import settings
from backend.app.db import (
    miniapp_users,
    star_ledger,
    star_topup_orders,
    star_topup_payments,
)
from backend.app.rate_limit import hit as rate_hit
from backend.app.utils import ApiError, utcnow

logger = logging.getLogger(__name__)

TOPUP_PREFIX = "topup:"
INVOICE_RATE_LIMIT = 8
INVOICE_RATE_WINDOW = 3600
_locks: dict[int, asyncio.Lock] = {}


def _lock(uid: int) -> asyncio.Lock:
    return _locks.setdefault(int(uid), asyncio.Lock())


async def _bot_api(method: str, payload: dict) -> dict:
    # Lazy import avoids a cycle: premium_payments dispatches top-up payloads
    # back into this module.
    from backend.app.services.premium_payments import _bot_api as call

    return await call(method, payload)


def _clean_amount(amount) -> int:
    if isinstance(amount, bool):
        raise ApiError(400, "INVALID_STAR_AMOUNT", "Enter a Star amount")
    try:
        value = int(amount)
    except (TypeError, ValueError):
        raise ApiError(400, "INVALID_STAR_AMOUNT", "Enter a Star amount")
    if value < int(settings.STAR_TOPUP_MIN):
        raise ApiError(
            400, "STAR_AMOUNT_TOO_LOW",
            f"Minimum top-up is {int(settings.STAR_TOPUP_MIN)} Stars",
        )
    if value > int(settings.STAR_TOPUP_MAX):
        raise ApiError(400, "STAR_AMOUNT_TOO_HIGH", "That amount is too large")
    return value


async def balance(uid: int) -> int:
    doc = await miniapp_users.find_one(
        {"telegram_id": int(uid)}, {"star_balance": 1}) or {}
    return max(0, int(doc.get("star_balance") or 0))


async def _record_ledger(uid: int, amount: int, kind: str, reference: str,
                         balance_after: int) -> None:
    try:
        await star_ledger.update_one(
            {"user_id": int(uid), "reference": reference},
            {"$setOnInsert": {
                "user_id": int(uid),
                "amount": int(amount),
                "kind": kind,
                "reference": reference,
                "balance_after": int(balance_after),
                "created_at": utcnow(),
            }},
            upsert=True,
        )
    except DuplicateKeyError:
        pass


async def record_ledger(uid: int, amount: int, kind: str, reference: str,
                        balance_after: int) -> None:
    await _record_ledger(uid, amount, kind, reference, balance_after)


async def credit(uid: int, amount: int, kind: str, reference: str) -> int:
    """Idempotent wallet credit keyed by a caller-owned reference."""
    amount = int(amount)
    if amount <= 0:
        return await balance(uid)
    try:
        res = await miniapp_users.find_one_and_update(
            {
                "telegram_id": int(uid),
                "star_applied_refs": {"$ne": reference},
            },
            {
                "$inc": {"star_balance": amount},
                "$addToSet": {"star_applied_refs": reference},
                "$setOnInsert": {
                    "telegram_id": int(uid),
                    "coins": 0,
                    "created_at": utcnow(),
                },
            },
            upsert=True,
            return_document=ReturnDocument.AFTER,
        )
    except DuplicateKeyError:
        # The filter missed because this reference was already applied, so
        # the upsert tried to insert the existing telegram_id. It is a retry,
        # not a second credit.
        return await balance(uid)
    now_balance = int((res or {}).get("star_balance") or 0)
    await _record_ledger(uid, amount, kind, reference, now_balance)
    return now_balance


async def debit(uid: int, amount: int, kind: str, reference: str) -> int:
    """Atomically spend Stars. Never lets the wallet go negative."""
    amount = int(amount)
    if amount <= 0:
        raise ApiError(400, "INVALID_STAR_AMOUNT", "Invalid Star amount")
    doc = await miniapp_users.find_one_and_update(
        {
            "telegram_id": int(uid),
            "star_balance": {"$gte": amount},
            "star_spent_refs": {"$ne": reference},
        },
        {
            "$inc": {"star_balance": -amount},
            "$addToSet": {"star_spent_refs": reference},
        },
        return_document=ReturnDocument.AFTER,
    )
    if not doc:
        current = await balance(uid)
        raise ApiError(
            402, "INSUFFICIENT_STARS",
            f"Not enough Stars. You need {amount} and have {current}.",
        )
    now_balance = int(doc.get("star_balance") or 0)
    await _record_ledger(uid, -amount, kind, reference, now_balance)
    return now_balance


async def create_invoice(uid: int, amount) -> str:
    uid = int(uid)
    amount = _clean_amount(amount)
    rate_hit("star_topup_invoice", uid, INVOICE_RATE_LIMIT,
             INVOICE_RATE_WINDOW)

    async with _lock(uid):
        now = utcnow()
        await star_topup_orders.update_many(
            {"user_id": uid, "status": "pending"},
            {"$set": {"status": "expired", "expired_at": now}},
        )
        order_id = secrets.token_urlsafe(18)
        payload = f"{TOPUP_PREFIX}{order_id}"
        await star_topup_orders.insert_one({
            "_id": payload,
            "order_id": order_id,
            "user_id": uid,
            "amount": amount,
            "currency": "XTR",
            "status": "pending",
            "created_at": now,
        })
        result = await _bot_api("createInvoiceLink", {
            "title": f"Waifu Stars · {amount}",
            "description": (
                f"Add {amount} Stars to your Waifu Realm wallet for spins "
                "and in-app rewards."
            )[:255],
            "payload": payload,
            "provider_token": "",
            "currency": "XTR",
            "prices": [{"label": f"{amount} Stars", "amount": amount}],
        })

    link = result.get("invoice_link") if isinstance(result, dict) else None
    if not link and isinstance(result, str):
        link = result
    if not link:
        raise ApiError(502, "INVOICE_FAILED",
                       "Could not create the invoice. Try again.")
    return link


async def validate_order(payload, user_id, amount, currency,
                         allowed_statuses=("pending",)) -> tuple[dict | None, str | None]:
    if not isinstance(payload, str) or not payload.startswith(TOPUP_PREFIX):
        return None, "Order not found"
    try:
        uid = int(user_id)
        paid = int(amount)
    except (TypeError, ValueError):
        return None, "Payment details do not match"
    if paid <= 0 or str(currency) != "XTR":
        return None, "Payment amount does not match"

    order = await star_topup_orders.find_one({"_id": payload})
    if not order or order.get("status") not in allowed_statuses:
        return None, "Order is not payable"
    if int(order.get("user_id") or 0) != uid:
        return None, "Order does not belong to this user"
    if int(order.get("amount") or 0) != paid:
        return None, "Order amount does not match"
    if str(order.get("currency") or "XTR") != "XTR":
        return None, "Order currency does not match"
    return order, None


async def handle_successful_payment(payment: dict, from_user_id) -> bool:
    payload = payment.get("invoice_payload")
    if not isinstance(payload, str) or not payload.startswith(TOPUP_PREFIX):
        return False
    charge_id = payment.get("telegram_payment_charge_id")
    if not isinstance(charge_id, str) or not charge_id:
        return False
    try:
        uid = int(from_user_id)
    except (TypeError, ValueError):
        return False

    order, reason = await validate_order(
        payload, uid, payment.get("total_amount"), payment.get("currency"),
        ("pending", "expired"))
    if reason is not None:
        logger.warning("topup rejected user=%s reason=%s", uid, reason)
        return False

    now = utcnow()
    try:
        await star_topup_payments.insert_one({
            "telegram_payment_charge_id": charge_id,
            "order_id": payload,
            "user_id": uid,
            "amount": int(order["amount"]),
            "currency": "XTR",
            "created_at": now,
            "applied_at": None,
        })
    except DuplicateKeyError:
        existing = await star_topup_payments.find_one(
            {"telegram_payment_charge_id": charge_id})
        if (not existing or existing.get("applied_at")
                or existing.get("order_id") != payload
                or int(existing.get("user_id") or 0) != uid):
            return False
        # A previous attempt crashed after the charge record but before the
        # balance marker; finish it exactly once.
        await _apply_topup(uid, int(order["amount"]), payload, charge_id, now)
        return True

    await _apply_topup(uid, int(order["amount"]), payload, charge_id, now)
    return True


async def _apply_topup(uid: int, amount: int, order_id: str,
                       charge_id: str, now) -> None:
    await star_topup_orders.update_one(
        {"_id": order_id, "status": {"$in": ["pending", "expired"]}},
        {"$set": {"status": "paid", "paid_at": now}},
    )
    await credit(uid, amount, "topup", f"topup_credit:{order_id}")
    await star_topup_payments.update_one(
        {"telegram_payment_charge_id": charge_id},
        {"$set": {"applied_at": now}},
    )
    logger.info("star topup credited user=%s amount=%s", uid, amount)


async def handle_refunded_payment(payment: dict) -> bool | None:
    """Return None when this charge is not a top-up."""
    charge_id = payment.get("telegram_payment_charge_id")
    if not isinstance(charge_id, str) or not charge_id:
        return None
    try:
        charge = await star_topup_payments.find_one(
            {"telegram_payment_charge_id": charge_id})
    except RuntimeError:
        # Unit tests may exercise the premium refund path without a DB.
        return None
    if not charge:
        return None
    if charge.get("refunded_at"):
        return True

    uid = int(charge.get("user_id") or 0)
    amount = max(0, int(charge.get("amount") or 0))
    now = utcnow()
    await star_topup_payments.update_one(
        {"telegram_payment_charge_id": charge_id},
        {"$set": {"refunded_at": now}},
    )
    # Do not let a refund create a negative wallet. Any already-spent Stars
    # remain spent, and the ledger records the actual refunded amount.
    current = await balance(uid)
    take = min(current, amount)
    if take:
        await miniapp_users.update_one(
            {"telegram_id": uid},
            {"$inc": {"star_balance": -take}},
        )
        await _record_ledger(uid, -take, "topup_refund",
                             f"topup_refund:{charge_id}", current - take)
    await star_topup_orders.update_one(
        {"_id": charge.get("order_id")},
        {"$set": {"status": "refunded", "refunded_at": now}},
    )
    logger.warning("star topup refunded user=%s amount=%s", uid, take)
    return True
