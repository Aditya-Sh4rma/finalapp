from backend.app.db import users
from backend.app.utils import clean_username


def _row_name(row: dict) -> str:
    uid = row.get("id")
    return (clean_username(row.get("first_name"), uid)
            or clean_username(row.get("username"), uid)
            or "Unknown")


async def leaderboard(category: str, me_id: int, limit: int = 50):
    if category == "coins":
        flt = {"coins": {"$gt": 0}}
        proj = {"id": 1, "first_name": 1, "username": 1, "coins": 1}
        sort_key = "coins"
        rows = [r async for r in users.find(flt, proj).sort(sort_key, -1).limit(limit)]
        entries = [{
            "rank": i + 1,
            "user_id": r["id"],
            "name": _row_name(r),
            "score": int(r.get("coins") or 0),
        } for i, r in enumerate(rows)]
    elif category == "characters":
        flt = {"character_count": {"$gt": 0}}
        proj = {"id": 1, "first_name": 1, "username": 1, "character_count": 1}
        rows = [r async for r in users.find(flt, proj).sort("character_count", -1).limit(limit)]
        entries = [{
            "rank": i + 1,
            "user_id": r["id"],
            "name": _row_name(r),
            "score": int(r.get("character_count") or 0),
        } for i, r in enumerate(rows)]
    else:
        raise ValueError("unknown category")

    from backend.app.services.profile_view import profile_card_map

    cards = await profile_card_map([e["user_id"] for e in entries])
    for e in entries:
        card = cards.get(e["user_id"])
        if card:
            e["name"] = card["name"]
            e["display_name"] = card["display_name"]
            e["photo_url"] = card["photo_url"]
            e["avatar_source"] = card["avatar_source"]
        else:
            e["photo_url"] = None

    my_rank = None
    for e in entries:
        if e["user_id"] == me_id:
            my_rank = e["rank"]
    return {"category": category, "entries": entries, "my_rank": my_rank}


def valid_categories() -> list[str]:
    return ["coins", "characters"]
