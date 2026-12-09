"""Daily free/ad/paid spin entitlement.

All prices, the daily boundary and the ladder are server-owned. IST midnight
is the reset point; MongoDB stores UTC instants. AdsGram rewards are claimed
with a short-lived, one-time server token (the client never writes balances).
"""
import asyncio
import logging
import secrets
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pymongo import ReturnDocument

from backend.app.config import settings
from backend.app.db import miniapp_users, spin_ad_tokens
from backend.app.rate_limit import hit as rate_hit
from backend.app.services import star_wallet
from backend.app.services.spin import grant_spin_reward
from backend.app.utils import ApiError, utcnow

logger = logging.getLogger(__name__)

try:
    IST = ZoneInfo(settings.SPIN_RESET_TZ or "Asia/Kolkata")
except ZoneInfoNotFoundError:
    IST = timezone(timedelta(hours=5, minutes=30))
UTC = timezone.utc
AD_TOKEN_TTL = 600
AD_START_RATE = 8
AD_START_WINDOW = 3600
_locks: dict[int, asyncio.Lock] = {}


def _lock(uid: int) -> asyncio.Lock:
    uid = int(uid)
    if len(_locks) > 2000:
        for k in [k for k, v in list(_locks.items()) if k != uid and not v.locked()]:
            _locks.pop(k, None)
    return _locks.setdefault(uid, asyncio.Lock())


def _paid_costs() -> tuple[int, ...]:
    out = []
    for raw in str(settings.SPIN_PAID_COSTS or "").split(","):
        try:
            value = int(raw.strip())
        except ValueError:
            continue
        if value > 0:
            out.append(value)
    return tuple(out or (1, 2, 4, 8, 16))


PAID_COSTS = _paid_costs()


def _now_ist(now: datetime | None = None) -> datetime:
    stamp = now or utcnow()
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=UTC)
    return stamp.astimezone(IST)


def day_key(now: datetime | None = None) -> str:
    return _now_ist(now).date().isoformat()


def reset_at(now: datetime | None = None) -> datetime:
    local = _now_ist(now)
    next_day = datetime.combine(
        local.date() + timedelta(days=1), datetime.min.time(), tzinfo=IST)
    return next_day.astimezone(UTC)


async def ensure_day(uid: int, now: datetime | None = None) -> None:
    key = day_key(now)
    # Never upsert here: if the row already belongs to today the filter does
    # not match, and an upsert would try to insert a second telegram_id.
    await miniapp_users.update_one(
        {"telegram_id": int(uid), "spin_day": {"$ne": key}},
        {"$set": {
            "spin_day": key,
            "spin_free_used": False,
            "spin_ad_used": False,
            "spin_paid_step": 0,
        }},
    )


def _state(doc: dict, key: str, now: datetime | None = None) -> dict:
    step = max(0, int(doc.get("spin_paid_step") or 0))
    cost = PAID_COSTS[step] if step < len(PAID_COSTS) else None
    reset = reset_at(now)
    return {
        "day": key,
        "reset_at": reset.isoformat(),
        "reset_in": max(0, int((reset - utcnow()).total_seconds())),
        "star_balance": max(0, int(doc.get("star_balance") or 0)),
        "spin_count": max(0, int(doc.get("spin_count") or 0)),
        "free_available": not bool(doc.get("spin_free_used")),
        "ad_available": not bool(doc.get("spin_ad_used")),
        "paid_step": step,
        "paid_cost": cost,
        "paid_maxed": cost is None,
        "paid_costs": list(PAID_COSTS),
    }


async def state(uid: int, *, now: datetime | None = None,
                skip_ensure: bool = False) -> dict:
    if not skip_ensure:
        await ensure_day(uid, now)
    key = day_key(now)
    doc = await miniapp_users.find_one(
        {"telegram_id": int(uid)},
        {"star_balance": 1, "spin_count": 1, "spin_day": 1,
         "spin_free_used": 1, "spin_ad_used": 1, "spin_paid_step": 1},
    ) or {}
    return _state(doc, key, now)


async def _claim_flag(uid: int, key: str, field: str) -> bool:
    res = await miniapp_users.update_one(
        {"telegram_id": int(uid), "spin_day": key, field: {"$ne": True}},
        {"$set": {field: True}},
    )
    return bool(res.modified_count)


async def _reset_flag(uid: int, key: str, field: str) -> None:
    await miniapp_users.update_one(
        {"telegram_id": int(uid), "spin_day": key},
        {"$set": {field: False}},
    )


