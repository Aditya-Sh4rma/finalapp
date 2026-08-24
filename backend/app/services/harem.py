from backend.app.db import character_locks, characters, notifications, users
from backend.app.services.characters import serialize_character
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
):
    entries = await get_harem_entries(user_id)
    if not entries:
        return {"items": [], "total": 0}

    ids = [e["id"] for e in entries]
    details = {}
    flt = {"id": {"$in": ids}}
    if rarity:
        flt["rarity"] = rarity
    async for ch in characters.find(flt):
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
        if q:
            term = q.strip().lower()
            if term and term not in d["name"].lower() and term not in (d["anime"] or "").lower() \
                    and term != str(d["id"]):
                continue
        card = {
            **d,
            "owned": owned,
            "locked": locked,
            "available": max(0, owned - locked),
            "favorited": e["id"] in favorites,
        }
        cards.append(card)

    total = len(cards)
    sorters = {
        "recent": lambda c: c["id"],
        "count": lambda c: (c["owned"], c["id"]),
        "value": lambda c: (c["value"] * c["owned"], c["id"]),
        "rarity": lambda c: (c["rarity"], c["id"]),
        "name": lambda c: c["name"].lower(),
    }
    key = sorters.get(sort, sorters["recent"])
    reverse = sort != "name"
    cards.sort(key=key, reverse=reverse)

    start = max(0, (page - 1)) * limit
    return {"items": cards[start:start + limit], "total": total}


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
