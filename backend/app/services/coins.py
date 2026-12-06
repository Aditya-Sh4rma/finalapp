from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from backend.app.config import settings
from backend.app.constants import RARITY_MAP
from backend.app.db import coin_transactions, miniapp_users as users
from backend.app.utils import ApiError, utcnow

TX_TYPES = {
    "welcome", "sell", "spin", "purchase", "sale", "refund",
    "bid_escrow", "bid_refund", "trade_escrow", "trade_refund",
    "trade_payment_in", "trade_payment_out",
    "brickstacker", "brickstacker_refund",
    "mines", "mines_win",
    "streak", "star_convert",
    "pacman_entry", "pacman_reward",
    "task", "referral", "referral_welcome",
}


class InsufficientCoins(ApiError):
    def __init__(self, needed: int = 0, have: int = 0):
        super().__init__(
            402,
            "INSUFFICIENT_COINS",
            f"Not enough coins (need {needed}, have {have})",
        )


async def get_balance(user_id: int) -> int:
    doc = await users.find_one({"telegram_id": user_id}, {"coins": 1})
    return int(doc.get("coins", 0)) if doc else 0


def sell_value(rarity: int, has_event: bool = False) -> int:
    idx = rarity if 1 <= rarity <= len(settings.SELL_VALUES) else 1
    base = settings.SELL_VALUES[idx - 1]
    value = float(base)
    if has_event:
        value *= settings.EVENT_SELL_MULTIPLIER
    return max(1, int(round(value)))


async def _log_tx(
    user_id: int,
    amount: int,
    tx_type: str,
    balance_after: int,
    source: str = "",
    related_character_id: int | None = None,
    related_auction_id: str | None = None,
    related_trade_id: int | None = None,
):
    await coin_transactions.insert_one({
        "user_id": user_id,
        "amount": amount,
        "transaction_type": tx_type,
        "source": source,
        "related_character_id": related_character_id,
        "related_auction_id": str(related_auction_id) if related_auction_id else None,
        "related_trade_id": related_trade_id,
        "balance_after": balance_after,
        "created_at": utcnow(),
    })


async def debit(
    user_id: int,
    amount: int,
    tx_type: str,
    source: str = "",
    **kwargs,
) -> int:
    if amount <= 0:
        raise ApiError(400, "BAD_AMOUNT", "Amount must be positive")
    doc = await users.find_one_and_update(
        {"telegram_id": user_id, "coins": {"$gte": amount}},
        {"$inc": {"coins": -amount}},
        return_document=ReturnDocument.AFTER,
    )
    if doc is None:
        current = await get_balance(user_id)
        raise InsufficientCoins(needed=amount, have=current)
    await _log_tx(
        user_id, -amount, tx_type, doc["coins"], source,
        kwargs.get("related_character_id"),
        kwargs.get("related_auction_id"),
        kwargs.get("related_trade_id"),
    )
    return doc["coins"]


async def credit(
    user_id: int,
    amount: int,
    tx_type: str,
    source: str = "",
    **kwargs,
) -> int:
    if amount <= 0:
        raise ApiError(400, "BAD_AMOUNT", "Amount must be positive")
    doc = await users.find_one_and_update(
        {"telegram_id": user_id},
        {"$inc": {"coins": amount}},
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    await _log_tx(
        user_id, amount, tx_type, doc["coins"], source,
        kwargs.get("related_character_id"),
        kwargs.get("related_auction_id"),
        kwargs.get("related_trade_id"),
    )
    return doc["coins"]


async def credit_once(
    user_id: int,
    amount: int,
    tx_type: str,
    source: str = "",
    *,
    grant_key: str,
    **kwargs,
) -> int:
    """Credit coins at most once for ``grant_key``.

    The ledger row is the idempotency gate: it is inserted before the balance
    changes. A duplicate key means this reward was already granted, so the
    current balance is returned without touching it. The ledger row is filled
    in after the balance update; a crash in that tiny window can lose a
    reward, but it can never pay the same reward twice.
    """
    if amount <= 0:
        raise ApiError(400, "BAD_AMOUNT", "Amount must be positive")
    if not grant_key:
        raise ApiError(400, "BAD_GRANT_KEY", "grant_key is required")

    now = utcnow()
    try:
        await coin_transactions.insert_one({
            "user_id": int(user_id),
            "amount": int(amount),
            "transaction_type": tx_type,
            "source": source,
            "related_character_id": kwargs.get("related_character_id"),
            "related_auction_id": (
                str(kwargs["related_auction_id"])
                if kwargs.get("related_auction_id") else None
            ),
            "related_trade_id": kwargs.get("related_trade_id"),
            "balance_after": None,
            "grant_key": grant_key,
            "pending": True,
            "created_at": now,
        })
    except DuplicateKeyError:
        return await get_balance(user_id)

    doc = await users.find_one_and_update(
        {"telegram_id": int(user_id)},
        {"$inc": {"coins": int(amount)}},
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    balance = int((doc or {}).get("coins") or 0)
    await coin_transactions.update_one(
        {"grant_key": grant_key},
        {"$set": {"balance_after": balance, "pending": False}},
    )
    return balance


def rarity_display(rarity: int) -> dict:
    entry = RARITY_MAP.get(rarity, {})
    return {"value": rarity, "name": entry.get("name", "Unknown"), "emoji": entry.get("emoji", "")}


async def list_transactions(user_id: int, page: int, limit: int, tx_type: str | None):
    flt = {"user_id": user_id}
    if tx_type:
        flt["transaction_type"] = tx_type
    total = await coin_transactions.count_documents(flt)
    cursor = (
        coin_transactions.find(flt)
        .sort("created_at", -1)
        .skip(max(0, page - 1) * limit)
        .limit(limit)
    )
    items = []
    async for t in cursor:
        items.append({
            "id": str(t["_id"]),
            "amount": t["amount"],
            "transaction_type": t.get("transaction_type"),
            "source": t.get("source"),
            "related_character_id": t.get("related_character_id"),
            "related_auction_id": t.get("related_auction_id"),
            "balance_after": t.get("balance_after"),
            "created_at": t.get("created_at").isoformat() if t.get("created_at") else None,
        })
    return {"items": items, "total": total}
