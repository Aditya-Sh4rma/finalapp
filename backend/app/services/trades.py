import logging
import re
from datetime import timedelta

from backend.app.config import settings
from backend.app.db import trades, users, miniapp_users
from backend.app.services import coins
from backend.app.services.characters import get_character, serialize_character
from backend.app.services.harem import create_notification
from backend.app.services.locks import acquire_lock, release_reference
from backend.app.services.ownership import grant_copy, remove_copies
from backend.app.services.users import display_name, find_user_by_identifier
from backend.app.utils import ApiError, clean_username, iso, utcnow

logger = logging.getLogger(__name__)

PENDING = "pending"
COMPLETED = "completed"
DECLINED = "declined"
CANCELLED = "cancelled"
EXPIRED = "expired"


async def next_trade_id() -> int:
    from backend.app.db import next_sequence

    return await next_sequence("trade")


def serialize_trade(doc: dict) -> dict:
    return {
        "id": doc.get("trade_id"),
        "initiator_id": doc.get("initiator_id"),
        "initiator_name": doc.get("initiator_name"),
        "partner_id": doc.get("partner_id"),
        "partner_name": doc.get("partner_name"),
        "offered": doc.get("offered", []),
        "requested": doc.get("requested", []),
        "offered_coins": doc.get("offered_coins", 0),
        "requested_coins": doc.get("requested_coins", 0),
        "status": doc.get("status"),
        "expires_at": iso(doc["expires_at"]) if doc.get("expires_at") else None,
        "created_at": iso(doc["created_at"]) if doc.get("created_at") else None,
    }


async def attach_details(trade_docs):
    char_ids = set()
    for d in trade_docs:
        for side in ("offered", "requested"):
            for item in d.get(side) or []:
                char_ids.add(item["character_id"])
    details = {}
    if char_ids:
        from backend.app.db import characters

        async for c in characters.find({"id": {"$in": list(char_ids)}}):
            details[c["id"]] = serialize_character(c)
    out = []
    for d in trade_docs:
        t = serialize_trade(d)
        for side in ("offered", "requested"):
            for item in t[side]:
                item["character"] = details.get(item["character_id"])
        out.append(t)
    return out