async def claim_free(tg_user) -> dict:
    uid = int(tg_user.id)
    async with _lock(uid):
        now = utcnow()
        await ensure_day(uid, now)
        key = day_key(now)
        if not await _claim_flag(uid, key, "spin_free_used"):
            raise ApiError(409, "FREE_SPIN_USED",
                           "Today's free spin is already used")
        try:
            result = await grant_spin_reward(tg_user)
        except Exception:
            await _reset_flag(uid, key, "spin_free_used")
            raise
        return {"result": result, "state": await state(uid, now=now, skip_ensure=True)}


async def start_ad(tg_user) -> dict:
    uid = int(tg_user.id)
    await ensure_day(uid)
    current = await state(uid)
    if not current["ad_available"]:
        raise ApiError(409, "AD_SPIN_USED",
                       "Today's ad spin is already used")
    rate_hit("spin_ad_start", uid, AD_START_RATE, AD_START_WINDOW)
    token = secrets.token_urlsafe(28)
    now = utcnow()
    await spin_ad_tokens.insert_one({
        "token": token,
        "user_id": uid,
        "day": day_key(now),
        "used": False,
        "created_at": now,
        "expires_at": now + timedelta(seconds=AD_TOKEN_TTL),
    })
    return {"token": token, "expires_in": AD_TOKEN_TTL,
            "provider": "adsgram"}


async def claim_ad(tg_user, token: str) -> dict:
    uid = int(tg_user.id)
    token = str(token or "").strip()
    if not token or len(token) > 128:
        raise ApiError(400, "INVALID_AD_TOKEN", "Invalid ad reward token")
    async with _lock(uid):
        now = utcnow()
        await ensure_day(uid, now)
        key = day_key(now)
        row = await spin_ad_tokens.find_one_and_update(
            {
                "token": token,
                "user_id": uid,
                "day": key,
                "used": False,
                "expires_at": {"$gt": now},
            },
            {"$set": {"used": True, "used_at": now}},
        )
        if not row:
            raise ApiError(400, "INVALID_AD_TOKEN",
                           "Ad reward expired. Watch the ad again.")
        if not await _claim_flag(uid, key, "spin_ad_used"):
            await spin_ad_tokens.update_one(
                {"token": token}, {"$set": {"used": False}})
            raise ApiError(409, "AD_SPIN_USED",
                           "Today's ad spin is already used")
        try:
            result = await grant_spin_reward(tg_user)
        except Exception:
            await _reset_flag(uid, key, "spin_ad_used")
            await spin_ad_tokens.update_one(
                {"token": token}, {"$set": {"used": False}})
            raise
        return {"result": result, "state": await state(uid, now=now, skip_ensure=True)}


async def claim_paid(tg_user) -> dict:
    uid = int(tg_user.id)
    async with _lock(uid):
        now = utcnow()
        await ensure_day(uid, now)
        key = day_key(now)
        doc = await miniapp_users.find_one(
            {"telegram_id": uid},
            {"star_balance": 1, "spin_paid_step": 1},
        ) or {}
        step = max(0, int(doc.get("spin_paid_step") or 0))
        if step >= len(PAID_COSTS):
            raise ApiError(409, "PAID_SPIN_LIMIT",
                           "Today's paid spin limit is reached")
        cost = PAID_COSTS[step]
        reference = f"spin:{key}:paid:{step}"
        updated = await miniapp_users.find_one_and_update(
            {
                "telegram_id": uid,
                "spin_day": key,
                "spin_paid_step": step,
                "star_balance": {"$gte": cost},
                "star_spent_refs": {"$ne": reference},
            },
            {
                "$inc": {"star_balance": -cost, "spin_paid_step": 1},
                "$addToSet": {"star_spent_refs": reference},
            },
            return_document=ReturnDocument.AFTER,
        )
        if not updated:
            raise ApiError(
                402, "INSUFFICIENT_STARS",
                f"Not enough Stars. This spin costs {cost}.",
            )
        try:
            await star_wallet.record_ledger(
                uid, -cost, "spin", reference,
                int(updated.get("star_balance") or 0))
            result = await grant_spin_reward(tg_user)
        except Exception:
            # Put the step and wallet back if ledger or reward failed.
            await miniapp_users.update_one(
                {"telegram_id": uid, "spin_day": key,
                 "spin_paid_step": step + 1},
                {
                    "$inc": {"star_balance": cost, "spin_paid_step": -1},
                    "$pull": {"star_spent_refs": reference},
                },
            )
            try:
                await star_wallet.record_ledger(
                    uid, cost, "spin_refund", f"{reference}:refund",
                    await star_wallet.balance(uid))
            except Exception:
                logger.exception("spin refund ledger failed for user %s", uid)
            raise
        return {"result": result, "state": await state(uid, now=now, skip_ensure=True)}
