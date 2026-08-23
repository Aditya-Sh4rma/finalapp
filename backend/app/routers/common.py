from fastapi import Depends, HTTPException, Request

from backend.app.auth import TgUser, get_current_user
from backend.app.utils import ApiError


async def api_error_handler(request: Request, exc: ApiError):
    return HTTPException(status_code=exc.status_code, detail=exc.detail)


def page_params(page: int = 1, limit: int = 20, max_limit: int = 50):
    page = max(1, page)
    limit = min(max_limit, max(1, limit))
    return page, limit


__all__ = ["get_current_user", "TgUser", "page_params", "ApiError"]
