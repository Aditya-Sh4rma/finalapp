import logging
import math
import re
from datetime import timedelta

from bson import ObjectId
from pymongo import ReturnDocument

from backend.app.config import settings
from backend.app.db import auctions, auction_bids, users
from backend.app.services import coins
from backend.app.services.characters import get_character
from backend.app.services.harem import create_notification
from backend.app.services.locks import acquire_lock, release_reference
from backend.app.services.ownership import grant_copy, remove_copies
from backend.app.utils import ApiError, clean_username, iso, utcnow

logger = logging.getLogger(__name__)

ACTIVE = "active"
SOLD = "sold"
COMPLETED = "completed"
ENDED_UNSOLD = "ended_unsold"
CANCELLED = "cancelled"


def min_bid_for(current_bid: int | None, starting_bid: int) -> int:
    base = current_bid if current_bid is not None else starting_bid
    inc = math.ceil(base * settings.BID_INCREMENT_PERCENT / 100)
    return int(base + max(inc, 1))


class AuctionError(ApiError):
    pass


def serialize_auction(doc: dict, seller_doc: dict | None = None,
                      seller_card: dict | None = None) -> dict:
    card = seller_card or {}
    seller_id = doc.get("seller_id")
    seller_doc = seller_doc or {}
    seller_name = (
        card.get("name")
        or clean_username(seller_doc.get("first_name"), seller_id)
        or (f"Player {seller_id}" if seller_id else "Seller")
    )
    return {
        "id": str(doc["_id"]),
        "seller_id": seller_id,
        "seller_name": seller_name,
        "seller_badge": card.get("badge"),
        "seller_photo_url": card.get("photo_url"),
        "seller_avatar_source": card.get("avatar_source"),
        "character_id": doc.get("character_id"),
        "starting_bid": doc.get("starting_bid"),
        "current_bid": doc.get("current_bid"),
        "current_bidder_id": doc.get("current_bidder_id"),
        "bid_count": doc.get("bid_count", 0),
        "buy_now_price": doc.get("buy_now_price"),
        "status": doc.get("status"),
        "ends_at": iso(doc["ends_at"]) if doc.get("ends_at") else None,
        "created_at": iso(doc["created_at"]) if doc.get("created_at") else None,
        "winner_id": doc.get("winner_id"),
        "sale_price": doc.get("sale_price"),
        # Server-owned minimum keeps the client's input in sync with the
        # same rule the bid endpoint enforces.
        "min_next_bid": (
            min_bid_for(doc.get("current_bid"), doc.get("starting_bid"))
            if doc.get("status") == ACTIVE else None
        ),
    }


async def _with_character(auction_docs, viewer_id=None):
    from backend.app.db import characters
    from backend.app.services.characters import serialize_character

    char_ids = list({d["character_id"] for d in auction_docs})
    seller_ids = list({d["seller_id"] for d in auction_docs})
    chars = {c["id"]: c async for c in characters.find({"id": {"$in": char_ids}})}
    sellers = {
        u["id"]: u
        async for u in users.find(
            {"id": {"$in": seller_ids}}, {"id": 1, "first_name": 1, "username": 1}
        )
    }
    from backend.app.services.profile_view import profile_card_map

    seller_cards = await profile_card_map(seller_ids, fallback_docs=sellers)
    out = []
    for d in auction_docs:
        item = serialize_auction(
            d,
            sellers.get(d["seller_id"]),
            seller_cards.get(d["seller_id"]),
        )
        item["character"] = serialize_character(chars.get(d["character_id"]))
        out.append(item)
    return out


async def validate_duration(duration_hours: int) -> int:
    allowed = settings.AUCTION_DURATIONS_HOURS
    if duration_hours not in allowed:
        raise ApiError(
            400,
            "BAD_DURATION",
            f"Duration must be one of: {', '.join(map(str, allowed))} hours",
        )
    if duration_hours > settings.AUCTION_MAX_DURATION_HOURS:
        raise ApiError(400, "BAD_DURATION", "Duration too long")
    return duration_hours


