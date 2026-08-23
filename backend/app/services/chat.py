import re
from datetime import timedelta

from bson import ObjectId

from backend.app.config import settings
from backend.app.db import conversations, messages, users
from backend.app.services.harem import create_notification
from backend.app.utils import ApiError, iso, utcnow


def conv_key(a: int, b: int) -> list[int]:
    return sorted([int(a), int(b)])


def serialize_conversation(doc: dict, me_id: int) -> dict:
    participants = doc.get("participants", [])
    peer_id = participants[0] if participants[1] == me_id else participants[1]
    last = doc.get("last_message") or {}
    unread = (doc.get("unread") or {}).get(str(me_id), 0)
    peer_cache = (doc.get("peer_cache") or {}).get(str(peer_id)) or {}
    return {
        "id": str(doc["_id"]),
        "peer_id": peer_id,
        "peer_name": peer_cache.get("first_name") or f"Player {peer_id}",
        "peer_username": peer_cache.get("username"),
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
        "created_at": iso(doc.get("created_at")),
    }


async def get_or_create_conversation(me_id: int, peer_id: int) -> dict:
    if me_id == peer_id:
        raise ApiError(400, "SELF_CHAT", "You cannot chat with yourself")
    peer = await users.find_one({"id": peer_id}, {"id": 1})
    if not peer:
        raise ApiError(404, "USER_NOT_FOUND", "That player has never played")

    key = conv_key(me_id, peer_id)
    now = utcnow()
    doc = await conversations.find_one_and_update(
        {"participants": {"$all": [key[0], key[1]], "$size": 2}},
        {
            "$setOnInsert": {"participants": key, "unread": {}, "created_at": now},
            "$set": {"updated_at": now},
        },
        upsert=True,
        return_document=True,
    )
    # refresh peer cache snapshot
    peer_doc = await users.find_one({"id": peer_id}, {"first_name": 1, "username": 1})
    await conversations.update_one(
        {"_id": doc["_id"]},
        {"$set": {f"peer_cache.{peer_id}": {
            "first_name": (peer_doc or {}).get("first_name"),
            "username": (peer_doc or {}).get("username"),
        }}},
    )
    doc = await conversations.find_one({"_id": doc["_id"]})
    return serialize_conversation(doc, me_id)


async def list_conversations(me_id: int) -> list[dict]:
    cursor = (
        conversations.find({"participants": me_id})
        .sort("updated_at", -1)
        .limit(50)
    )
    out = []
    async for doc in cursor:
        out.append(serialize_conversation(doc, me_id))
    return out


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


async def send_message(me, conv_id: str, text: str | None, card_character_id: int | None):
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
    if not text and not card:
        raise ApiError(400, "EMPTY_MESSAGE", "Message cannot be empty")
    if len(text) > settings.CHAT_MAX_MESSAGE_LENGTH:
        raise ApiError(400, "MESSAGE_TOO_LONG",
                       f"Max {settings.CHAT_MAX_MESSAGE_LENGTH} characters")

    now = utcnow()
    res = await messages.insert_one({
        "conversation_id": doc["_id"],
        "sender_id": me.id,
        "text": text or None,
        "card": card,
        "created_at": now,
    })
    other = [p for p in doc["participants"] if p != me.id][0]
    await conversations.update_one(
        {"_id": doc["_id"]},
        {
            "$set": {
                "updated_at": now,
                "last_message": {
                    "text": text[:80] if text else ("📄 Character card" if card else ""),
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
