from fastapi import APIRouter, Depends, Query

from backend.app.auth import TgUser, get_current_user
from backend.app.services.leaderboard import leaderboard, valid_categories

router = APIRouter(prefix="/leaderboard", tags=["leaderboard"])


@router.get("")
async def get_leaderboard(
    category: str = Query("coins"),
    limit: int = Query(50, le=100),
    page: int = Query(1, ge=1),
    tg: TgUser = Depends(get_current_user),
):
    if category not in valid_categories():
        from backend.app.utils import ApiError

        raise ApiError(400, "BAD_CATEGORY",
                       f"Category must be one of {valid_categories()}")
    # Entries already carry photo_url (Telegram session photo, same source as
    # Global Chat); the frontend falls back to initials when it is absent.
    return await leaderboard(category, tg.id, min(limit, 100), page)
