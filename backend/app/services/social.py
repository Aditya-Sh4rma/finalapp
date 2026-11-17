"""Follow and Reputation relationships between Mini App users.

Counts and percentages are always derived from the relationship collections,
never stored as mutable profile counters.
"""
import asyncio

from pymongo.errors import DuplicateKeyError

from backend.app.db import follows, miniapp_users, reps
from backend.app.utils import ApiError, utcnow


async def _require_user(user_id: int) -> dict:
    doc = await miniapp_users.find_one(
        {"telegram_id": user_id},
        {"telegram_id": 1, "display_name": 1, "first_name": 1, "username": 1},
    )
    if not doc:
        raise ApiError(404, "USER_NOT_FOUND", "User not found")
    return doc


async def is_following(follower_id: int, following_id: int) -> bool:
    if follower_id == following_id:
        return False
    doc = await follows.find_one(
        {"follower_id": follower_id, "following_id": following_id},
        {"_id": 1},
    )
    return doc is not None


async def following_map(viewer_id: int, user_ids: list[int]) -> dict[int, bool]:
    if not viewer_id or not user_ids:
        return {}
    ids = [int(x) for x in user_ids if int(x) != int(viewer_id)]
    if not ids:
        return {}
    rows = follows.find(
        {"follower_id": viewer_id, "following_id": {"$in": ids}},
        {"following_id": 1},
    )
    found = {row["following_id"] async for row in rows}
    return {uid: uid in found for uid in ids}


async def social_counts(user_id: int) -> dict:
    followers, following = await asyncio.gather(
        follows.count_documents({"following_id": user_id}),
        follows.count_documents({"follower_id": user_id}),
    )
    return {
        "followers_count": int(followers),
        "following_count": int(following),
    }


async def follow(follower_id: int, following_id: int) -> dict:
    if follower_id == following_id:
        raise ApiError(400, "SELF_FOLLOW", "You cannot follow yourself")
    await asyncio.gather(
        _require_user(follower_id),
        _require_user(following_id),
    )
    try:
        await follows.insert_one({
            "follower_id": follower_id,
            "following_id": following_id,
            "created_at": utcnow(),
        })
    except DuplicateKeyError:
        pass
    counts = await social_counts(following_id)
    return {"following": True, **counts}


async def unfollow(follower_id: int, following_id: int) -> dict:
    if follower_id == following_id:
        raise ApiError(400, "SELF_FOLLOW", "You cannot follow yourself")
    await follows.delete_one({
        "follower_id": follower_id,
        "following_id": following_id,
    })
    counts = await social_counts(following_id)
    return {"following": False, **counts}


async def reputation_percent(owner_id: int) -> float:
    total = await miniapp_users.count_documents({})
    owner = await miniapp_users.find_one(
        {"telegram_id": owner_id}, {"telegram_id": 1})
    denominator = max(0, int(total) - (1 if owner else 0))
    if denominator == 0:
        return 0.0

    givers = await reps.distinct("giver_id", {"receiver_id": owner_id})
    if not givers:
        return 0.0

    unique_givers = await miniapp_users.count_documents({
        "telegram_id": {"$in": givers, "$ne": owner_id},
    })
    numerator = min(int(unique_givers), denominator)
    value = round((numerator / denominator) * 100, 2)
    return min(100.0, max(0.0, value))


async def rep_status(owner_id: int, viewer_id: int) -> dict:
    percent = await reputation_percent(owner_id)
    if viewer_id == owner_id:
        return {
            "reputation_percent": percent,
            "rep_given": False,
            "can_give_rep": False,
        }
    given = await reps.find_one(
        {"giver_id": viewer_id, "receiver_id": owner_id},
        {"_id": 1},
    )
    return {
        "reputation_percent": percent,
        "rep_given": given is not None,
        "can_give_rep": given is None,
    }


async def give_rep(giver_id: int, receiver_id: int) -> dict:
    if giver_id == receiver_id:
        raise ApiError(400, "SELF_REP", "You cannot give Rep to yourself")
    await asyncio.gather(
        _require_user(giver_id),
        _require_user(receiver_id),
    )

    inserted = False
    try:
        result = await reps.insert_one({
            "giver_id": giver_id,
            "receiver_id": receiver_id,
            "created_at": utcnow(),
        })
        inserted = result.inserted_id is not None
    except DuplicateKeyError:
        inserted = False

    percent = await reputation_percent(receiver_id)
    return {
        "ok": True,
        "already_given": not inserted,
        "rep_given": True,
        "reputation_percent": percent,
    }


async def remove_rep(giver_id: int, receiver_id: int) -> dict:
    if giver_id == receiver_id:
        raise ApiError(400, "SELF_REP", "You cannot remove Rep from yourself")
    await asyncio.gather(
        _require_user(giver_id),
        _require_user(receiver_id),
    )
    result = await reps.delete_one({
        "giver_id": giver_id,
        "receiver_id": receiver_id,
    })
    percent = await reputation_percent(receiver_id)
    return {
        "ok": True,
        "removed": result.deleted_count > 0,
        "rep_given": False,
        "reputation_percent": percent,
    }