async def create_auction(tg_user, character_id: int, starting_bid: int,
                         buy_now_price: int | None, duration_hours: int) -> dict:
    if starting_bid < 1:
        raise ApiError(400, "BAD_BID", "Starting bid must be at least 1")
    if buy_now_price is not None and buy_now_price <= starting_bid:
        raise ApiError(400, "BAD_BUY_NOW", "Buy Now price must exceed the starting bid")
    await validate_duration(duration_hours)

    char = await get_character(character_id)
    if not char:
        raise ApiError(404, "CHARACTER_NOT_FOUND", "Character does not exist")

    auction_id = ObjectId()
    reference = f"auction:{auction_id}"
    lock_id = await acquire_lock(tg_user.id, character_id, 1, "auction", reference)
    try:
        now = utcnow()
        doc = {
            "_id": auction_id,
            "seller_id": tg_user.id,
            "seller_name": (clean_username(tg_user.first_name, tg_user.id)
                            or f"Player {tg_user.id}"),
            "character_id": character_id,
            "quantity": 1,
            "starting_bid": starting_bid,
            "current_bid": None,
            "current_bidder_id": None,
            "bid_count": 0,
            "buy_now_price": buy_now_price,
            "status": ACTIVE,
            "lock_reference": reference,
            "starts_at": now,
            "ends_at": now + timedelta(hours=duration_hours),
            "created_at": now,
            "updated_at": now,
        }
        await auctions.insert_one(doc)
    except Exception:
        await release_reference(reference)
        raise
    logger.info("Auction %s created by %s for char %s", auction_id, tg_user.id, character_id)
    detail = await get_auction(auction_id)
    return detail


async def get_auction(auction_id: ObjectId) -> dict | None:
    try:
        oid = ObjectId(str(auction_id))
    except Exception:
        return None
    doc = await auctions.find_one({"_id": oid})
    if not doc:
        return None
    items = await _with_character([doc])
    return items[0]


async def _character_ids_for_filters(q: str | None, rarity: int | None):
    """Resolve name/anime/id searches and rarity to character ids BEFORE
    auction pagination, so totals and pages stay accurate for big searches."""
    if not q and not rarity:
        return None
    from backend.app.db import characters

    flt = {}
    if rarity:
        flt["rarity"] = rarity
    if q:
        term = q.strip()
        if re.fullmatch(r"#?\d+", term):
            flt["id"] = int(term.lstrip("#"))
        elif term:
            rx = {"$regex": re.escape(term), "$options": "i"}
            flt["$or"] = [{"name": rx}, {"anime": rx}]
    if not flt:
        return None
    ids = [
        c["id"] async for c in characters.find(flt, {"id": 1}).limit(20000)
    ]
    return ids


async def _auction_stats(viewer_id: int | None):
    now = utcnow()
    soon = now + timedelta(hours=6)
    live = await auctions.count_documents(
        {"status": ACTIVE, "ends_at": {"$gt": now}})
    ending = await auctions.count_documents(
        {"status": ACTIVE, "ends_at": {"$gt": now, "$lte": soon}})
    mine_live = 0
    my_bids = 0
    if viewer_id is not None:
        mine_live = await auctions.count_documents(
            {"seller_id": viewer_id, "status": ACTIVE})
        bid_ids = await auction_bids.distinct(
            "auction_id", {"bidder_id": viewer_id})
        if bid_ids:
            my_bids = await auctions.count_documents({
                "_id": {"$in": bid_ids},
                "status": {"$in": [ACTIVE, SOLD, COMPLETED]},
            })
    return {
        "live": live,
        "ending_soon": ending,
        "my_listings": mine_live,
        "my_bids": my_bids,
    }


