from motor.motor_asyncio import AsyncIOMotorClientSession

from backend.app.db import users
from backend.app.utils import utcnow


async def owned_count(user_id: int, character_id: int) -> int:
    doc = await users.find_one(
        {"id": user_id, "characters.id": character_id},
        {"characters": {"$elemMatch": {"id": character_id}}},
    )
    if not doc or not doc.get("characters"):
        return 0
    return doc["characters"][0].get("count", 0)


async def grant_copy(
    user_id: int,
    character_id: int,
    touch_catch_streak: bool = False,
    session: AsyncIOMotorClientSession = None,
) -> None:
    """Mirror of the existing bot's grant_character_to_user logic."""
    update = {
        "$inc": {"characters.$.count": 1, "character_count": 1},
        "$set": {},
    }
    if touch_catch_streak:
        update["$set"].update(await compute_streak_update(user_id))

    res = await users.update_one(
        {"id": user_id, "characters.id": character_id},
        update,
        session=session,
    )
    if res.matched_count == 0:
        push = {
            "$push": {"characters": {"id": character_id, "count": 1}},
            "$inc": {"character_count": 1},
        }
        if update["$set"]:
            push["$set"] = update["$set"]
        await users.update_one({"id": user_id}, push, upsert=True, session=session)


async def remove_copies(
    user_id: int,
    character_id: int,
    quantity: int = 1,
    session: AsyncIOMotorClientSession = None,
) -> bool:
    """Atomically decrement `quantity` copies; returns False if not enough."""
    res = await users.update_one(
        {
            "id": user_id,
            "characters": {"$elemMatch": {"id": character_id, "count": {"$gte": quantity}}},
        },
        {
            "$inc": {"characters.$.count": -quantity, "character_count": -quantity},
            "$set": {"updated_at": utcnow()},
        },
        session=session,
    )
    if res.matched_count == 0:
        return False
    await users.update_one(
        {"id": user_id},
        {"$pull": {"characters": {"id": character_id, "count": {"$lte": 0}}}},
        session=session,
    )
    return True


async def compute_streak_update(user_id: int) -> dict:
    """Same rules as the bot's _compute_streak_update."""
    from datetime import date

    today = utcnow().date()
    doc = await users.find_one({"id": user_id}, {"last_catch_date": 1, "streak_count": 1})
    last_raw = doc.get("last_catch_date") if doc else None
    last_date = None
    if last_raw:
        try:
            if isinstance(last_raw, str):
                last_date = date.fromisoformat(last_raw[:10])
            elif isinstance(last_raw, datetime):
                last_date = last_raw.date()
        except ValueError:
            last_date = None
    current = (doc.get("streak_count") or 0) if doc else 0

    if last_date == today:
        return {}
    if last_date is not None and (today - last_date).days == 1:
        new_streak = current + 1
    else:
        new_streak = 1
    return {"last_catch_date": today.isoformat(), "streak_count": new_streak}
