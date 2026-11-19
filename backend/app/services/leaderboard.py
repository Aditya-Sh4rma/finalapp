from backend.app.db import users
from backend.app.utils import clean_username


def _row_name(row: dict) -> str:
    uid = row.get("id")
    return (clean_username(row.get("first_name"), uid)
            or (f"Player {uid}" if uid else "Unknown"))


async def _my_rank(category: str, me_id: int):
    score_key = "coins" if category == "coins" else "character_count"
    me = await users.find_one({"id": me_id}, {score_key: 1})
    if not me:
        return None
    my_score = int(me.get(score_key) or 0)
    if my_score <= 0:
        return None
    better = await users.count_documents({score_key: {"$gt": my_score}})
    return better + 1


async def leaderboard(category: str, me_id: int, limit: int = 50,
                      page: int = 1):
    limit = min(max(int(limit), 1), 100)
    page = max(int(page), 1)
    skip = (page - 1) * limit

    if category == "coins":
        flt = {"coins": {"$gt": 0}}
        proj = {"id": 1, "first_name": 1, "username": 1, "coins": 1}
        sort_key = "coins"
        rows = [r async for r in users.find(flt, proj)
                .sort(sort_key, -1).skip(skip).limit(limit + 1)]
        total = await users.count_documents(flt)
        entries = [{
            "rank": skip + i + 1,
            "user_id": r["id"],
            "name": _row_name(r),
            "score": int(r.get("coins") or 0),
        } for i, r in enumerate(rows[:limit])]
    elif category == "characters":
        flt = {"character_count": {"$gt": 0}}
        proj = {"id": 1, "first_name": 1, "username": 1, "character_count": 1}
        sort_key = "character_count"
        rows = [r async for r in users.find(flt, proj)
                .sort(sort_key, -1).skip(skip).limit(limit + 1)]
        total = await users.count_documents(flt)
        entries = [{
            "rank": skip + i + 1,
            "user_id": r["id"],
            "name": _row_name(r),
            "score": int(r.get("character_count") or 0),
        } for i, r in enumerate(rows[:limit])]
    else:
        raise ValueError("unknown category")

    has_more = len(rows) > limit

    from backend.app.services.profile_view import profile_card_map

    cards = await profile_card_map([e["user_id"] for e in entries])
    for e in entries:
        card = cards.get(e["user_id"])
        if card:
            e["name"] = card["name"]
            e["display_name"] = card["display_name"]
            e["photo_url"] = card["photo_url"]
            e["avatar_source"] = card["avatar_source"]
            e["badge"] = card.get("badge")
        else:
            e["photo_url"] = None
            e["badge"] = None

    my_rank = await _my_rank(category, me_id)
    return {
        "category": category,
        "entries": entries,
        "my_rank": my_rank,
        "total": total,
        "page": page,
        "has_more": has_more,
    }


def valid_categories() -> list[str]:
    return ["coins", "characters"]
