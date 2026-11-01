import random
from datetime import timedelta

from fastapi import APIRouter, Depends
from pymongo import ReturnDocument

from backend.app.auth import TgUser, get_current_user
from backend.app.db import characters, miniapp_users
from backend.app.services import coins
from backend.app.services.characters import rarity_distribution, serialize_character
from backend.app.services.ownership import grant_copy, owned_count
from backend.app.utils import ApiError, utcnow

router = APIRouter(prefix="/streak", tags=["streak"])

IST_OFFSET = timedelta(hours=5, minutes=30)
WIFU_DAYS = {7, 14, 21, 28}
GRAND_DAY = 30
MAX_DAY = 30
OVERFLOW_REWARD = 6000

STREAK_REWARDS = {
    1: 100, 2: 150, 3: 200, 4: 250, 5: 300, 6: 350,
    7: 500, 8: 400, 9: 450, 10: 500, 11: 550, 12: 600,
    13: 650, 14: 750, 15: 800, 16: 850, 17: 900, 18: 950,
    19: 1000, 20: 1100, 21: 1250, 22: 1300, 23: 1400,
    24: 1500, 25: 1600, 26: 1700, 27: 1800, 28: 2000,
    29: 2200, 30: 3000,
}


def _ist_date(offset_days: int = 0) -> str:
    return ((utcnow() + IST_OFFSET) + timedelta(days=offset_days)).strftime("%Y-%m-%d")


def _reward_for(day: int) -> dict:
    if day > MAX_DAY:
        return {"coins": OVERFLOW_REWARD, "waifu": False, "grand": False}
    return {
        "coins": STREAK_REWARDS.get(day, 100),
        "waifu": day in WIFU_DAYS or day == GRAND_DAY,
        "grand": day == GRAND_DAY,
    }


def _calendar() -> list:
    return [
        {"day": d, **_reward_for(d)}
        for d in range(1, MAX_DAY + 1)
    ]


@router.get("/status")
async def streak_status(tg: TgUser = Depends(get_current_user)):
    doc = await miniapp_users.find_one(
        {"telegram_id": tg.id},
        {"streak_day": 1, "streak_last_date": 1},
    )
    stored_day = int((doc or {}).get("streak_day", 0) or 0)
    last = (doc or {}).get("streak_last_date")
    today = _ist_date()
    yesterday = _ist_date(-1)

    broken = False
    previous_day = 0

    if last == today:
        current = stored_day
        can_claim = False
        claim_day = max(1, stored_day)
    elif last == yesterday:
        current = stored_day
        can_claim = True
        claim_day = stored_day + 1
    else:
        current = 0
        can_claim = True
        claim_day = 1
        if stored_day > 0:
            broken = True
            previous_day = stored_day

    return {
        "current_day": current,
        "can_claim": can_claim,
        "claim_day": claim_day,
        "broken": broken,
        "previous_day": previous_day,
        "overflow_coins": OVERFLOW_REWARD,
        "max_day": MAX_DAY,
        "days": _calendar(),
    }


@router.post("/claim")
async def streak_claim(tg: TgUser = Depends(get_current_user)):
    today = _ist_date()
    yesterday = _ist_date(-1)

    doc = await miniapp_users.find_one_and_update(
        {"telegram_id": tg.id, "streak_last_date": yesterday},
        {"$set": {"streak_last_date": today}, "$inc": {"streak_day": 1}},
        return_document=ReturnDocument.AFTER,
    )
    if doc:
        day = doc.get("streak_day", 1)
    else:
        existing = await miniapp_users.find_one(
            {"telegram_id": tg.id, "streak_last_date": today})
        if existing:
            raise ApiError(409, "ALREADY_CLAIMED",
                           "Today's streak reward is already claimed")
        doc = await miniapp_users.find_one_and_update(
            {"telegram_id": tg.id, "streak_last_date": {"$ne": today}},
            {"$set": {"streak_last_date": today, "streak_day": 1}},
            return_document=ReturnDocument.AFTER,
        )
        if not doc:
            # A concurrent claim may have won the race, or the user document
            # is missing. Never credit coins without a persisted claim row.
            existing = await miniapp_users.find_one(
                {"telegram_id": tg.id, "streak_last_date": today})
            if existing:
                raise ApiError(409, "ALREADY_CLAIMED",
                               "Today's streak reward is already claimed")
            raise ApiError(409, "CLAIM_FAILED",
                           "Could not complete today's claim. Please try again.")
        day = 1

    reward = _reward_for(day)
    await coins.credit(tg.id, reward["coins"], "streak",
                       source=f"streak_day_{day}")

    waifu = None
    if reward["waifu"]:
        rarities = (3, 4, 5, 6) if reward["grand"] else (1, 2)
        dist = await rarity_distribution()
        pool = [r for r in rarities if dist.get(r)]
        if pool:
            rarity = random.choice(pool)
            picked = None
            async for c in characters.aggregate(
                [{"$match": {"rarity": rarity}}, {"$sample": {"size": 1}}]
            ):
                picked = c
                break
            if picked:
                is_new = (await owned_count(tg.id, picked["id"])) == 0
                await grant_copy(tg.id, picked["id"])
                waifu = serialize_character(picked)
                waifu["is_new_character"] = is_new

    balance = await coins.get_balance(tg.id)
    return {
        "day": day,
        "reward": reward,
        "waifu": waifu,
        "balance": balance,
    }
