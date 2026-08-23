from fastapi import APIRouter, Depends

from backend.app.auth import TgUser, get_current_user
from backend.app.config import settings
from backend.app.services import coins
from backend.app.services.characters import spin_odds
from backend.app.services.spin import spin

router = APIRouter(prefix="/spin", tags=["spin"])


@router.get("/info")
async def info(tg: TgUser = Depends(get_current_user)):
    balance = await coins.get_balance(tg.id)
    return {
        "cost": settings.SPIN_COST,
        "balance": balance,
        "odds": await spin_odds(),
        "can_afford": balance >= settings.SPIN_COST,
    }


@router.post("")
async def do_spin(tg: TgUser = Depends(get_current_user)):
    return await spin(tg)