async def list_auctions(page=1, limit=20, status="active", mine_for=None,
                        bidding_for=None, sort="ending", rarity=None,
                        q=None, viewer_id=None):
    flt = {}
    if mine_for is not None:
        flt["seller_id"] = mine_for
        if status == "live":
            flt["status"] = {"$in": [ACTIVE]}
        else:
            flt["status"] = {"$ne": CANCELLED}
    elif bidding_for is not None:
        bids = auction_bids.find({"bidder_id": bidding_for}, {"auction_id": 1})
        ids = [b["auction_id"] async for b in bids]
        flt["_id"] = {"$in": ids}
        flt["status"] = {"$in": [ACTIVE, SOLD, COMPLETED]}
    else:
        flt["status"] = status

    char_ids = await _character_ids_for_filters(q, rarity)
    if char_ids is not None:
        if not char_ids:
            return {
                "items": [], "total": 0, "page": page, "limit": limit,
                "has_more": False, "stats": await _auction_stats(viewer_id),
            }
        flt["character_id"] = {"$in": char_ids}

    total = await auctions.count_documents(flt)
    skip = max(0, page - 1) * limit
    if sort in ("price_low", "price_high"):
        direction = 1 if sort == "price_low" else -1
        pipeline = [
            {"$match": flt},
            {"$addFields": {"_sort_price": {
                "$ifNull": ["$current_bid", "$starting_bid"]}}},
            {"$sort": {"_sort_price": direction, "ends_at": 1}},
            {"$skip": skip},
            {"$limit": limit},
        ]
        cursor = auctions.aggregate(pipeline)
        docs = [d async for d in cursor]
    else:
        sorters = {
            "ending": [("status", 1), ("ends_at", 1)],
            "newest": [("created_at", -1)],
        }
        cursor = (
            auctions.find(flt)
            .sort(sorters.get(sort, sorters["ending"]))
            .skip(skip)
            .limit(limit)
        )
        docs = [d async for d in cursor]

    items = await _with_character(docs)
    return {
        "items": items,
        "total": total,
        "page": page,
        "limit": limit,
        "has_more": skip + len(items) < total,
        "stats": await _auction_stats(viewer_id),
    }


async def place_bid(tg_user, auction_id: str, amount: int):
    try:
        aid = ObjectId(auction_id)
    except Exception:
        raise ApiError(404, "AUCTION_NOT_FOUND", "Auction not found")

    if amount < 1:
        raise ApiError(400, "BAD_BID", "Bid must be positive")

    last_error = None
    for attempt in range(3):
        a = await auctions.find_one({"_id": aid})
        if not a:
            raise ApiError(404, "AUCTION_NOT_FOUND", "Auction not found")
        if a["status"] != ACTIVE:
            raise ApiError(409, "AUCTION_CLOSED", "This auction has ended")
        if a["ends_at"] <= utcnow():
            raise ApiError(409, "AUCTION_EXPIRED", "This auction has expired")
        if a["seller_id"] == tg_user.id:
            raise ApiError(400, "OWN_AUCTION", "You cannot bid on your own auction")

        current = a.get("current_bid")
        min_next = min_bid_for(current, a["starting_bid"])
        if a.get("current_bidder_id") == tg_user.id:
            raise ApiError(400, "ALREADY_TOP", "You already hold the highest bid")
        if amount < min_next:
            raise ApiError(400, "BID_TOO_LOW", f"Minimum next bid is {min_next}")

        # 1. Escrow the bidder's coins first.
        balance_after = await coins.debit(
            tg_user.id, amount, "bid_escrow",
            source="auction_bid",
            related_character_id=a["character_id"],
            related_auction_id=str(aid),
        )
        # 2. Atomically claim top-bid slot; only succeeds if still below our amount.
        claim = await auctions.find_one_and_update(
            {
                "_id": aid,
                "status": ACTIVE,
                "$or": [
                    {"current_bid": {"$exists": False}},
                    {"current_bid": None},
                    {"current_bid": {"$lt": amount}},
                ],
            },
            {
                "$set": {
                    "current_bid": amount,
                    "current_bidder_id": tg_user.id,
                    "updated_at": utcnow(),
                },
                "$inc": {"bid_count": 1},
            },
            return_document=ReturnDocument.BEFORE,
        )
        if claim is not None:
            # Refund the previous top bidder's escrow.
            prev_bid = claim.get("current_bid")
            prev_bidder = claim.get("current_bidder_id")
            if prev_bidder and prev_bid:
                await coins.credit(
                    prev_bidder, prev_bid, "bid_refund",
                    source="auction_outbid",
                    related_auction_id=str(aid),
                )
                await create_notification(
                    prev_bidder, "auction_outbid",
                    "You've been outbid!",
                    f"Someone bid {amount} coins on an auction you were winning.",
                    {"auction_id": str(aid)},
                )
            await auction_bids.insert_one({
                "auction_id": aid,
                "bidder_id": tg_user.id,
                "bidder_name": (clean_username(tg_user.first_name, tg_user.id)
                                or f"Player {tg_user.id}"),
                "amount": amount,
                "is_buy_now": False,
                "created_at": utcnow(),
            })
            return {"ok": True, "balance_after": balance_after, "min_next_bid": min_bid_for(amount, a["starting_bid"])}

        # Lost race — someone bid higher between read & claim. Refund and retry.
        await coins.credit(tg_user.id, amount, "bid_refund", source="auction_race_lost",
                           related_auction_id=str(aid))
        last_error = ApiError(409, "OUTBID_RACE", "Bid state changed, please retry")
    raise last_error


