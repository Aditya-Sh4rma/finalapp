import secrets
import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict
from pymongo import ReturnDocument

from backend.app.auth import TgUser, get_current_user
from backend.app.config import settings
from backend.app.db import pacman_scores, pacman_sessions
from backend.app.pacman import engine
from backend.app.rate_limit import hit as rate_hit
from backend.app.services import coins
from backend.app.utils import ApiError, utcnow

router = APIRouter(prefix="/pacman", tags=["pacman"])

ENTRY_TX = "pacman_entry"
REWARD_TX = "pacman_reward"


class StartResponse(BaseModel):
    session_id: str
    seed: int
    balance: int
    fee: int
    resumed: bool = False


class CheckpointBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    session_id: str
    level: int
    score: int
    elapsed_ms: int
    perfect_levels: int = 0
    fruits: int = 0
    ghost4_levels: int = 0


class FinishBody(CheckpointBody):
    pass


class FinishResponse(BaseModel):
    reward: int
    net: int
    balance: int
    new_best: bool
    best_score: int
    capped: bool = False
    breakdown: dict | None = None


@router.get("/config")
async def config(tg: TgUser = Depends(get_current_user)):
    await _settle_abandoned(tg.id)
    best = await _get_best(tg.id)
    return {
        "fee": settings.PACMAN_COST,
        "cost": settings.PACMAN_COST,
        "max_reward_per_game": settings.PACMAN_MAX_REWARD_PER_GAME,
        "max_reward_per_day": settings.PACMAN_MAX_REWARD_PER_DAY,
        "level_bonuses": list(settings.PACMAN_LEVEL_BONUSES),
        "perfect_bonus_pct": settings.PACMAN_PERFECT_BONUS_PCT,
        "score_coin_rate": settings.PACMAN_SCORE_COIN_RATE,
        "fruit_coin": settings.PACMAN_FRUIT_COIN,
        "ghost4_coin": settings.PACMAN_GHOST4_COIN,
        "balance": await coins.get_balance(tg.id),
        "best_score": best["score"] if best else 0,
        "best_level": best["level"] if best else 0,
    }


@router.post("/start", response_model=StartResponse)
async def start_game(tg: TgUser = Depends(get_current_user)):
    rate_hit("pacman_start", tg.id, 6, 60)
    now = utcnow()
    ttl = max(60, int(settings.PACMAN_SESSION_TTL_SECONDS))
    active = await _active_session(tg.id)
    if active:
        age = (now - active["started_at"]).total_seconds()
        if age <= ttl:
            return StartResponse(
                session_id=active["session_id"],
                seed=int(active["seed"]),
                balance=await coins.get_balance(tg.id),
                fee=int(settings.PACMAN_COST),
                resumed=True,
            )
        await _settle_session(active, abandoned=True)

    cooldown = max(0.0, float(settings.PACMAN_START_COOLDOWN_SECONDS))
    if cooldown > 0:
        recent = await pacman_sessions.find_one({
            "user_id": tg.id,
            "created_at": {"$gte": now - timedelta(seconds=cooldown)},
            "status": {"$in": ["settled", "abandoned"]},
        })
        if recent:
            raise ApiError(429, "COOLDOWN",
                           f"Wait {cooldown:g} seconds before playing again")

    fee = int(settings.PACMAN_COST)
    if fee > 0:
        try:
            balance = await coins.debit(
                tg.id, fee, ENTRY_TX, source="pacman_entry")
        except ApiError:
            raise ApiError(402, "INSUFFICIENT_COINS",
                           f"Not enough coins (need {fee})")
    else:
        balance = await coins.get_balance(tg.id)

    session_id = uuid.uuid4().hex
    seed = secrets.randbits(31)
    await pacman_sessions.insert_one({
        "session_id": session_id,
        "user_id": tg.id,
        "seed": seed,
        "status": "active",
        "started_at": now,
        "created_at": now,
        "last_seen_at": now,
        "checkpoint": {
            "level": 0, "score": 0, "elapsed_ms": 0,
            "perfect_levels": 0, "fruits": 0, "ghost4_levels": 0,
        },
    })
    return StartResponse(
        session_id=session_id, seed=seed, balance=balance, fee=fee)


