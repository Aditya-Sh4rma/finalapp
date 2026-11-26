import random

from backend.app.config import settings
from backend.app.constants import SPIN_COIN_REWARDS, SPIN_OUTCOME_WEIGHTS
from backend.app.db import characters, miniapp_users
from backend.app.services import coins
from backend.app.services.characters import rarity_distribution, serialize_character
from backend.app.services.ownership import grant_copy, owned_count
from backend.app.utils import ApiError, utcnow

RARITY_OF = {"common": 1, "rare": 2, "legendary": 3, "mythic": 4, "astral": 5, "seraphic": 6}


async def grant_spin_reward(tg_user) -> dict:
    """Grant one spin reward. Entitlement/payment is handled by spin_daily."""
    outcome = random.choices(
        list(SPIN_OUTCOME_WEIGHTS.keys()),
        weights=list(SPIN_OUTCOME_WEIGHTS.values()), k=1,
    )[0]

    if outcome in SPIN_COIN_REWARDS:
        result = await _coin_reward(tg_user, outcome)
    else:
        result = await _character_reward(tg_user, RARITY_OF[outcome])

    await miniapp_users.update_one(
        {"telegram_id": tg_user.id},
        {"$inc": {"spin_count": 1}, "$set": {"last_spin_at": utcnow()}},
        upsert=True,
    )
    return result


async def spin(tg_user) -> dict:
    """Backwards-compatible free reward grant (no coin debit)."""
    return await grant_spin_reward(tg_user)


async def _character_reward(tg_user, rarity: int) -> dict:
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
        raise ApiError(503, "SPIN_RETRY", "Spin failed. Try again.")

    await grant_copy(tg_user.id, picked["id"], touch_catch_streak=True)
    balance_after = await coins.get_balance(tg_user.id)
    return {
        "kind": "character",
        "outcome": {v: k for k, v in RARITY_OF.items()}[rarity],
        "character": serialize_character(picked),
        "is_new_character": await _is_unique_for_user(tg_user.id, picked["id"]),
        "balance_after": balance_after,
    }


async def _coin_reward(tg_user, outcome: str) -> dict:
    amount = SPIN_COIN_REWARDS[outcome]
    await coins.credit(tg_user.id, amount, "spin", source="spin_reward")
    balance_after = await coins.get_balance(tg_user.id)
    return {
        "kind": "coins",
        "outcome": outcome,
        "coins": amount,
        "balance_after": balance_after,
    }


async def _is_unique_for_user(user_id: int, character_id: int) -> bool:
    count = await owned_count(user_id, character_id)
    return count == 1
