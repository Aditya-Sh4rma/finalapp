import asyncio

from fastapi import APIRouter, Depends, Query

from backend.app.auth import TgUser, get_current_user
from backend.app.routers.common import page_params
from backend.app.services import profile_view, social
from backend.app.services.harem import build_harem_cards
from backend.app.utils import ApiError
from backend.app.db import follows, miniapp_users, users

router = APIRouter(prefix="/users", tags=["users"])


@router.get("/{user_id}")
async def user_profile(
    user_id: int,
    tg: TgUser = Depends(get_current_user),
):
    profile = await profile_view.public_profile(user_id, tg.id)
    if not profile:
        raise ApiError(404, "USER_NOT_FOUND", "User not found")
    return profile


@router.get("/{user_id}/collection")
async def user_collection(
    user_id: int,
    page: int = Query(1),
    limit: int = Query(12, le=60),
    sort: str = Query("recent"),
    tg: TgUser = Depends(get_current_user),
):
    """Public collection for a Mini-App or bot player."""
    mini_doc, bot_doc = await asyncio.gather(
        miniapp_users.find_one({"telegram_id": user_id}, {"_id": 1}),
        users.find_one({"id": user_id}, {"_id": 1}),
    )
    if not mini_doc and not bot_doc:
        raise ApiError(404, "USER_NOT_FOUND", "User not found")

    page, limit = page_params(page, limit)
    return await build_harem_cards(
        user_id, sort=sort, page=page, limit=limit)


async def _relationship_list(
    user_id: int,
    viewer_id: int,
    *,
    followers: bool,
    page: int,
    limit: int,
):
    target = await miniapp_users.find_one(
        {"telegram_id": user_id}, {"telegram_id": 1})
    if not target:
        raise ApiError(404, "USER_NOT_FOUND", "User not found")

    page, limit = page_params(page, limit)
    flt = {"following_id": user_id} if followers else {"follower_id": user_id}
    total = await follows.count_documents(flt)
    cursor = (
        follows.find(flt, {"follower_id": 1, "following_id": 1})
        .sort("created_at", -1)
        .skip((page - 1) * limit)
        .limit(limit)
    )
    ids = []
    async for row in cursor:
        ids.append(row["follower_id"] if followers else row["following_id"])

    cards = await profile_view.profile_card_map(ids)
    viewer_following = await social.following_map(viewer_id, ids)
    items = []
    for uid in ids:
        card = cards.get(uid)
        if not card:
            continue
        card["is_following"] = viewer_following.get(uid, False)
        card["is_self"] = uid == viewer_id
        items.append(card)
    return {
        "items": items,
        "total": int(total),
        "page": page,
        "limit": limit,
    }


@router.get("/{user_id}/followers")
async def followers(
    user_id: int,
    page: int = Query(1),
    limit: int = Query(50, le=100),
    tg: TgUser = Depends(get_current_user),
):
    return await _relationship_list(
        user_id, tg.id, followers=True, page=page, limit=limit)


@router.get("/{user_id}/following")
async def following(
    user_id: int,
    page: int = Query(1),
    limit: int = Query(50, le=100),
    tg: TgUser = Depends(get_current_user),
):
    return await _relationship_list(
        user_id, tg.id, followers=False, page=page, limit=limit)


@router.post("/{user_id}/follow")
async def follow_user(user_id: int, tg: TgUser = Depends(get_current_user)):
    return await social.follow(tg.id, user_id)


@router.delete("/{user_id}/follow")
async def unfollow_user(user_id: int, tg: TgUser = Depends(get_current_user)):
    return await social.unfollow(tg.id, user_id)


@router.post("/{user_id}/rep")
async def give_rep(user_id: int, tg: TgUser = Depends(get_current_user)):
    return await social.give_rep(tg.id, user_id)


@router.delete("/{user_id}/rep")
async def remove_rep(user_id: int, tg: TgUser = Depends(get_current_user)):
    return await social.remove_rep(tg.id, user_id)