@router.post("/checkpoint")
async def checkpoint(body: CheckpointBody,
                     tg: TgUser = Depends(get_current_user)):
    rate_hit("pacman_checkpoint", tg.id, 90, 60)
    doc = await _get_session(tg.id, body.session_id)
    if doc["status"] != "active":
        raise ApiError(409, "SESSION_NOT_ACTIVE", "This game has already ended")
    prev = doc.get("checkpoint") or {}
    ok, why = engine.validate_progress(
        body.level, body.score, body.elapsed_ms,
        int(prev.get("level") or 0), int(prev.get("score") or 0))
    if not ok:
        raise ApiError(400, "INVALID_CHECKPOINT", why)
    ok, why = engine.validate_stats(
        body.level, body.perfect_levels, body.fruits, body.ghost4_levels)
    if not ok:
        raise ApiError(400, "INVALID_STATS", why)

    await pacman_sessions.update_one(
        {"session_id": body.session_id, "user_id": tg.id,
         "status": "active"},
        {"$set": {
            "checkpoint": {
                "level": body.level,
                "score": body.score,
                "elapsed_ms": body.elapsed_ms,
                "perfect_levels": body.perfect_levels,
                "fruits": body.fruits,
                "ghost4_levels": body.ghost4_levels,
            },
            "last_seen_at": utcnow(),
        }},
    )
    return {"ok": True}


@router.post("/finish", response_model=FinishResponse)
async def finish(body: FinishBody,
                 tg: TgUser = Depends(get_current_user)):
    rate_hit("pacman_finish", tg.id, 12, 60)
    doc = await _get_session(tg.id, body.session_id)
    if doc["status"] == "settled":
        return _finish_response(doc)
    if doc["status"] != "active":
        raise ApiError(409, "SESSION_NOT_ACTIVE", "This game has already ended")

    prev = doc.get("checkpoint") or {}
    level = max(int(body.level), int(prev.get("level") or 0))
    score = max(int(body.score), int(prev.get("score") or 0))
    elapsed = max(int(body.elapsed_ms), int(prev.get("elapsed_ms") or 0))
    perfect = max(int(body.perfect_levels), int(prev.get("perfect_levels") or 0))
    fruits = max(int(body.fruits), int(prev.get("fruits") or 0))
    ghost4 = max(int(body.ghost4_levels), int(prev.get("ghost4_levels") or 0))

    ok, why = engine.validate_progress(level, score, elapsed)
    if not ok:
        raise ApiError(400, "INVALID_RESULT", why)
    ok, why = engine.validate_stats(level, perfect, fruits, ghost4)
    if not ok:
        raise ApiError(400, "INVALID_STATS", why)

    claimed = await pacman_sessions.find_one_and_update(
        {"session_id": body.session_id, "user_id": tg.id,
         "status": "active"},
        {"$set": {"status": "settled", "settled_at": utcnow(),
                  "last_seen_at": utcnow()}},
        return_document=ReturnDocument.AFTER,
    )
    if claimed is None:
        fresh = await _get_session(tg.id, body.session_id)
        if fresh["status"] == "settled":
            return _finish_response(fresh)
        raise ApiError(409, "SESSION_NOT_ACTIVE", "This game has already ended")

    calculated = engine.calculate_reward(level, perfect, fruits, ghost4, score)
    reward = await _reserve_daily_reward(tg.id, calculated)
    capped = reward < calculated
    if reward > 0:
        balance = await coins.credit(
            tg.id, reward, REWARD_TX,
            source=f"pacman_session_{body.session_id}")
    else:
        balance = await coins.get_balance(tg.id)

    best = await _get_best(tg.id)
    new_best = not best or score > best["score"]
    if new_best:
        await pacman_scores.update_one(
            {"user_id": tg.id},
            {"$set": {
                "score": score,
                "level": level,
                "coins_won": reward,
                "updated_at": utcnow(),
            }},
            upsert=True,
        )
    else:
        await pacman_scores.update_one(
            {"user_id": tg.id},
            {"$setOnInsert": {
                "score": best["score"],
                "level": best["level"],
                "coins_won": best["coins_won"],
                "updated_at": utcnow(),
            }},
            upsert=True,
        )

    result = {
        "reward": reward,
        "net": reward - int(settings.PACMAN_COST),
        "balance": balance,
        "new_best": new_best,
        "best_score": score if new_best else best["score"],
        "capped": capped,
        "breakdown": engine.reward_breakdown(
            level, perfect, fruits, ghost4, score),
    }
    await pacman_sessions.update_one(
        {"session_id": body.session_id, "user_id": tg.id},
        {"$set": {"result": result}},
    )
    return FinishResponse(**result)


