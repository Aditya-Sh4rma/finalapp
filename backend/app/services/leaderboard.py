from backend.app.config import settings
from backend.app.db import users, miniapp_users


async def _photo_map(user_ids: list[int]) -> dict[int, str]:
    """Telegram profile photos captured from the Mini App session — the same
    source Global Chat uses (public t.me CDN URLs, no credentials)."""
    if not user_ids:
        return {}
    cur = miniapp_users.find(
        {"telegram_id": {"$in": user_ids}, "miniapp_photo_url": {"$nin": [None, ""]}},
        {"telegram_id": 1, "miniapp_photo_url": 1},
    )
    return {r["telegram_id"]: r["miniapp_photo_url"] async for r in cur}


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
    else:
        raise ValueError("unknown category")

    photos = await _photo_map([e["user_id"] for e in entries])
    for e in entries:
        e["photo_url"] = photos.get(e["user_id"])

    my_rank = None
    for e in entries:
        if e["user_id"] == me_id:
            my_rank = e["rank"]
    return {"category": category, "entries": entries, "my_rank": my_rank}


def valid_categories() -> list[str]:
    return ["coins", "characters"]
