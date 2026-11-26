import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from pymongo import ReturnDocument

from backend.app.auth import TgUser, get_current_user
from backend.app.config import settings
from backend.app.db import pacman_scores, pacman_sessions
from backend.app.pacman.engine import calculate_reward, validate_result
from backend.app.services import coins
from backend.app.utils import ApiError, utcnow

router = APIRouter(prefix="/pacman", tags=["pacman"])

CHARGE_TX = "pacman"
START_REUSE_SECONDS = 300


class StartResponse(BaseModel):
    token: str
    balance: int
    cost: int


class ResultRequest(BaseModel):
    token: str
    score: int
    level: int = 1


class ResultResponse(BaseModel):
    coins_won: int
    balance_after: int
    best_score: int
    is_new_best: bool
    capped: bool = False


@router.get("/config")
async def config(tg: TgUser = Depends(get_current_user)):
    best = await _get_best(tg.id)
    return {
        "cost": settings.PACMAN_COST,
        "reward_divisor": settings.PACMAN_REWARD_DIVISOR,
        "max_reward": settings.PACMAN_MAX_REWARD,
        "daily_cap": settings.PACMAN_DAILY_CAP,
        "balance": await coins.get_balance(tg.id),
        "best_score": best["score"] if best else 0,
        "best_level": best["level"] if best else 0,
    }


@router.post("/start", response_model=StartResponse)
async def start_game(tg: TgUser = Depends(get_current_user)):
    active = await pacman_sessions.find_one({
        "user_id": tg.id,
        "used": False,
        "created_at": {"$gte": utcnow() - timedelta(seconds=START_REUSE_SECONDS)},
    })
    if active:
        return StartResponse(
            token=active["token"],
            balance=await coins.get_balance(tg.id),
            cost=settings.PACMAN_COST,
        )

    now = utcnow()
    cooldown = max(0.0, float(settings.PACMAN_START_COOLDOWN_SECONDS))
    if cooldown > 0:
        recent = await pacman_sessions.find_one({
            "user_id": tg.id,
            "created_at": {"$gte": now - timedelta(seconds=cooldown)},
        })
        if recent:
            raise ApiError(
                429, "COOLDOWN",
                f"Wait {cooldown:g} seconds before starting another game")

    cost = int(settings.PACMAN_COST)
    if cost > 0:
        try:
            balance = await coins.debit(
                tg.id, cost, CHARGE_TX, source="pacman_start")
        except ApiError:
            raise ApiError(
                402, "INSUFFICIENT_COINS",
                f"Not enough coins (need {cost})")
    else:
        balance = await coins.get_balance(tg.id)

    token = uuid.uuid4().hex
    await pacman_sessions.insert_one({
        "token": token,
        "user_id": tg.id,
        "used": False,
        "started_at": now,
        "created_at": now,
    })
    return StartResponse(token=token, balance=balance, cost=cost)


@router.post("/result", response_model=ResultResponse)
async def submit_result(req: ResultRequest,
                        tg: TgUser = Depends(get_current_user)):
    now = utcnow()
    ttl = max(60, int(settings.PACMAN_SESSION_TTL_SECONDS))
    session = await pacman_sessions.find_one_and_update(
        {
            "token": req.token,
            "user_id": tg.id,
            "used": False,
            "created_at": {"$gte": now - timedelta(seconds=ttl)},
        },
        {"$set": {"used": True, "finished_at": now}},
    )
    if not session:
        existing = await pacman_sessions.find_one({
            "token": req.token,
            "user_id": tg.id,
        })
        if existing and existing.get("used"):
            raise ApiError(409, "ALREADY_CLAIMED",
                           "Reward already claimed for this session")
        raise ApiError(400, "INVALID_TOKEN", "Invalid or expired game session")

    started = session.get("started_at") or session.get("created_at")
    elapsed = max(0.0, (now - started).total_seconds()) if started else 0.0
    ok, reason = validate_result(req.score, req.level, elapsed)
    if not ok:
        raise ApiError(400, "INVALID_RESULT", f"Invalid game result: {reason}")

    calculated = calculate_reward(req.score)
    reward = await _reserve_daily_reward(tg.id, calculated)
    capped = reward < calculated

    if reward > 0:
        balance = await coins.credit(
            tg.id, reward, "pacman_win",
            source=f"pacman_score_{req.score}")
    else:
        balance = await coins.get_balance(tg.id)

    best = await _get_best(tg.id)
    is_new = not best or req.score > best["score"]
    if is_new:
        await pacman_scores.update_one(
            {"user_id": tg.id},
            {"$set": {
                "score": int(req.score),
                "level": int(req.level),
                "coins_won": reward,
                "updated_at": now,
            }},
            upsert=True,
        )
    else:
        await pacman_scores.update_one(
            {"user_id": tg.id},
            {"$setOnInsert": {
                "score": int(best["score"]),
                "level": int(best["level"]),
                "coins_won": int(best["coins_won"]),
                "updated_at": now,
            }},
            upsert=True,
        )

    return ResultResponse(
        coins_won=reward,
        balance_after=balance,
        best_score=int(req.score) if is_new else int(best["score"]),
        is_new_best=is_new,
        capped=capped,
    )


async def _reserve_daily_reward(user_id: int, amount: int) -> int:
    if amount <= 0:
        return 0
    cap = int(settings.PACMAN_DAILY_CAP)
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
                ],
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
    doc = await pacman_scores.find_one_and_update(
        {"user_id": user_id}, pipeline, upsert=True,
        return_document=ReturnDocument.AFTER)
    return int((doc or {}).get("daily_reward_granted") or 0)


async def _get_best(user_id: int) -> dict | None:
    doc = await pacman_scores.find_one(
        {"user_id": user_id},
        {"_id": 0, "score": 1, "level": 1, "coins_won": 1},
    )
    if not doc:
        return None
    return {
        "score": int(doc.get("score") or 0),
        "level": int(doc.get("level") or 0),
        "coins_won": int(doc.get("coins_won") or 0),
    }