async def buy_now(tg_user, auction_id: str):
    try:
        aid = ObjectId(auction_id)
    except Exception:
        raise ApiError(404, "AUCTION_NOT_FOUND", "Auction not found")

    a = await auctions.find_one({"_id": aid})
    if not a:
        raise ApiError(404, "AUCTION_NOT_FOUND", "Auction not found")
    if a["status"] != ACTIVE:
        raise ApiError(409, "AUCTION_CLOSED", "This auction has ended")
    now = utcnow()
    if a.get("ends_at") and a["ends_at"] <= now:
        raise ApiError(409, "AUCTION_EXPIRED", "This auction has expired")
    price = a.get("buy_now_price")
    if not price:
        raise ApiError(400, "NO_BUY_NOW", "This auction has no Buy Now price")
    if a["seller_id"] == tg_user.id:
        raise ApiError(400, "OWN_AUCTION", "You cannot buy your own auction")

    buyer_balance_before = await coins.debit(
        tg_user.id, price, "purchase",
        source="buy_now", related_character_id=a["character_id"],
        related_auction_id=str(aid),
    )

    # Atomic claim: exactly one concurrent buyer wins this transition.
    claimed = await auctions.find_one_and_update(
        {"_id": aid, "status": ACTIVE, "ends_at": {"$gt": now}},
        {
            "$set": {
                "status": SOLD,
                "winner_id": tg_user.id,
                "sale_price": price,
                "ended_at": utcnow(),
                "updated_at": utcnow(),
            }
        },
        return_document=ReturnDocument.BEFORE,
    )
    if claimed is None:
        await coins.credit(tg_user.id, price, "refund", source="buy_now_lost_race",
                           related_auction_id=str(aid))
        raise ApiError(409, "AUCTION_CLOSED", "Someone else was faster!")

    try:
        # Refund any outstanding top bidder escrow.
        prev_bidder = claimed.get("current_bidder_id")
        prev_bid = claimed.get("current_bid")
        if prev_bidder and prev_bid:
            await coins.credit(prev_bidder, prev_bid, "bid_refund",
                               source="auction_bought_out", related_auction_id=str(aid))

        # Transfer one copy seller -> buyer.
        transferred = await remove_copies(claimed["seller_id"], claimed["character_id"], 1)
        if not transferred:
            raise RuntimeError("seller copy missing during buy-now")
        await grant_copy(tg_user.id, claimed["character_id"])

        fee = int(price * settings.AUCTION_FEE_PERCENT / 100)
        await coins.credit(claimed["seller_id"], price - fee, "sale",
                           source="buy_now_sale",
                           related_character_id=claimed["character_id"],
                           related_auction_id=str(aid))

        await release_reference(f"auction:{aid}")
        await auctions.update_one(
            {"_id": aid},
            {"$set": {"transfer_completed": True}},
        )
    except Exception:
        # Compensate: refund buyer, reopen auction best-effort.
        logger.exception("Buy-now transfer failed for auction %s", aid)
        await coins.credit(tg_user.id, price, "refund", source="buy_now_failed",
                           related_auction_id=str(aid))
        await auctions.update_one({"_id": aid}, {"$set": {"status": ACTIVE}})
        raise ApiError(500, "TRANSFER_FAILED", "Transfer failed; you have been refunded")

    await create_notification(
        claimed["seller_id"], "buy_now", "Auction sold via Buy Now!",
        f"{clean_username(tg_user.first_name, tg_user.id) or ('Player ' + str(tg_user.id))} bought your listing for {price} coins.",
        {"auction_id": str(aid)},
    )
    return {"ok": True, "balance_after": await coins.get_balance(tg_user.id)}


