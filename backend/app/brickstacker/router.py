"""Brick Stacker HTTP API.

Reuses shared auth, coin service, and config. Game state lives entirely
on the client (Canvas). Server validates sessions and awards coins.
"""
import logging
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from backend.app.auth import TgUser, get_current_user
from backend.app.config import settings
from backend.app.db import brickstacker_sessions, brickstacker_scores
from backend.app.services import coins
from backend.app.utils import ApiError, utcnow

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/brickstacker", tags=["brickstacker"])

CHARGE_TX = "brickstacker"
REFUND_TX = "brickstacker_refund"
TOKEN_TTL_SECONDS = 300  # 5 minutes


class StartResponse(BaseModel):
    token: str
    balance: int


class ResultRequest(BaseModel):
    token: str
    height: int
    score: int


class ResultResponse(BaseModel):
    coins_won: int
    balance_after: int
    best_height: int
    is_new_best: bool


@router.get("/config")
async def config(tg: TgUser = Depends(get_current_user)):
    balance = await coins.get_balance(tg.id)
    best = await _get_best(tg.id)
    return {
        "cost": settings.BRICK_STACKER_COST,
        "balance": balance,
        "best_height": best["height"] if best else 0,
        "best_score": best["score"] if best else 0,
        "reward_tiers": [
            {"min": lo, "max": hi, "coins": c}
            for lo, hi, c in settings.BRICK_STACKER_REWARD_TIERS
        ],
    }


@router.post("/start", response_model=StartResponse)
async def start_game(tg: TgUser = Depends(get_current_user)):
    # Check for active session
    active = await brickstacker_sessions.find_one({
        "user_id": tg.id, "used": False,
        "created_at": {"$gte": utcnow() - timedelta(seconds=TOKEN_TTL_SECONDS)},
    })
    if active:
        # Reuse existing valid session
        return StartResponse(token=active["token"], balance=await coins.get_balance(tg.id))

    # Debit entry fee
    try:
        balance = await coins.debit(
            tg.id, settings.BRICK_STACKER_COST, CHARGE_TX,
            source="brickstacker_start",
        )
    except ApiError:
        raise ApiError(402, "INSUFFICIENT_COINS",
                       f"Not enough coins (need {settings.BRICK_STACKER_COST})")

    token = uuid.uuid4().hex
    await brickstacker_sessions.insert_one({
        "token": token,
        "user_id": tg.id,
        "used": False,
        "created_at": utcnow(),
    })

    return StartResponse(token=token, balance=balance)


@router.post("/result", response_model=ResultResponse)
async def submit_result(req: ResultRequest, tg: TgUser = Depends(get_current_user)):
    # Validate token
    session = await brickstacker_sessions.find_one({
        "token": req.token,
        "user_id": tg.id,
    })
    if not session:
        raise ApiError(400, "INVALID_TOKEN", "Invalid or expired game session")
    if session["used"]:
        raise ApiError(409, "ALREADY_CLAIMED", "Reward already claimed for this session")

    # Validate result
    from backend.app.brickstacker.engine import validate_result, calculate_reward
    if not validate_result(req.height, req.score):
        raise ApiError(400, "INVALID_RESULT", "Invalid game result")

    # Mark token used
    await brickstacker_sessions.update_one(
        {"token": req.token},
        {"$set": {"used": True}},
    )

    # Calculate and credit reward
    reward = calculate_reward(req.height)
    balance = await coins.credit(
        tg.id, reward, CHARGE_TX,
        source=f"brickstacker_h{req.height}",
    )

    # Update high score
    best = await _get_best(tg.id)
    is_new = not best or req.height > best["height"]
    if is_new:
        await brickstacker_scores.update_one(
            {"user_id": tg.id},
            {"$set": {
                "height": req.height,
                "score": req.score,
                "coins_won": reward,
                "created_at": utcnow(),
            }},
            upsert=True,
        )

    return ResultResponse(
        coins_won=reward,
        balance_after=balance,
        best_height=req.height if is_new else best["height"],
        is_new_best=is_new,
    )


@router.get("/highscore")
async def highscore(tg: TgUser = Depends(get_current_user)):
    best = await _get_best(tg.id)
    return {
        "height": best["height"] if best else 0,
        "score": best["score"] if best else 0,
        "coins_won": best["coins_won"] if best else 0,
    }


async def _get_best(user_id: int) -> dict | None:
    return await brickstacker_scores.find_one(
        {"user_id": user_id},
        {"_id": 0, "height": 1, "score": 1, "coins_won": 1},
    )