@router.get("/highscore")
async def highscore(tg: TgUser = Depends(get_current_user)):
    best = await _get_best(tg.id)
    return best or {"score": 0, "level": 0, "coins_won": 0}


async def _get_session(user_id: int, session_id: str) -> dict:
    doc = await pacman_sessions.find_one(
        {"session_id": session_id, "user_id": user_id})
    if not doc:
        raise ApiError(404, "SESSION_NOT_FOUND", "Game session not found")
    return doc


async def _active_session(user_id: int):
    doc = await pacman_sessions.find_one(
        {"user_id": user_id, "status": "active"},
        sort=[("created_at", -1)])
    if not doc:
        return None
    ttl = max(60, int(settings.PACMAN_SESSION_TTL_SECONDS))
    return doc


async def _settle_abandoned(user_id: int):
    now = utcnow()
    ttl = max(60, int(settings.PACMAN_SESSION_TTL_SECONDS))
    cursor = pacman_sessions.find({
        "user_id": user_id,
        "status": "active",
        "last_seen_at": {"$lte": now - timedelta(seconds=ttl)},
    })
    async for doc in cursor:
        await _settle_session(doc, abandoned=True)


async def _settle_session(doc: dict, abandoned: bool = False):
    claimed = await pacman_sessions.find_one_and_update(
        {"_id": doc["_id"], "status": "active"},
        {"$set": {"status": "abandoned" if abandoned else "settled",
                  "settled_at": utcnow()}},
        return_document=ReturnDocument.AFTER,
    )
    if not claimed:
        return
    cp = claimed.get("checkpoint") or {}
    level = int(cp.get("level") or 0)
    perfect = int(cp.get("perfect_levels") or 0)
    fruits = int(cp.get("fruits") or 0)
    ghost4 = int(cp.get("ghost4_levels") or 0)
    score = int(cp.get("score") or 0)
    calculated = engine.calculate_reward(level, perfect, fruits, ghost4, score)
    reward = await _reserve_daily_reward(claimed["user_id"], calculated)
    if reward > 0:
        balance = await coins.credit(
            claimed["user_id"], reward, REWARD_TX,
            source=f"pacman_abandoned_{claimed['session_id']}")
    else:
        balance = await coins.get_balance(claimed["user_id"])
    result = {
        "reward": reward,
        "net": reward - int(settings.PACMAN_COST),
        "balance": balance,
        "new_best": False,
        "best_score": int(cp.get("score") or 0),
        "capped": reward < calculated,
        "abandoned": True,
    }
    await pacman_sessions.update_one(
        {"_id": claimed["_id"]}, {"$set": {"result": result}})


def _finish_response(doc: dict) -> FinishResponse:
    result = doc.get("result")
    if not result:
        raise ApiError(409, "NOT_SETTLED", "Game is still being settled")
    return FinishResponse(
        reward=int(result.get("reward") or 0),
        net=int(result.get("net") or 0),
        balance=int(result.get("balance") or 0),
        new_best=bool(result.get("new_best")),
        best_score=int(result.get("best_score") or 0),
        capped=bool(result.get("capped")),
        breakdown=result.get("breakdown"),
    )


async def _reserve_daily_reward(user_id: int, amount: int) -> int:
    if amount <= 0:
        return 0
    cap = int(settings.PACMAN_MAX_REWARD_PER_DAY)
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
        {"_id": 0, "score": 1, "level": 1, "coins_won": 1})
    if not doc:
        return None
    return {
        "score": int(doc.get("score") or 0),
        "level": int(doc.get("level") or 0),
        "coins_won": int(doc.get("coins_won") or 0),
    }