async def cancel_auction(tg_user, auction_id: str):
    try:
        aid = ObjectId(auction_id)
    except Exception:
        raise ApiError(404, "AUCTION_NOT_FOUND", "Auction not found")
    claimed = await auctions.find_one_and_update(
        {"_id": aid, "seller_id": tg_user.id, "status": ACTIVE, "bid_count": 0},
        {"$set": {"status": CANCELLED, "ended_at": utcnow(), "updated_at": utcnow()}},
    )
    if claimed is None:
        existing = await auctions.find_one({"_id": aid})
        if existing and existing["seller_id"] != tg_user.id:
            raise ApiError(403, "FORBIDDEN", "Not your auction")
        raise ApiError(409, "CANNOT_CANCEL", "Auction has bids or already ended")
    await release_reference(f"auction:{aid}")
    return {"ok": True}


async def bid_history(auction_id: str, limit: int = 15):
    try:
        aid = ObjectId(auction_id)
    except Exception:
        return []
    cursor = auction_bids.find({"auction_id": aid}).sort("created_at", -1).limit(limit)
    rows = [b async for b in cursor]
    from backend.app.services.profile_view import profile_card_map

    cards = await profile_card_map([b["bidder_id"] for b in rows])
    out = []
    for b in rows:
        card = cards.get(b["bidder_id"]) or {}
        out.append({
            "id": str(b["_id"]),
            "bidder_id": b["bidder_id"],
            "bidder_name": card.get("name") or f"Player {b['bidder_id']}",
            "bidder_photo_url": card.get("photo_url"),
            "amount": b["amount"],
            "created_at": iso(b.get("created_at")),
        })
    return out


async def finalize_expired_auctions() -> int:
    """Server-side expiry processing; called periodically by the scheduler."""
    now = utcnow()
    processed = 0
    cursor = auctions.find({"status": ACTIVE, "ends_at": {"$lte": now}})
    async for a in cursor:
        claimed = await auctions.find_one_and_update(
            {"_id": a["_id"], "status": ACTIVE},
            {"$set": {"status": "settling", "updated_at": now}},
        )
        if claimed is None:
            continue
        aid = a["_id"]
        winner_id = claimed.get("current_bidder_id")
        final_price = claimed.get("current_bid")
        try:
            if winner_id and final_price:
                transferred = await remove_copies(claimed["seller_id"], claimed["character_id"], 1)
                if not transferred:
                    # Seller somehow lost the copy; refund winner.
                    await coins.credit(winner_id, final_price, "bid_refund",
                                       source="auction_voided", related_auction_id=str(aid))
                    await auctions.update_one(
                        {"_id": aid},
                        {"$set": {"status": ENDED_UNSOLD, "ended_at": now}},
                    )
                    await create_notification(
                        claimed["seller_id"], "auction_ended",
                        "Auction ended unsold",
                        "Your copy could not be transferred; winner was refunded.",
                        {"auction_id": str(aid)},
                    )
                    processed += 1
                    continue
                await grant_copy(winner_id, claimed["character_id"])
                fee = int(final_price * settings.AUCTION_FEE_PERCENT / 100)
                await coins.credit(claimed["seller_id"], final_price - fee, "sale",
                                   source="auction_won_payment",
                                   related_character_id=claimed["character_id"],
                                   related_auction_id=str(aid))
                await release_reference(f"auction:{aid}")
                await auctions.update_one(
                    {"_id": aid},
                    {"$set": {"status": COMPLETED, "winner_id": winner_id,
                              "sale_price": final_price, "ended_at": now}},
                )
                wdoc = await users.find_one({"id": winner_id}, {"first_name": 1, "username": 1})
                await create_notification(
                    claimed["seller_id"], "auction_sold", "Your auction sold!",
                    f"Sold for {final_price} coins.",
                    {"auction_id": str(aid)},
                )
                await create_notification(
                    winner_id, "auction_won", "You won the auction! 🎉",
                    f"You won for {final_price} coins. The character is in your Harem.",
                    {"auction_id": str(aid)},
                )
            else:
                await release_reference(f"auction:{aid}")
                await auctions.update_one(
                    {"_id": aid},
                    {"$set": {"status": ENDED_UNSOLD, "ended_at": now}},
                )
                await create_notification(
                    claimed["seller_id"], "auction_ended", "Auction ended without bids",
                    "Your character copy has been returned to your available balance.",
                    {"auction_id": str(aid)},
                )
            processed += 1
        except Exception:
            logger.exception("Failed to finalize auction %s", aid)
            await auctions.update_one({"_id": aid}, {"$set": {"status": ACTIVE}})
    return processed
