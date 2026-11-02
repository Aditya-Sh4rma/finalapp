import re
import time

from backend.app.config import settings
from backend.app.constants import RARITY_COLORS, RARITY_MAP, RARITY_WEIGHTS
from backend.app.db import characters
from backend.app.services.coins import rarity_display, sell_value
from backend.app.utils import clean_username


def serialize_character(doc: dict) -> dict:
    if not doc:
        return None
    img = doc.get("img_url") or ""
    # View-layer hardening only: never mutate stored data. Upgrade plaintext
    # http so WebView mixed-content policies can't block it; pass through
    # every other URL byte-for-byte.
    if img.startswith("http://"):
        img = "https://" + img[len("http://"):]
    return {
        "id": doc["id"],
        "name": doc.get("name", "Unknown"),
        "anime": doc.get("anime", ""),
        "rarity": doc.get("rarity", 1),
        "rarity_name": RARITY_MAP.get(doc.get("rarity"), {}).get("name", "Unknown"),
        "rarity_emoji": RARITY_MAP.get(doc.get("rarity"), {}).get("emoji", ""),
        "rarity_color": RARITY_COLORS.get(doc.get("rarity"), "#9691AE"),
        "img_url": img,
        "event": doc.get("event"),
        "value": sell_value(doc.get("rarity", 1), bool(doc.get("event"))),
    }


async def get_character(character_id: int) -> dict | None:
    doc = await characters.find_one({"id": character_id})
    return serialize_character(doc) if doc else None


async def character_exists(character_id: int) -> bool:
    return await characters.count_documents({"id": character_id}, limit=1) > 0


def build_query(q: str | None, rarity: int | None) -> dict:
    flt = {}
    if q:
        term = q.strip()
        if re.fullmatch(r"#?\d+", term):
            flt["id"] = int(term.lstrip("#"))
        else:
            escaped = re.escape(term)
            rx = {"$regex": escaped, "$options": "i"}
            flt["$or"] = [{"name": rx}, {"anime": rx}]
    if rarity:
        flt["rarity"] = rarity
    return flt


async def search_characters(q: str | None, page: int, limit: int, rarity: int | None):
    flt = build_query(q, rarity)
    total = await characters.count_documents(flt)
    cursor = (
        characters.find(flt)
        .sort([("id", 1)])
        .skip(max(0, page - 1) * limit)
        .limit(limit)
    )
    items = [serialize_character(d) async for d in cursor]
    return {"items": items, "total": total}


async def latest_characters(limit: int = 12):
    cursor = characters.find({}).sort([("_id", -1)]).limit(limit)
    return [serialize_character(d) async for d in cursor]


_rarity_cache = {"data": None, "ts": 0.0}


async def rarity_distribution() -> dict[int, int]:
    now = time.monotonic()
    if _rarity_cache["data"] and now - _rarity_cache["ts"] < 60:
        return _rarity_cache["data"]
    rows = await characters.aggregate(
        [{"$group": {"_id": "$rarity", "n": {"$sum": 1}}}]
    ).to_list(20)
    dist = {int(r["_id"]): r["n"] for r in rows}
    _rarity_cache["data"] = dist
    _rarity_cache["ts"] = now
    return dist


async def top_owners(character_id: int, limit: int = 5):
    from backend.app.db import users

    pipeline = [
        {"$match": {"characters.id": character_id}},
        {"$project": {
            "id": 1,
            "first_name": 1,
            "username": 1,
            "matched_count": {
                "$first": {
                    "$map": {
                        "input": {
                            "$filter": {
                                "input": "$characters",
                                "cond": {"$eq": ["$$this.id", character_id]},
                            }
                        },
                        "as": "m",
                        "in": "$$m.count",
                    }
                }
            },
        }},
        {"$match": {"matched_count": {"$gt": 0}}},
        {"$sort": {"matched_count": -1}},
        {"$limit": limit},
    ]
    rows = await users.aggregate(pipeline).to_list(limit)
    return [
        {
            "user_id": r["id"],
            "first_name": (clean_username(r.get("first_name"), r.get("id"))
                           or clean_username(
                               r.get("username"), r.get("id"))
                           or "Unknown"),
            "count": r["matched_count"],
        }
        for r in rows
    ]


async def spin_odds() -> list[dict]:
    """Effective odds based on bot's RARITY_WEIGHTS limited to rarities that exist."""
    dist = await rarity_distribution()
    available = {r: w for r, w in RARITY_WEIGHTS.items() if dist.get(r)}
    total_w = sum(available.values()) or 1
    out = []
    for r in sorted(RARITY_MAP.keys()):
        d = rarity_display(r)
        entry = {
            **d,
            "count_in_game": dist.get(r, 0),
        }
        if r in available:
            entry["chance_percent"] = round(available[r] / total_w * 100, 2)
            entry["weight"] = available[r]
        else:
            entry["chance_percent"] = 0.0
            entry["weight"] = 0
        out.append(entry)
    return out
