import re
from datetime import timedelta

from bson import ObjectId

from backend.app.config import settings
from backend.app.db import conversations, messages, users
from backend.app.services.harem import create_notification
from backend.app.utils import ApiError, clean_username, iso, utcnow


def conv_key(a: int, b: int) -> list[int]:
    return sorted([int(a), int(b)])


def serialize_conversation(doc: dict, me_id: int,
                           peer_badge: str | None = None) -> dict:
    participants = doc.get("participants", [])
    peer_id = participants[0] if participants[1] == me_id else participants[1]
    last = doc.get("last_message") or {}
    unread = (doc.get("unread") or {}).get(str(me_id), 0)
    peer_cache = (doc.get("peer_cache") or {}).get(str(peer_id)) or {}
    peer_first = clean_username(peer_cache.get("first_name"), peer_id)
    peer_username = clean_username(
        peer_cache.get("username"), peer_id) or None
    return {
        "id": str(doc["_id"]),
        "peer_id": peer_id,
        "peer_name": peer_first or f"Player {peer_id}",
        "peer_username": peer_username,
        "peer_badge": peer_badge,
        "last_message": {
            "text": last.get("text"),
            "has_card": bool(last.get("card")),
            "sender_id": last.get("sender_id"),
            "created_at": iso(last.get("created_at")),
        },
        "unread": unread,
        "updated_at": iso(doc.get("updated_at")),
    }


def serialize_message(doc: dict) -> dict:
    return {
        "id": str(doc["_id"]),
        "conversation_id": str(doc["conversation_id"]),
        "sender_id": doc["sender_id"],
        "text": doc.get("text"),
        "card": doc.get("card"),
        "trade": doc.get("trade"),
        "created_at": iso(doc.get("created_at")),
    }


async def get_or_create_conversation(me_id: int, peer_id: int) -> dict:
    if me_id == peer_id:
        raise ApiError(400, "SELF_CHAT", "You cannot chat with yourself")
    peer = await users.find_one({"id": peer_id}, {"id": 1})
    if not peer:
        raise ApiError(404, "USER_NOT_FOUND", "That player has never played")

    pair = conv_key(me_id, peer_id)
    key = f"{pair[0]}:{pair[1]}"
    now = utcnow()

    # Legacy docs (created before keyed uniqueness) carry no `key`.
    # Migrate-on-touch so they adopt the deterministic key.
    legacy = await conversations.find_one_and_update(
        {"participants": {"$all": pair}, "key": {"$exists": False}},
        {"$set": {"key": key}},
    )

    try:
        doc = await conversations.find_one_and_update(
            {"key": key},
            {
                "$setOnInsert": {
                    "key": key,
                    "participants": pair,
                    "unread": {},
                    "created_at": now,
                },
                "$set": {"updated_at": now},
            },
            upsert=True,
            return_document=True,
        )
    except Exception:
        doc = None

    if doc is None:
        # Lost an insert race against another request for the same pair.
        doc = await conversations.find_one({"key": key})
    if doc is None and legacy is not None:
        doc = await conversations.find_one({"_id": legacy["_id"]})
    # refresh peer cache snapshot
    peer_doc = await users.find_one({"id": peer_id}, {"first_name": 1, "username": 1})
    await conversations.update_one(
        {"_id": doc["_id"]},
        {"$set": {f"peer_cache.{peer_id}": {
            "first_name": clean_username(
                (peer_doc or {}).get("first_name"), peer_id),
            "username": clean_username(
                (peer_doc or {}).get("username"), peer_id),
        }}},
    )
    doc = await conversations.find_one({"_id": doc["_id"]})
    from backend.app.services.profile_view import profile_card_map

    cards = await profile_card_map([peer_id])
    return serialize_conversation(
        doc, me_id, (cards.get(peer_id) or {}).get("badge"))


async def list_conversations(me_id: int) -> list[dict]:
    cursor = (
        conversations.find({"participants": me_id})
        .sort("updated_at", -1)
        .limit(50)
    )
    docs = [doc async for doc in cursor]
    if not docs:
        return []
    peer_ids = [
        doc["participants"][0] if doc["participants"][1] == me_id
        else doc["participants"][1]
        for doc in docs
    ]
    from backend.app.services.profile_view import profile_card_map

    cards = await profile_card_map(peer_ids)
    return [
        serialize_conversation(
            doc, me_id,
            (cards.get(peer_ids[i]) or {}).get("badge"),
        )
        for i, doc in enumerate(docs)
    ]


async def _get_conv_if_member(conv_id: str, me_id: int) -> dict:
    try:
        oid = ObjectId(conv_id)
    except Exception:
        raise ApiError(404, "CONVERSATION_NOT_FOUND", "Conversation not found")
    doc = await conversations.find_one({"_id": oid})
    if not doc or me_id not in doc.get("participants", []):
        raise ApiError(403, "FORBIDDEN", "Not your conversation")
    return doc


