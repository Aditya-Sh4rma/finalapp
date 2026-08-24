import math
import random

from backend.app.config import settings
from backend.app.constants import RARITY_WEIGHTS
from backend.app.db import characters, miniapp_users
from backend.app.services import coins
from backend.app.services.characters import rarity_distribution, serialize_character
from backend.app.services.ownership import grant_copy
from backend.app.utils import ApiError, utcnow


async def spin(tg_user) -> dict:
    """Server-decided spin. Deducts coins, picks weighted rarity, grants copy."""
    balance_before = await coins.debit(
        tg_user.id, settings.SPIN_COST, "spin", source="spin"
    )

    dist = await rarity_distribution()
    available = {r: w for r, w in RARITY_WEIGHTS.items() if dist.get(r)}
    if not available:
        await coins.credit(tg_user.id, settings.SPIN_COST, "refund", source="spin_no_characters")
        raise ApiError(503, "NO_CHARACTERS", "No characters available to spin")

    rarities = list(available.keys())
    weights = [available[r] for r in rarities]
    picked_rarity = random.choices(rarities, weights=weights, k=1)[0]

    picked = None
    async for doc in characters.aggregate(
        [{"$match": {"rarity": picked_rarity}}, {"$sample": {"size": 1}}]
    ):
        picked = doc
        break
    if not picked:
        await coins.credit(tg_user.id, settings.SPIN_COST, "refund", source="spin_retry")
        raise ApiError(503, "SPIN_RETRY", "Spin failed, coins refunded")

    await grant_copy(tg_user.id, picked["id"], touch_catch_streak=True)
    await miniapp_users.update_one(
        {"telegram_id": tg_user.id},
        {"$inc": {"spin_count": 1}, "$set": {"last_spin_at": utcnow()}},
        upsert=True,
    )

    balance_after = await coins.get_balance(tg_user.id)
    return {
        "character": serialize_character(picked),
        "balance_after": balance_after,
        "balance_before": balance_before + settings.SPIN_COST,
        "cost": settings.SPIN_COST,
        "is_new_character": await _is_unique_for_user(tg_user.id, picked["id"]),
    }


async def _is_unique_for_user(user_id: int, character_id: int) -> bool:
    doc = await miniapp_users.find_one(
        {"id": user_id, "characters.id": character_id},
        {"characters": {"$elemMatch": {"id": character_id}}},
    )
    count = doc["characters"][0]["count"] if doc and doc.get("characters") else 0
    return count == 1