async def create_trade(tg_user, partner_ref: dict, offered: list, requested: list,
                       offered_coins: int, requested_coins: int) -> dict:
    offered = [o for o in offered if int(o.get("quantity", 0)) > 0]
    requested = [o for o in requested if int(o.get("quantity", 0)) > 0]
    offered_coins = max(0, int(offered_coins or 0))
    requested_coins = max(0, int(requested_coins or 0))

    if len(offered) > settings.MAX_TRADE_SLOTS_PER_SIDE or \
            len(requested) > settings.MAX_TRADE_SLOTS_PER_SIDE:
        raise ApiError(400, "TOO_MANY_SLOTS",
                       f"Max {settings.MAX_TRADE_SLOTS_PER_SIDE} character types per side")
    if not offered and offered_coins == 0:
        raise ApiError(400, "EMPTY_TRADE", "You must offer something")
    if not requested and requested_coins == 0:
        raise ApiError(400, "EMPTY_TRADE", "You must request something")

    # Search both bot DB and Mini-App DB for the partner
    from backend.app.db import users as bot_users, miniapp_users

    partner = None
    pid = partner_ref.get("id")
    pusername = partner_ref.get("username")
    ident = str(pid or pusername or "").strip().lstrip("@")

    if not ident:
        pass
    elif ident.isdigit():
        uid = int(ident)
        partner = await users.find_one({"id": uid},
            {"id": 1, "username": 1, "first_name": 1})
        if not partner:
            partner = await miniapp_users.find_one({"telegram_id": uid},
                {"telegram_id": 1, "username": 1, "first_name": 1})
            if partner:
                partner["id"] = partner["telegram_id"]
    else:
        esc = re.escape(ident.lower())
        partner = await users.find_one(
            {"username": {"$regex": f"^{esc}$", "$options": "i"}},
            {"id": 1, "username": 1, "first_name": 1})

    if not partner and pusername:
        escaped = re.escape(pusername.lower())
        partner = await users.find_one(
            {"username": {"$regex": f"^{escaped}$", "$options": "i"}},
            {"id": 1, "username": 1, "first_name": 1})
    if not partner:
        raise ApiError(404, "PARTNER_NOT_FOUND", "That player was not found")
    if partner["id"] == tg_user.id:
        raise ApiError(400, "SELF_TRADE", "You cannot trade with yourself")

    for item in offered + requested:
        qty = int(item.get("quantity", 1))
        if qty < 1:
            raise ApiError(400, "BAD_QUANTITY", "Quantity must be at least 1")
        if not await get_character(item["character_id"]):
            raise ApiError(404, "CHARACTER_NOT_FOUND",
                           f"Character #{item['character_id']} does not exist")

    seq = await next_trade_id()
    reference = f"trade:{seq}"
    try:
        for item in offered:
            await acquire_lock(tg_user.id, item["character_id"],
                               int(item["quantity"]), "trade", reference)
        balance_after = None
        if offered_coins > 0:
            balance_after = await coins.debit(
                tg_user.id, offered_coins, "trade_escrow",
                source=reference)

        now = utcnow()
        partner_ma = await miniapp_users.find_one(
            {"telegram_id": partner["id"]}, {"display_name": 1})
        initiator_ma = await miniapp_users.find_one(
            {"telegram_id": tg_user.id}, {"display_name": 1})
        initiator_name = (
            (initiator_ma or {}).get("display_name")
            or clean_username(tg_user.first_name, tg_user.id)
            or clean_username(tg_user.username, tg_user.id)
            or "Player"
        )
        partner_name = (
            (partner_ma or {}).get("display_name")
            or display_name(partner)
        )
        doc = {
            "trade_id": seq,
            "initiator_id": tg_user.id,
            "initiator_name": initiator_name,
            "partner_id": partner["id"],
            "partner_name": partner_name,
            "offered": [{"character_id": i["character_id"], "quantity": int(i["quantity"])}
                        for i in offered],
            "requested": [{"character_id": i["character_id"], "quantity": int(i["quantity"])}
                          for i in requested],
            "offered_coins": offered_coins,
            "requested_coins": requested_coins,
            "lock_reference": reference,
            "status": PENDING,
            "created_at": now,
            "updated_at": now,
            "expires_at": now + timedelta(hours=settings.TRADE_TTL_HOURS),
        }
        await trades.insert_one(doc)
    except Exception:
        await release_reference(reference)
        raise

    await create_notification(
        partner["id"], "trade_request",
        f"{doc['initiator_name']} proposed a trade",
        "Open Trades to review the offer.",
        {"trade_id": seq},
    )
    return (await attach_details([doc]))[0]


async def respond_trade(tg_user, trade_id: int, action: str) -> dict:
    doc = await trades.find_one({"trade_id": trade_id})
    if not doc:
        raise ApiError(404, "TRADE_NOT_FOUND", "Trade not found")

    if action == "cancel":
        if doc["initiator_id"] != tg_user.id:
            raise ApiError(403, "FORBIDDEN", "Only the initiator can cancel")
    elif action in ("decline", "accept"):
        if doc["partner_id"] != tg_user.id:
            raise ApiError(403, "FORBIDDEN", f"Only the recipient can {action}")
    else:
        raise ApiError(400, "BAD_ACTION", "Unknown action")

    claimed = await trades.find_one_and_update(
        {"_id": doc["_id"], "status": PENDING},
        {"$set": {"status": f"_busy_{action}", "updated_at": utcnow()}},
    )
    if claimed is None:
        raise ApiError(409, "TRADE_NOT_ACTIVE", "This trade is no longer pending")
    if claimed.get("expires_at") and claimed["expires_at"] <= utcnow():
        await _release_and_settle(claimed, EXPIRED)
        raise ApiError(409, "TRADE_EXPIRED", "This trade has expired")

    try:
        if action == "cancel":
            await _release_and_settle(claimed, CANCELLED,
                                      notify_id=claimed["partner_id"],
                                      notify_type="trade_cancelled")
        elif action == "decline":
            await _release_and_settle(claimed, DECLINED,
                                      notify_id=claimed["initiator_id"],
                                      notify_type="trade_declined")
        else:
            await _execute_accept(claimed, tg_user)
    except Exception:
        logger.exception("Trade %s %s failed", trade_id, action)
        await trades.update_one({"_id": claimed["_id"]},
                                {"$set": {"status": PENDING}})
        raise

    fresh = await trades.find_one({"_id": claimed["_id"]})
    return (await attach_details([fresh]))[0]


