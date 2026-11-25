from backend.app.db import (
    character_locks,
    characters,
    miniapp_users,
    notifications,
    users,
)
from backend.app.services.characters import serialize_character
from backend.app.status import MAX_PINNED_CHARACTERS
from backend.app.utils import utcnow


async def get_harem_entries(user_id: int) -> list[dict]:
    doc = await users.find_one({"id": user_id}, {"characters": 1})
    return doc.get("characters", []) if doc else []


async def build_harem_cards(
    user_id: int,
    q: str | None = None,
    rarity: int | None = None,
    sort: str = "recent",
    page: int = 1,
    limit: int = 24,
    favorite: bool = False,
    availability: str = "all",
):
    entries = await get_harem_entries(user_id)
    if not entries:
        return {
            "items": [],
            "total": 0,
            "page": page,
            "limit": limit,
            "has_more": False,
            "stats": {"characters": 0, "copies": 0, "available": 0,
                      "locked": 0, "favorites": 0},
        }

    ids = [e["id"] for e in entries]
    details = {}
    async for ch in characters.find({"id": {"$in": ids}}):
        details[ch["id"]] = serialize_character(ch)

    locked_rows = character_locks.aggregate([
        {"$match": {"user_id": user_id, "status": "active",
                     "character_id": {"$in": ids}}},
        {"$group": {"_id": "$character_id", "total": {"$sum": "$quantity"}}},
    ])
    locked_map = {r["_id"]: r["total"] async for r in locked_rows}

    favs_doc = await users.find_one({"id": user_id}, {"favorites": 1})
    favorites = set((favs_doc or {}).get("favorites") or [])

    cards = []
    for e in entries:
        d = details.get(e["id"])
        if not d:
            continue
        owned = e.get("count", 0)
        locked = min(locked_map.get(e["id"], 0), owned)
        cards.append({
            **d,
            "owned": owned,
            "locked": locked,
            "available": max(0, owned - locked),
            "favorited": e["id"] in favorites,
        })

    # Collection stats always describe the whole harem, not the active filters.
    stats = {
        "characters": len(cards),
        "copies": sum(c["owned"] for c in cards),
        "available": sum(c["available"] for c in cards),
        "locked": sum(c["locked"] for c in cards),
        "favorites": sum(1 for c in cards if c["favorited"]),
    }

    filtered = cards
    if rarity:
        filtered = [c for c in filtered if c["rarity"] == rarity]
    if q:
        term = q.strip().lower()
        if term:
            filtered = [
                c for c in filtered
                if term in c["name"].lower()
                or term in (c["anime"] or "").lower()
                or term == str(c["id"])
            ]
    if favorite:
        filtered = [c for c in filtered if c["favorited"]]
    if availability == "available":
        filtered = [c for c in filtered if c["available"] > 0]
    elif availability == "locked":
        filtered = [c for c in filtered if c["locked"] > 0]

    total = len(filtered)
    sorters = {
        "recent": lambda c: c["id"],
        "count": lambda c: (c["owned"], c["id"]),
        "value": lambda c: (c["value"] * c["owned"], c["id"]),
        "rarity": lambda c: (c["rarity"], c["id"]),
        "name": lambda c: c["name"].lower(),
    }
    key = sorters.get(sort, sorters["recent"])
    reverse = sort != "name"
    filtered.sort(key=key, reverse=reverse)

    start = max(0, (page - 1)) * limit
    end = start + limit
    return {
        "items": filtered[start:end],
        "total": total,
        "page": page,
        "limit": limit,
        "has_more": end < total,
        "stats": stats,
    }


