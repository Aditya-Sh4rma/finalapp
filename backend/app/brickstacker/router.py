import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from pymongo import ReturnDocument

from backend.app.auth import TgUser, get_current_user
from backend.app.brickstacker.engine import calculate_reward, validate_result
from backend.app.config import settings
from backend.app.db import brickstacker_sessions, brickstacker_scores
from backend.app.services import coins
from backend.app.utils import ApiError, utcnow

router = APIRouter(prefix="/brickstacker", tags=["brickstacker"])

CHARGE_TX = "brickstacker"
START_REUSE_SECONDS = 300
SESSION_MAX_AGE_SECONDS = 600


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
    capped: bool = False


@router.get("/config")
async def config(tg: TgUser = Depends(get_current_user)):
    balance = await coins.get_balance(tg.id)
    best = await _get_best(tg.id)
    return {
        "cost": settings.BRICK_STACKER_COST,
        "coins_per_brick": settings.BRICK_STACKER_COINS_PER_BRICK,
        "balance": balance,
        "best_height": best["height"] if best else 0,
        "best_score": best["score"] if best else 0,
    }


@router.post("/start", response_model=StartResponse)
async def start_game(tg: TgUser = Depends(get_current_user)):
    active = await brickstacker_sessions.find_one({
        "user_id": tg.id,
        "used": False,
        "created_at": {"$gte": utcnow() - timedelta(seconds=START_REUSE_SECONDS)},
    })
    if active:
        return StartResponse(token=active["token"], balance=await coins.get_balance(tg.id))

    now = utcnow()
    cooldown = max(0.0, settings.BRICK_STACKER_START_COOLDOWN_SECONDS)
    if cooldown > 0:
        recent = await brickstacker_sessions.find_one({
            "user_id": tg.id,
            "created_at": {"$gte": now - timedelta(seconds=cooldown)},
        })
        if recent:
            raise ApiError(
                429, "COOLDOWN",
                f"Wait {cooldown:g} seconds before starting another game")

    cost = settings.BRICK_STACKER_COST
    if cost > 0:
        try:
            balance = await coins.debit(
                tg.id, cost, CHARGE_TX,
                source="brickstacker_start",
            )
        except ApiError:
            raise ApiError(402, "INSUFFICIENT_COINS",
                           f"Not enough coins (need {cost})")
    else:
        balance = await coins.get_balance(tg.id)

    token = uuid.uuid4().hex
    await brickstacker_sessions.insert_one({
        "token": token,
        "user_id": tg.id,
        "used": False,
        "started_at": now,
        "created_at": now,
    })

    return StartResponse(token=token, balance=balance)


@router.post("/result", response_model=ResultResponse)
async def submit_result(req: ResultRequest, tg: TgUser = Depends(get_current_user)):
    now = utcnow()
    session = await brickstacker_sessions.find_one_and_update(
        {
            "token": req.token,
            "user_id": tg.id,
            "used": False,
            "created_at": {"$gte": now - timedelta(seconds=SESSION_MAX_AGE_SECONDS)},
        },
        {"$set": {"used": True}},
    )
    if not session:
        existing = await brickstacker_sessions.find_one({
            "token": req.token,
            "user_id": tg.id,
        })
        if existing and existing.get("used"):
            raise ApiError(409, "ALREADY_CLAIMED", "Reward already claimed for this session")
        raise ApiError(400, "INVALID_TOKEN", "Invalid or expired game session")

    started = session.get("started_at") or session.get("created_at")
    elapsed = max(0.0, (now - started).total_seconds()) if started else 0.0
    ok, reason = validate_result(req.height, req.score, elapsed)
    if not ok:
        raise ApiError(400, "INVALID_RESULT", f"Invalid game result: {reason}")

    calculated = calculate_reward(req.height)
    reward = await _reserve_daily_reward(tg.id, calculated)
    capped = reward < calculated

    if reward > 0:
        balance = await coins.credit(
            tg.id, reward, CHARGE_TX,
            source=f"brickstacker_h{req.height}",
        )
    else:
        balance = await coins.get_balance(tg.id)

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
        capped=capped,
    )


async def _reserve_daily_reward(user_id: int, amount: int) -> int:
    """Atomically reserve today's reward, capped by BRICK_STACKER_DAILY_CAP."""
    if amount <= 0:
        return 0
    cap = settings.BRICK_STACKER_DAILY_CAP
    if cap <= 0:
        return amount

    today = utcnow().date().isoformat()
    pipeline = [
        {"$set": {
            "daily_reward_before": {
                "$cond": [
                    {"$eq": ["$daily_reward_date", today]},
                    {"$ifNull": ["$daily_reward_earned", 0]},
                    0,
                ]
            },
        }},
        {"$set": {
            "daily_reward_date": today,
            "daily_reward_earned": {
                "$min": [cap, {"$add": ["$daily_reward_before", amount]}]},
        }},
        {"$set": {
            "daily_reward_granted": {
                "$subtract": ["$daily_reward_earned", "$daily_reward_before"]},
        }},
        {"$unset": ["daily_reward_before"]},
    ]
    doc = await brickstacker_scores.find_one_and_update(
        {"user_id": user_id},
        pipeline,
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    return int((doc or {}).get("daily_reward_granted") or 0)


@router.get("/highscore")
async def highscore(tg: TgUser = Depends(get_current_user)):
    best = await _get_best(tg.id)
    return {
        "height": best["height"] if best else 0,
        "score": best["score"] if best else 0,
        "coins_won": best["coins_won"] if best else 0,
    }


async def _get_best(user_id: int) -> dict | None:
    doc = await brickstacker_scores.find_one(
        {"user_id": user_id},
        {"_id": 0, "height": 1, "score": 1, "coins_won": 1},
    )
    if not doc:
        return None
    return {
        "height": int(doc.get("height") or 0),
        "score": int(doc.get("score") or 0),
        "coins_won": int(doc.get("coins_won") or 0),
    }
