from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict

from backend.app.auth import TgUser, get_current_user
from backend.app.constants import SPIN_OUTCOME_WEIGHTS
from backend.app.services import spin_daily
from backend.app.services.characters import spin_odds
from backend.app.services.miniapp_users import ensure_user

router = APIRouter(prefix="/spin", tags=["spin"])

LABELS = {
    "common": "🟢 COMMON", "rare": "🟠 RARE", "legendary": "🟡 LEGENDARY",
    "mythic": "💠 MYTHIC", "astral": "🌌 ASTRAL",
    "seraphic": "🪽 SERAPHIC", "coins_50": "+50 COINS",
    "coins_100": "+100 COINS", "coins_200": "+200 COINS",
}


async def _payload(tg: TgUser) -> dict:
    await ensure_user(tg)
    out = await spin_daily.state(tg.id)
    total = sum(SPIN_OUTCOME_WEIGHTS.values())
    out["odds"] = await spin_odds()
    out["rewards"] = [
        {"type": k, "label": LABELS[k],
         "chance_percent": round(v * 100 / total, 1)}
        for k, v in SPIN_OUTCOME_WEIGHTS.items()
    ]
    out["paid_costs"] = list(spin_daily.PAID_COSTS)
    return out


@router.get("/info")
async def info(tg: TgUser = Depends(get_current_user)):
    return await _payload(tg)


@router.get("/state")
async def state(tg: TgUser = Depends(get_current_user)):
    # Lobby/refresh callers only need the daily spin flags. Avoid the rarity
    # aggregation that /info performs for the odds display.
    await ensure_user(tg)
    return await spin_daily.state(tg.id)


@router.post("/free")
async def free_spin(tg: TgUser = Depends(get_current_user)):
    await ensure_user(tg)
    return await spin_daily.claim_free(tg)


@router.post("/star")
async def paid_spin(tg: TgUser = Depends(get_current_user)):
    await ensure_user(tg)
    return await spin_daily.claim_paid(tg)


class AdTokenBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    token: str = ""


@router.post("/ad/start")
async def ad_start(tg: TgUser = Depends(get_current_user)):
    await ensure_user(tg)
    return await spin_daily.start_ad(tg)


@router.post("/ad/claim")
async def ad_claim(body: AdTokenBody,
                   tg: TgUser = Depends(get_current_user)):
    await ensure_user(tg)
    return await spin_daily.claim_ad(tg, body.token)


@router.post("")
async def legacy_spin(tg: TgUser = Depends(get_current_user)):
    """Old clients now receive today's free spin, never a coin-paid spin."""
    await ensure_user(tg)
    return await spin_daily.claim_free(tg)