async def build_pinned_cards(user_id: int, pinned_ids,
                             limit: int | None = None) -> list[dict]:
    """Cards for the profile's pinned strip, in the saved order.

    Only characters the user still owns are returned, so selling or trading a
    pinned copy removes it from the profile automatically. The server caps the
    list even if the stored document was edited outside the API.
    """
    cap = MAX_PINNED_CHARACTERS if limit is None else max(0, int(limit))
    ids: list[int] = []
    for raw in pinned_ids or []:
        try:
            cid = int(raw)
        except (TypeError, ValueError):
            continue
        if cid > 0 and cid not in ids:
            ids.append(cid)
        if len(ids) >= cap:
            break
    if not ids:
        return []

    entries = await get_harem_entries(user_id)
    owned = {
        int(e["id"]): e for e in entries
        if e.get("id") is not None
    }
    ids = [cid for cid in ids if cid in owned]
    if not ids:
        return []

    details = {}
    async for ch in characters.find({"id": {"$in": ids}}):
        details[ch["id"]] = serialize_character(ch)

    locked_rows = character_locks.aggregate([
        {"$match": {"user_id": user_id, "status": "active",
                     "character_id": {"$in": ids}}},
        {"$group": {"_id": "$character_id", "total": {"$sum": "$quantity"}}},
    ])
    locked_map = {r["_id"]: r["total"] async for r in locked_rows}

    cards = []
    for cid in ids:
        detail = details.get(cid)
        entry = owned.get(cid)
        if not detail or not entry:
            continue
        quantity = int(entry.get("count", 0) or 0)
        locked = min(locked_map.get(cid, 0), quantity)
        cards.append({
            **detail,
            "owned": quantity,
            "locked": locked,
            "available": max(0, quantity - locked),
        })
    return cards


async def character_detail_for_user(user_id: int, character_id: int) -> dict | None:
    from backend.app.services.locks import locked_qty

    char = await characters.find_one({"id": character_id})
    if not char:
        return None
    entry = await users.find_one(
        {"id": user_id, "characters.id": character_id},
        {"characters": {"$elemMatch": {"id": character_id}}, "favorites": 1},
    )
    owned = 0
    favorited = bool(entry and character_id in (entry.get("favorites") or []))
    if entry and entry.get("characters"):
        owned = entry["characters"][0].get("count", 0)
    locked = await locked_qty(user_id, character_id) if owned else 0
    return {
        **serialize_character(char),
        "owned": owned,
        "locked": min(locked, owned),
        "available": max(0, owned - locked),
        "favorited": favorited,
    }


def _notification_category(ntype: str) -> str | None:
    ntype = (ntype or "").lower()
    if ntype.startswith("auction") or ntype == "buy_now":
        return "auctions"
    if ntype.startswith("trade"):
        return "trades"
    if ntype == "new_message":
        return "messages"
    if ntype == "music_invite":
        return "music"
    return None


async def create_notification(
    user_id: int,
    ntype: str,
    title: str,
    body: str = "",
    data: dict | None = None,
) -> None:
    """Create exactly one notification. Null-safe on all optional fields."""
    if not user_id:
        return
    if not title:
        return
    category = _notification_category(ntype)
    if category:
        pref_doc = await miniapp_users.find_one(
            {"telegram_id": int(user_id)}, {"notification_prefs": 1})
        prefs = (pref_doc or {}).get("notification_prefs") or {}
        if prefs.get(category) is False:
            return
    await notifications.insert_one({
        "user_id": user_id,
        "type": ntype or "unknown",
        "title": str(title),
        "body": str(body or ""),
        "data": data or {},
        "read": False,
        "created_at": utcnow(),
    })


async def list_notifications(user_id: int, page: int, limit: int):
    flt = {"user_id": user_id}
    total = await notifications.count_documents(flt)
    cursor = (
        notifications.find(flt)
        .sort("created_at", -1)
        .skip(max(0, page - 1) * limit)
        .limit(limit)
    )
    items = []
    async for n in cursor:
        items.append({
            "id": str(n["_id"]),
            "type": n.get("type"),
            "title": n.get("title"),
            "body": n.get("body"),
            "data": n.get("data") or {},
            "read": bool(n.get("read")),
            "created_at": n.get("created_at").isoformat() if n.get("created_at") else None,
        })
    unread = await notifications.count_documents({"user_id": user_id, "read": {"$ne": True}})
    return {"items": items, "total": total, "unread": unread}


async def mark_notification_read(user_id: int, notification_id: str) -> bool:
    from bson import ObjectId
    try:
        oid = ObjectId(notification_id)
    except Exception:
        return False
    res = await notifications.update_one(
        {"_id": oid, "user_id": user_id}, {"$set": {"read": True}}
    )
    return res.modified_count > 0


async def mark_all_read(user_id: int) -> int:
    res = await notifications.update_many(
        {"user_id": user_id, "read": {"$ne": True}}, {"$set": {"read": True}}
    )
    return res.modified_count


async def clear_music_invites(user_id: int, room_id: str) -> int:
    """Remove invite notifications once the invite is accepted or declined."""
    if not user_id or not room_id:
        return 0
    res = await notifications.delete_many({
        "user_id": user_id,
        "type": "music_invite",
        "data.room_id": room_id,
    })
    return res.deleted_count
