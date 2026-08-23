from fastapi import APIRouter, Depends, Query

from backend.app.auth import TgUser, get_current_user
from backend.app.services.leaderboard import leaderboard, valid_categories

router = APIRouter(prefix="/leaderboard", tags=["leaderboard"])


@router.get("")
async def get_leaderboard(
    category: str = Query("coins"),
    limit: int = Query(50, le=100),
    tg: TgUser = Depends(get_current_user),
):
    if category not in valid_categories():
        from backend.app.utils import ApiError

        raise ApiError(400, "BAD_CATEGORY",
                       f"Category must be one of {valid_categories()}")
    return await leaderboard(category, tg.id, min(limit, 100))
