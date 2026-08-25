from fastapi import APIRouter, Depends

from backend.app.auth import TgUser, get_current_user
from backend.app.config import settings
from backend.app.constants import SPIN_OUTCOME_WEIGHTS, RARITY_MAP
from backend.app.services import coins
from backend.app.services.characters import spin_odds
from backend.app.services.spin import spin

router = APIRouter(prefix="/spin", tags=["spin"])


@router.get("/info")
async def info(tg: TgUser = Depends(get_current_user)):
    balance = await coins.get_balance(tg.id)
    total = sum(SPIN_OUTCOME_WEIGHTS.values())
    LABELS = {"common":"🔵 COMMON","rare":"🟠 RARE","legendary":"🟡 LEGENDARY","mythic":"💠 MYTHIC",
              "astral":"🌌 ASTRAL","seraphic":"🪽 SERAPHIC","coins_50":"🪙 +50 COINS",
              "coins_100":"🪙 +100 COINS","coins_200":"🪙 +200 COINS"}
    rewards = [
        {"type": k, "label": LABELS[k], "chance_percent": round(v * 100 / total, 1)}
        for k, v in SPIN_OUTCOME_WEIGHTS.items()
    ]
    return {
        "cost": settings.SPIN_COST,
        "balance": balance,
        "odds": await spin_odds(),
        "rewards": rewards,
        "can_afford": balance >= settings.SPIN_COST,
    }


@router.post("")
async def do_spin(tg: TgUser = Depends(get_current_user)):
    return await spin(tg)