async def _release_and_settle(doc: dict, final_status: str,
                              notify_id: int | None = None,
                              notify_type: str | None = None):
    await release_reference(doc["lock_reference"])
    if doc.get("offered_coins", 0) > 0:
        await coins.credit(doc["initiator_id"], doc["offered_coins"],
                           "trade_refund", source=f"trade:{doc['trade_id']}")
    await trades.update_one({"_id": doc["_id"]},
                            {"$set": {"status": final_status,
                                      "updated_at": utcnow()}})
    if notify_id and notify_type:
        titles = {
            "trade_declined": "Trade declined",
            "trade_cancelled": "Trade cancelled",
            "trade_expired": "Trade expired",
        }
        await create_notification(
            notify_id, notify_type,
            titles.get(notify_type, "Trade update"),
            f"Trade #{doc['trade_id']} was {final_status}.",
            {"trade_id": doc["trade_id"]},
        )


async def _execute_accept(claimed: dict, partner_tg):
    initiator_id = claimed["initiator_id"]
    partner_id = claimed["partner_id"]

    # Verify partner still owns/has what they are giving.
    from backend.app.services.locks import available_qty

    for item in claimed.get("requested") or []:
        avail = await available_qty(partner_id, item["character_id"])
        if avail < item["quantity"]:
            raise ApiError(409, "NO_LONGER_OWNED",
                           "Recipient no longer has an offered character available")
    if claimed.get("requested_coins", 0) > 0:
        bal = await coins.get_balance(partner_id)
        if bal < claimed["requested_coins"]:
            raise ApiError(402, "INSUFFICIENT_COINS",
                           "Recipient does not have enough coins to complete this trade")

    # Transfer characters: initiator loses 'offered', gains 'requested'.
    for item in claimed.get("offered") or []:
        ok = await remove_copies(initiator_id, item["character_id"], item["quantity"])
        if not ok:
            raise ApiError(409, "TRANSFER_FAILED", "Initiator copies missing")
        await grant_copy(partner_id, item["character_id"])
    for item in claimed.get("requested") or []:
        ok = await remove_copies(partner_id, item["character_id"], item["quantity"])
        if not ok:
            raise ApiError(409, "TRANSFER_FAILED", "Recipient copies missing")
        await grant_copy(initiator_id, item["character_id"])

    # Coin flows: escrowed offered_coins go to partner; partner pays requested_coins.
    oc = claimed.get("offered_coins", 0)
    rc = claimed.get("requested_coins", 0)
    if rc > 0:
        await coins.debit(partner_id, rc, "trade_payment_out",
                          source=f"trade:{claimed['trade_id']}")
        await coins.credit(initiator_id, rc, "sale",
                           source=f"trade:{claimed['trade_id']}")
    if oc > 0:
        await coins.credit(partner_id, oc, "purchase",
                           source=f"trade:{claimed['trade_id']}")

    await release_reference(claimed["lock_reference"])
    await trades.update_one(
        {"_id": claimed["_id"]},
        {"$set": {"status": COMPLETED, "completed_at": utcnow(),
                  "updated_at": utcnow()}},
    )
    await create_notification(
        initiator_id, "trade_accepted", "Trade accepted! 🎉",
        f"{claimed['partner_name']} accepted trade #{claimed['trade_id']}.",
        {"trade_id": claimed["trade_id"]},
    )


async def list_trades(user_id: int, box: str = "incoming", page: int = 1, limit: int = 20):
    if box == "outgoing":
        flt = {"initiator_id": user_id}
    else:
        flt = {"partner_id": user_id}
    total = await trades.count_documents(flt)
    cursor = (
        trades.find(flt)
        .sort("created_at", -1)
        .skip(max(0, page - 1) * limit)
        .limit(limit)
    )
    docs = [d async for d in cursor]
    return {"items": await attach_details(docs), "total": total}


async def expire_stale_trades() -> int:
    now = utcnow()
    processed = 0
    cursor = trades.find({"status": PENDING, "expires_at": {"$lte": now}})
    async for doc in cursor:
        claimed = await trades.find_one_and_update(
            {"_id": doc["_id"], "status": PENDING},
            {"$set": {"status": "_busy_expire"}},
        )
        if claimed is None:
            continue
        await _release_and_settle(claimed, EXPIRED,
                                  notify_id=claimed["initiator_id"],
                                  notify_type="trade_expired")
        processed += 1
    return processed
