import random

from backend.app.config import settings
from backend.app.constants import SPIN_COIN_REWARDS, SPIN_OUTCOME_WEIGHTS
from backend.app.db import characters, miniapp_users
from backend.app.services import coins
from backend.app.services.characters import rarity_distribution, serialize_character
from backend.app.services.ownership import grant_copy
from backend.app.utils import ApiError, utcnow

RARITY_OF = {"common": 1, "rare": 2, "legendary": 3, "mythic": 4, "astral": 5, "seraphic": 6}


async def spin(tg_user) -> dict:
    """Server-decided spin. Atomically debits the cost, securely rolls ONE of
    the nine weighted outcomes and grants exactly it. The client never
    chooses the reward."""
    balance_before = await coins.debit(
        tg_user.id, settings.SPIN_COST, "spin", source="spin"
    )

    outcome = random.choices(
        list(SPIN_OUTCOME_WEIGHTS.keys()),
        weights=list(SPIN_OUTCOME_WEIGHTS.values()), k=1,
    )[0]

    try:
        if outcome in SPIN_COIN_REWARDS:
            result = await _coin_reward(tg_user, outcome, balance_before)
        else:
            result = await _character_reward(tg_user, RARITY_OF[outcome], balance_before)
    except ApiError:
        # stock empty for this rarity: refund exactly once
        await coins.credit(tg_user.id, settings.SPIN_COST, "refund", source="spin_retry")
        raise

    await miniapp_users.update_one(
        {"telegram_id": tg_user.id},
        {"$inc": {"spin_count": 1}, "$set": {"last_spin_at": utcnow()}},
        upsert=True,
    )
    return result


async def _character_reward(tg_user, rarity: int, balance_before: int) -> dict:
    dist = await rarity_distribution()
    if not dist.get(rarity):
        raise ApiError(503, "NO_CHARACTERS", "No characters available to spin")

    picked = None
    async for doc in characters.aggregate(
        [{"$match": {"rarity": rarity}}, {"$sample": {"size": 1}}]
    ):
        picked = doc
        break
    if not picked:
        raise ApiError(503, "SPIN_RETRY", "Spin failed, coins refunded")

    await grant_copy(tg_user.id, picked["id"], touch_catch_streak=True)
    balance_after = await coins.get_balance(tg_user.id)
    return {
        "kind": "character",
        "outcome": {v: k for k, v in RARITY_OF.items()}[rarity],
        "character": serialize_character(picked),
        "is_new_character": await _is_unique_for_user(tg_user.id, picked["id"]),
        "cost": settings.SPIN_COST,
        "balance_before": balance_before + settings.SPIN_COST,
        "balance_after": balance_after,
    }


async def _coin_reward(tg_user, outcome: str, balance_before: int) -> dict:
    amount = SPIN_COIN_REWARDS[outcome]              # 50 / 100 / 200 only
    await coins.credit(tg_user.id, amount, "spin", source="spin_reward")
    balance_after = await coins.get_balance(tg_user.id)
    return {
        "kind": "coins",
        "outcome": outcome,
        "coins": amount,
        "cost": settings.SPIN_COST,
        "balance_before": balance_before + settings.SPIN_COST,
        "balance_after": balance_after,
    }


async def _is_unique_for_user(user_id: int, character_id: int) -> bool:
    doc = await miniapp_users.find_one(
        {"id": user_id, "characters.id": character_id},
        {"characters": {"$elemMatch": {"id": character_id}}},
    )
    count = doc["characters"][0]["count"] if doc and doc.get("characters") else 0
    return count == 1
