from backend.app.config import settings
from backend.app.db import users


async def leaderboard(category: str, me_id: int, limit: int = 50):
    if category == "coins":
        flt = {"coins": {"$gt": 0}}
        proj = {"id": 1, "first_name": 1, "username": 1, "coins": 1}
        sort_key = "coins"
        rows = [r async for r in users.find(flt, proj).sort(sort_key, -1).limit(limit)]
        entries = [{
            "rank": i + 1,
            "user_id": r["id"],
            "name": r.get("first_name") or r.get("username") or "Unknown",
            "score": int(r.get("coins") or 0),
        } for i, r in enumerate(rows)]
    elif category == "characters":
        flt = {"character_count": {"$gt": 0}}
        proj = {"id": 1, "first_name": 1, "username": 1, "character_count": 1}
        rows = [r async for r in users.find(flt, proj).sort("character_count", -1).limit(limit)]
        entries = [{
            "rank": i + 1,
            "user_id": r["id"],
            "name": r.get("first_name") or r.get("username") or "Unknown",
            "score": int(r.get("character_count") or 0),
        } for i, r in enumerate(rows)]
    elif category == "spins":
        flt = {"spin_count": {"$gt": 0}}
        proj = {"id": 1, "first_name": 1, "username": 1, "spin_count": 1}
        rows = [r async for r in users.find(flt, proj).sort("spin_count", -1).limit(limit)]
        entries = [{
            "rank": i + 1,
            "user_id": r["id"],
            "name": r.get("first_name") or r.get("username") or "Unknown",
            "score": int(r.get("spin_count") or 0),
        } for i, r in enumerate(rows)]
    elif category == "value":
        entries = await _value_leaderboard(me_id, limit)
    else:
        raise ValueError("unknown category")

    my_rank = None
    for e in entries:
        if e["user_id"] == me_id:
            my_rank = e["rank"]
    return {"category": category, "entries": entries, "my_rank": my_rank}


async def _value_leaderboard(me_id: int, limit: int) -> list[dict]:
    values = settings.SELL_VALUES
    ev_mult = settings.EVENT_SELL_MULTIPLIER

    def branch(rarity_idx: int) -> dict:
        val = values[rarity_idx] if rarity_idx < len(values) else values[0]
        return {
            "case": {"$eq": ["$ch.rarity", rarity_idx + 1]},
            "then": {"$multiply": [
                val,
                {"$cond": [{"$gt": ["$ch.event", None]}, ev_mult, 1]},
            ]},
        }

    # Event multiplier included; matches coins.sell_value logic.
    pipeline = [
        {"$match": {"characters.0": {"$exists": True}}},
        {"$project": {"id": 1, "first_name": 1, "username": 1, "characters": 1}},
        {"$unwind": "$characters"},
        {"$lookup": {
            "from": "anime_characters_lol",
            "localField": "characters.id",
            "foreignField": "id",
            "as": "chd",
        }},
        {"$addFields": {
            "ch": {"$arrayElemAt": ["$chd", 0]},
        }},
        {"$addFields": {
            "line_value": {
                "$multiply": [
                    "$characters.count",
                    {
                        "$switch": {
                            "branches": [branch(i) for i in range(6)],
                            "default": 0,
                        }
                    },
                ]
            },
        }},
        {"$group": {
            "_id": "$id",
            "name": {"$first": {"$ifNull": ["$first_name", "$username"]}},
            "total": {"$sum": "$line_value"},
        }},
        {"$match": {"total": {"$gt": 0}}},
        {"$sort": {"total": -1}},
        {"$limit": limit},
        {"$project": {"_id": 0, "user_id": "$_id", "name": {"$ifNull": ["$name", "Unknown"]}, "score": {"$toInt": "$total"}}},
    ]
    from backend.app.db import db as _db

    rows = await _db["user_collection_lmaoooo"].aggregate(pipeline).to_list(limit)
    return [{"rank": i + 1, **r} for i, r in enumerate(rows)]


def valid_categories() -> list[str]:
    return ["coins", "characters", "value", "spins"]