async def list_messages(me_id: int, conv_id: str, after_iso: str | None,
                        limit: int = 100) -> list[dict]:
    doc = await _get_conv_if_member(conv_id, me_id)
    flt = {"conversation_id": doc["_id"]}
    if after_iso:
        try:
            flt["created_at"] = {"$gt": datetime_from_iso(after_iso)}
        except Exception:
            pass
    cursor = messages.find(flt).sort("created_at", -1).limit(min(limit, 200))
    rows = [serialize_message(m) async for m in cursor]
    rows.reverse()
    return rows


def datetime_from_iso(value: str):
    from datetime import datetime

    return datetime.fromisoformat(value.replace("Z", "+00:00"))


async def send_message(me, conv_id: str, text: str | None,
                       card_character_id: int | None = None,
                       trade_id: int | None = None):
    doc = await _get_conv_if_member(conv_id, me.id)
    text = (text or "").strip()
    card = None
    if card_character_id:
        from backend.app.db import characters

        ch = await characters.find_one({"id": card_character_id})
        if not ch:
            raise ApiError(404, "CHARACTER_NOT_FOUND", "Character not found")
        card = {
            "character_id": ch["id"],
            "name": ch.get("name"),
            "img_url": ch.get("img_url"),
            "rarity": ch.get("rarity"),
        }
    if not text and not card and not trade_id:
        raise ApiError(400, "EMPTY_MESSAGE", "Message cannot be empty")
    if len(text) > settings.CHAT_MAX_MESSAGE_LENGTH:
        raise ApiError(400, "MESSAGE_TOO_LONG",
                       f"Max {settings.CHAT_MAX_MESSAGE_LENGTH} characters")

    trade_snapshot = None
    if trade_id:
        from backend.app.db import trades as _trades

        t = await _trades.find_one({"trade_id": int(trade_id)})
        if not t:
            raise ApiError(404, "TRADE_NOT_FOUND", "Trade not found")
        participants = {t["initiator_id"], t["partner_id"]}
        if me.id not in participants or set(doc["participants"]) != participants:
            raise ApiError(403, "FORBIDDEN",
                           "This trade does not belong to this conversation")
        trade_snapshot = await _trade_snapshot(t)

    now = utcnow()
    res = await messages.insert_one({
        "conversation_id": doc["_id"],
        "sender_id": me.id,
        "text": text or None,
        "card": card,
        "trade": trade_snapshot,
        "created_at": now,
    })
    other = [p for p in doc["participants"] if p != me.id][0]
    await conversations.update_one(
        {"_id": doc["_id"]},
        {
            "$set": {
                "updated_at": now,
                "last_message": {
                    "text": (
                        text[:80] if text else
                        ("🤝 Trade offer" if trade_snapshot else
                         ("📄 Character card" if card else ""))
                    ),
                    "sender_id": me.id,
                    "created_at": now,
                },
            },
            "$inc": {f"unread.{other}": 1},
        },
    )
    await create_notification(
        other, "new_message",
        f"New message from {me.first_name or 'someone'}",
        text[:60] if text else "Sent a character card",
        {"conversation_id": str(doc["_id"])},
    )
    msg = await messages.find_one({"_id": res.inserted_id})
    return serialize_message(msg)


async def mark_read(me, conv_id: str) -> None:
    doc = await _get_conv_if_member(conv_id, me.id)
    await conversations.update_one(
        {"_id": doc["_id"]},
        {"$set": {f"unread.{me.id}": 0}},
    )


async def total_unread(me_id: int) -> int:
    total = 0
    async for c in conversations.find({"participants": me_id}, {"unread": 1}):
        total += (c.get("unread") or {}).get(str(me_id), 0)
    return total


async def _trade_snapshot(t: dict) -> dict:
    from backend.app.db import characters as _chars

    ids = set()
    for side in ("offered", "requested"):
        for item in t.get(side) or []:
            ids.add(item["character_id"])
    details = {}
    if ids:
        async for chd in _chars.find({"id": {"$in": list(ids)}},
                                     {"id": 1, "name": 1, "img_url": 1,
                                      "rarity": 1, "event": 1}):
            details[chd["id"]] = {
                "character_id": chd["id"],
                "name": chd.get("name"),
                "img_url": chd.get("img_url"),
                "rarity": chd.get("rarity"),
            }

    def slim(side):
        return [{
            "character_id": i["character_id"],
            "quantity": i["quantity"],
            "character": details.get(i["character_id"]),
        } for i in (t.get(side) or [])]

    return {
        "trade_id": t["trade_id"],
        "status": t["status"],
        "initiator_id": t["initiator_id"],
        "initiator_name": t.get("initiator_name"),
        "partner_id": t["partner_id"],
        "offered": slim("offered"),
        "requested": slim("requested"),
        "offered_coins": t.get("offered_coins", 0),
        "requested_coins": t.get("requested_coins", 0),
    }
