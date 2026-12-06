"""Earn Coins / Tasks service.

Everything here is server-owned: task definitions, per-user claim state,
Telegram verification and referral attribution. The client can only ask to
start or claim a task; it never sends a reward, a status or a referrer.

Coin movement goes through ``services.coins`` (ledger included). Task and
referral rewards use ``credit_once`` so a retry, a double tap or two
concurrent requests can never pay the same reward twice.
"""
from __future__ import annotations

import logging
import re
import secrets
import string
from datetime import datetime, timedelta, timezone

import httpx
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from backend.app.config import settings
from backend.app.db import (
    admin_actions,
    miniapp_users,
    referral_rewards,
    task_claims,
    task_definitions,
    task_reactions,
)
from backend.app.rate_limit import hit as rate_hit
from backend.app.services import coins, spin_daily
from backend.app.utils import ApiError, iso, utcnow

logger = logging.getLogger(__name__)

TASK_TYPES = {
    "join_channel",
    "join_group",
    "invite_friend",
    "bio_link",
    "react_post",
    "react_group_post",
    "open_link",
    "daily_spin",
}
VERIFIABLE_TYPES = {
    "join_channel",
    "join_group",
    "invite_friend",
    "bio_link",
    "react_group_post",
    "daily_spin",
}
UNVERIFIABLE_TYPES = {"open_link", "react_post"}
DAILY_TYPES = TASK_TYPES - {"invite_friend"}
CATEGORIES = {"daily", "one_time"}
MEMBER_STATUSES = {"creator", "administrator", "member"}

REF_PREFIX = "ref_"
CODE_ALPHABET = string.ascii_uppercase + string.digits
CODE_RE = re.compile(r"^[A-Z0-9]{6,16}$")
TASK_ID_RE = re.compile(r"^[a-z0-9_]{6,40}$")

MAX_TITLE = 80
MAX_DESCRIPTION = 300
MAX_TARGET = 500
MAX_REWARD = 100_000


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------
def _today_key(now: datetime | None = None) -> str:
    now = now or utcnow()
    return "d:" + now.astimezone(timezone.utc).strftime("%Y-%m-%d")


def _midnight(now: datetime | None = None) -> datetime:
    now = (now or utcnow()).astimezone(timezone.utc)
    return now.replace(hour=0, minute=0, second=0, microsecond=0)


def _period_key(task: dict, now: datetime | None = None) -> str:
    if task.get("type") == "daily_spin":
        return "d:" + spin_daily.day_key(now)
    if task.get("category") == "daily" and task.get("type") != "invite_friend":
        return _today_key(now)
    return "once"


def _is_new(task: dict, now: datetime | None = None) -> bool:
    created = task.get("created_at")
    if not isinstance(created, datetime):
        return False
    now = now or utcnow()
    return now - created <= timedelta(days=max(1, settings.TASKS_NEW_USER_DAYS))


def _is_expired(task: dict, now: datetime | None = None) -> bool:
    ends_at = task.get("ends_at")
    if not isinstance(ends_at, datetime):
        return False
    now = now or utcnow()
    if ends_at.tzinfo is None:
        ends_at = ends_at.replace(tzinfo=timezone.utc)
    return ends_at <= now


def _unverifiable(task_type: str) -> bool:
    return task_type in UNVERIFIABLE_TYPES


def _require_enabled() -> None:
    if not settings.TASKS_ENABLED:
        raise ApiError(404, "TASKS_DISABLED", "Tasks are not available")


def _clean_title(value: str) -> str:
    value = (value or "").strip()
    if not value:
        raise ApiError(400, "TITLE_REQUIRED", "A title is required")
    return value[:MAX_TITLE]


def _clean_description(value: str | None) -> str:
    return (value or "").strip()[:MAX_DESCRIPTION]


def _clean_target(value: str | None) -> str:
    return (value or "").strip()[:MAX_TARGET]


def _clean_reward(value) -> int:
    try:
        reward = int(value)
    except (TypeError, ValueError):
        raise ApiError(400, "BAD_REWARD", "Reward must be a number")
    if reward < 1 or reward > MAX_REWARD:
        raise ApiError(400, "BAD_REWARD", "Reward must be between 1 and 100000")
    return reward


def _clean_target_count(value) -> int:
    try:
        count = int(value)
    except (TypeError, ValueError):
        raise ApiError(400, "BAD_TARGET_COUNT", "Target count must be a number")
    if count < 1 or count > 1000:
        raise ApiError(400, "BAD_TARGET_COUNT",
                       "Target count must be between 1 and 1000")
    return count


def _task_id() -> str:
    return "task_" + secrets.token_hex(6)


# ---------------------------------------------------------------------------
# Telegram verification
# ---------------------------------------------------------------------------
def _bot_token() -> str:
    return settings.GAME_BOT_TOKEN or settings.BOT_TOKEN or ""


async def _bot_call(method: str, payload: dict) -> tuple[bool, dict | None, str]:
    """Return ``(ok, result, reason)``.

    ``ok`` is False for a definite Telegram "no" (user is not a member, chat
    not found) and for transport failures; ``reason`` distinguishes the two
    for the UI. Verification failures never block the whole task list.
    """
    token = _bot_token()
    if not token:
        return False, None, "verification_not_configured"
    url = f"https://api.telegram.org/bot{token}/{method}"
    try:
        async with httpx.AsyncClient(
                timeout=max(2, settings.TASKS_VERIFY_TIMEOUT_SECONDS)) as cli:
            resp = await cli.post(url, json=payload)
    except Exception:
        logger.warning("task verification %s failed: transport", method)
        return False, None, "verification_unavailable"
    try:
        data = resp.json()
    except Exception:
        return False, None, "verification_unavailable"
    if resp.status_code == 200 and data.get("ok"):
        return True, data.get("result") or {}, ""
    description = str(data.get("description") or "")
    if "not found" in description.lower() or "member list" in description.lower():
        return False, None, "not_member"
    if "user not found" in description.lower() or "participant" in description.lower():
        return False, None, "not_member"
    logger.info("task verification %s rejected: %s", method, description[:160])
    return False, None, "not_verified"


async def _verify_join(task: dict, user_id: int) -> tuple[bool, str]:
    cfg = task.get("verify") or {}
    chat = cfg.get("chat_id") or task.get("target") or ""
    if not chat:
        return False, "not_configured"
    ok, result, reason = await _bot_call(
        "getChatMember", {"chat_id": chat, "user_id": int(user_id)})
    if not ok or not result:
        return False, reason
    return result.get("status") in MEMBER_STATUSES, ""


async def _verify_bio(task: dict, user_id: int) -> tuple[bool, str]:
    cfg = task.get("verify") or {}
    needle = (cfg.get("contains") or task.get("target") or "").strip()
    if not needle:
        return False, "not_configured"
    ok, result, reason = await _bot_call(
        "getChat", {"chat_id": int(user_id)})
    if not ok or not result:
        return False, reason
    bio = str(result.get("bio") or "")
    return needle.lower() in bio.lower(), ""


async def _verify_reaction(task: dict, user_id: int) -> tuple[bool, str]:
    cfg = task.get("verify") or {}
    message_id = cfg.get("message_id")
    query = {"task_id": task["task_id"], "user_id": int(user_id)}
    if message_id:
        query["message_id"] = int(message_id)
    doc = await task_reactions.find_one(query, {"_id": 1})
    return bool(doc), "" if doc else "reaction_not_found"


async def _verify_spin(user_id: int) -> tuple[bool, str]:
    """The daily wheel records a per-user IST day and the used-spin flags.

    The task counts a spin made at any point today, including one made before
    the task row was opened, so the player never has to spin twice.
    """
    doc = await miniapp_users.find_one(
        {"telegram_id": int(user_id)},
        {"spin_day": 1, "spin_free_used": 1, "spin_ad_used": 1,
         "spin_paid_step": 1},
    )
    if not doc:
        return False, "not_verified"
    if doc.get("spin_day") != spin_daily.day_key():
        return False, "spin_not_completed"
    used = bool(
        doc.get("spin_free_used")
        or doc.get("spin_ad_used")
        or int(doc.get("spin_paid_step") or 0) > 0
    )
    return (True, "") if used else (False, "spin_not_completed")


async def verify_task(task: dict, user_id: int) -> tuple[bool, str]:
    ttype = task.get("type")
    if ttype in ("join_channel", "join_group"):
        return await _verify_join(task, user_id)
    if ttype == "bio_link":
        return await _verify_bio(task, user_id)
    if ttype == "react_group_post":
        return await _verify_reaction(task, user_id)
    if ttype == "daily_spin":
        return await _verify_spin(user_id)
    if ttype == "invite_friend":
        target = max(1, int(task.get("target_count") or 1))
        count = await referral_rewards.count_documents({
            "referrer_id": int(user_id),
            "status": "credited",
        })
        return count >= target, "" if count >= target else "not_enough_referrals"
    return True, ""


# ---------------------------------------------------------------------------
# Referral codes and attribution
# ---------------------------------------------------------------------------
async def ensure_referral_code(user_id: int) -> str:
    doc = await miniapp_users.find_one(
        {"telegram_id": int(user_id)}, {"referral_code": 1})
    code = (doc or {}).get("referral_code")
    if code:
        return str(code)
    for _ in range(8):
        candidate = "".join(secrets.choice(CODE_ALPHABET) for _ in range(8))
        try:
            result = await miniapp_users.update_one(
                {"telegram_id": int(user_id),
                 "referral_code": {"$in": [None, ""]}},
                {"$set": {"referral_code": candidate}},
            )
        except DuplicateKeyError:
            continue
        if result.modified_count:
            return candidate
        current = await miniapp_users.find_one(
            {"telegram_id": int(user_id)}, {"referral_code": 1})
        if current and current.get("referral_code"):
            return str(current["referral_code"])
    raise ApiError(500, "REFERRAL_CODE_FAILED",
                   "Could not create a referral code")


def referral_link(code: str) -> str:
    bot = (settings.BOT_USERNAME or "").lstrip("@")
    short = (settings.MINI_APP_SHORT_NAME or "app").strip("/")
    return f"https://t.me/{bot}/{short}?startapp={REF_PREFIX}{code}"


def _parse_ref_code(start_param: str) -> str:
    raw = (start_param or "").strip()
    if not raw.lower().startswith(REF_PREFIX):
        return ""
    code = raw[len(REF_PREFIX):].strip().upper()
    return code if CODE_RE.match(code) else ""


async def _referral_counts(referrer_id: int, now: datetime) -> tuple[int, int]:
    today = await referral_rewards.count_documents({
        "referrer_id": int(referrer_id),
        "status": "credited",
        "created_at": {"$gte": _midnight(now)},
    })
    total = await referral_rewards.count_documents({
        "referrer_id": int(referrer_id),
        "status": "credited",
    })
    return today, total


async def attribute_referral(tg_user) -> None:
    """Attribute a new signup from ``startapp=ref_<code>``.

    Only accounts created by this request are eligible; ``ensure_user`` calls
    this right after creating the row. Existing users never change referrer.
    """
    if not settings.TASKS_ENABLED:
        return
    code = _parse_ref_code(getattr(tg_user, "start_param", ""))
    if not code:
        return
    invited_id = int(tg_user.id)
    referrer = await miniapp_users.find_one(
        {"referral_code": code},
        {"telegram_id": 1, "banned": 1, "first_name": 1},
    )
    if not referrer:
        return
    referrer_id = int(referrer["telegram_id"])
    if referrer_id == invited_id or referrer.get("banned"):
        return

    now = utcnow()
    claimed = await miniapp_users.find_one_and_update(
        {"telegram_id": invited_id,
         "$or": [{"referrer_id": {"$exists": False}},
                 {"referrer_id": None}]},
        {"$set": {"referrer_id": referrer_id, "referred_at": now}},
        return_document=ReturnDocument.AFTER,
    )
    if not claimed:
        return

    reward = max(0, int(settings.TASKS_REFERRAL_REWARD))
    today, total = await _referral_counts(referrer_id, now)
    window_start = now - timedelta(
        seconds=max(1, settings.TASKS_REFERRAL_FLAG_WINDOW_SECONDS))
    recent = await referral_rewards.count_documents({
        "referrer_id": referrer_id,
        "created_at": {"$gte": window_start},
    })

    status = "credited"
    if recent >= max(1, settings.TASKS_REFERRAL_FLAG_COUNT):
        status = "flagged"
    elif today >= max(0, settings.TASKS_REFERRAL_DAILY_CAP):
        status = "capped"
    elif total >= max(0, settings.TASKS_REFERRAL_TOTAL_CAP):
        status = "capped"

    doc = {
        "referrer_id": referrer_id,
        "invited_id": invited_id,
        "code": code,
        "reward": reward,
        "status": status,
        "created_at": now,
        "credited_at": None,
    }
    reserved = False
    if status == "credited" and reward > 0:
        reserved = await _reserve_daily(referrer_id, reward, now)
        if not reserved:
            status = "capped"
            doc["status"] = status
    try:
        await referral_rewards.insert_one(doc)
    except DuplicateKeyError:
        if reserved:
            await _release_daily(referrer_id, reward, now)
        return

    if status == "flagged":
        await miniapp_users.update_one(
            {"telegram_id": referrer_id},
            {"$set": {"referral_flagged": True,
                      "referral_flagged_at": now}},
        )
        logger.warning("referral flagged referrer=%s invited=%s",
                       referrer_id, invited_id)
        return
    if status != "credited" or reward <= 0:
        return

    await coins.credit_once(
        referrer_id,
        reward,
        "referral",
        source=f"referral:{invited_id}",
        grant_key=f"referral:{invited_id}",
    )
    await referral_rewards.update_one(
        {"referrer_id": referrer_id, "invited_id": invited_id},
        {"$set": {"credited_at": utcnow()}},
    )
    await miniapp_users.update_one(
        {"telegram_id": referrer_id},
        {"$inc": {"referral_count": 1}},
    )

    welcome = max(0, int(settings.TASKS_REFERRAL_WELCOME_BONUS))
    if welcome > 0:
        await coins.credit_once(
            invited_id,
            welcome,
            "referral_welcome",
            source=f"referral:{invited_id}",
            grant_key=f"referral_welcome:{invited_id}",
        )


async def handle_reaction_update(reaction: dict) -> None:
    """Record a ``message_reaction`` update for react_group_post tasks."""
    if not settings.TASKS_ENABLED:
        return
    try:
        chat_id = int((reaction.get("chat") or {}).get("id"))
        message_id = int(reaction.get("message_id"))
        user_id = int((reaction.get("user") or {}).get("id"))
    except (TypeError, ValueError):
        return
    if not reaction.get("new_reaction"):
        return

    cursor = task_definitions.find({
        "type": "react_group_post",
        "enabled": True,
        "deleted": {"$ne": True},
    })
    async for task in cursor:
        cfg = task.get("verify") or {}
        expected_chat = str(cfg.get("chat_id") or "")
        if expected_chat:
            chat_ok = expected_chat in (str(chat_id), f"@{chat_id}")
            if not chat_ok and not expected_chat.startswith("@"):
                chat_ok = expected_chat.lstrip("@") == str(chat_id)
            if not chat_ok:
                continue
        expected_msg = cfg.get("message_id")
        if expected_msg and int(expected_msg) != message_id:
            continue
        try:
            await task_reactions.insert_one({
                "task_id": task["task_id"],
                "user_id": user_id,
                "chat_id": chat_id,
                "message_id": message_id,
                "created_at": utcnow(),
            })
        except DuplicateKeyError:
            pass
        period = _period_key(task)
        await task_claims.update_one(
            {"user_id": user_id, "task_id": task["task_id"],
             "period_key": period, "status": "started"},
            {"$set": {"status": "claimable", "claimable_at": utcnow()}},
        )


# ---------------------------------------------------------------------------
# Referral summary
# ---------------------------------------------------------------------------
async def referral_summary(user_id: int) -> dict:
    code = await ensure_referral_code(user_id)
    now = utcnow()
    today, total = await _referral_counts(user_id, now)
    earned_doc = await referral_rewards.aggregate([
        {"$match": {"referrer_id": int(user_id), "status": "credited"}},
        {"$group": {"_id": None, "total": {"$sum": "$reward"}}},
    ]).to_list(1)
    earned = int((earned_doc[0]["total"] if earned_doc else 0) or 0)
    pending = await referral_rewards.count_documents({
        "referrer_id": int(user_id), "status": {"$in": ["flagged", "capped"]},
    })
    return {
        "code": code,
        "link": referral_link(code),
        "reward": max(0, int(settings.TASKS_REFERRAL_REWARD)),
        "invited_total": total,
        "invited_today": today,
        "earned": earned,
        "pending_review": pending,
        "daily_cap": max(0, int(settings.TASKS_REFERRAL_DAILY_CAP)),
        "total_cap": max(0, int(settings.TASKS_REFERRAL_TOTAL_CAP)),
        "flagged": bool((await miniapp_users.find_one(
            {"telegram_id": int(user_id)}, {"referral_flagged": 1}) or {}
        ).get("referral_flagged")),
    }


# ---------------------------------------------------------------------------
# User-facing task state
# ---------------------------------------------------------------------------
def _claim_status(claim: dict | None) -> str:
    if not claim:
        return "available"
    return str(claim.get("status") or "available")


def _serialize_task(task: dict, claim: dict | None, now: datetime) -> dict:
    ttype = task.get("type")
    status = _claim_status(claim)
    ends_at = task.get("ends_at")
    if (status in ("available", "started", "claimable")
            and _is_expired(task, now)):
        status = "expired"
    if status == "claimed":
        group = "done"
    elif status == "expired":
        group = "done"
    elif _is_new(task, now):
        group = "new"
    elif task.get("category") == "daily":
        group = "daily"
    else:
        group = "one_time"
    target = task.get("target") or ""
    verify = task.get("verify") or {}
    bio_text = ""
    if ttype == "bio_link":
        bio_text = str(verify.get("contains") or target or "")
        target = bio_text
    return {
        "id": task["task_id"],
        "title": task.get("title") or "",
        "description": task.get("description") or "",
        "type": ttype,
        "category": task.get("category") or "one_time",
        "reward": int(task.get("reward") or 0),
        "status": status,
        "group": group,
        "target": target if (ttype == "bio_link" or target.startswith(
            ("http://", "https://", "@"))) else "",
        "bio_text": bio_text or None,
        "target_count": int(task.get("target_count") or 1),
        "claimable_at": iso(claim.get("claimable_at")) if claim else None,
        "started_at": iso(claim.get("started_at")) if claim else None,
        "claimed_at": iso(claim.get("claimed_at")) if claim else None,
        "expires_at": iso(ends_at),
        "created_at": iso(task.get("created_at")),
        "unverifiable": _unverifiable(ttype),
        "verification": "unverifiable" if _unverifiable(ttype) else "server",
    }


async def list_for_user(user_id: int) -> dict:
    _require_enabled()
    now = utcnow()
    tasks = await task_definitions.find({
        "enabled": True,
        "deleted": {"$ne": True},
    }).sort([("sort_order", 1), ("created_at", 1)]).to_list(200)

    period_keys = sorted({_period_key(task, now) for task in tasks})
    claims = await task_claims.find({
        "user_id": int(user_id),
        "period_key": {"$in": period_keys},
    }).to_list(1000)
    by_task = {c["task_id"]: c for c in claims}

    out = [_serialize_task(task, by_task.get(task["task_id"]), now)
           for task in tasks]
    # Keep the admin's sort order inside each group, but always show
    # unfinished tasks before completed ones.
    out.sort(key=lambda t: 1 if t["group"] == "done" else 0)
    return {
        "enabled": True,
        "server_time": iso(now),
        "daily_cap": max(0, int(settings.TASKS_DAILY_COIN_CAP)),
        "tasks": out,
        "referral": await referral_summary(user_id),
    }


async def _load_task(task_id: str) -> dict:
    task = await task_definitions.find_one({
        "task_id": task_id,
        "enabled": True,
        "deleted": {"$ne": True},
    })
    if not task:
        raise ApiError(404, "TASK_NOT_FOUND", "This task is not available")
    if _is_expired(task):
        raise ApiError(409, "TASK_EXPIRED", "This task has expired")
    return task


async def _user_claim(user_id: int, task: dict, period: str) -> dict | None:
    return await task_claims.find_one({
        "user_id": int(user_id),
        "task_id": task["task_id"],
        "period_key": period,
    })


async def start_task(user_id: int, task_id: str) -> dict:
    _require_enabled()
    rate_hit("task_start", user_id, 30, 60)
    now = utcnow()
    task = await _load_task(task_id)
    period = _period_key(task, now)
    claim = await _user_claim(user_id, task, period)

    if claim and claim.get("status") == "claimed":
        raise ApiError(409, "ALREADY_CLAIMED", "This task is already claimed")
    if claim and claim.get("status") == "claimable":
        return _serialize_task(task, claim, now)

    verified, reason = False, ""
    if task.get("type") in VERIFIABLE_TYPES:
        verified, reason = await verify_task(task, user_id)

    if claim:
        update = {"$set": {"started_at": claim.get("started_at") or now,
                           "last_checked_at": now}}
        if verified:
            update["$set"].update({
                "status": "claimable",
                "claimable_at": now,
                "verify_reason": None,
            })
        else:
            update["$set"].update({
                "status": "started",
                "verify_reason": reason or None,
            })
        claim = await task_claims.find_one_and_update(
            {"_id": claim["_id"]},
            update,
            return_document=ReturnDocument.AFTER,
        )
    else:
        status = "claimable" if verified else "started"
        doc = {
            "user_id": int(user_id),
            "task_id": task["task_id"],
            "period_key": period,
            "status": status,
            "reward": int(task.get("reward") or 0),
            "started_at": now,
            "claimable_at": now if verified else None,
            "claimed_at": None,
            "verify_reason": reason or None,
            "created_at": now,
        }
        if task.get("type") in UNVERIFIABLE_TYPES:
            doc["claimable_at"] = now + timedelta(
                seconds=max(0, settings.TASKS_OPEN_LINK_WAIT))
        try:
            await task_claims.insert_one(doc)
        except DuplicateKeyError:
            doc = await _user_claim(user_id, task, period)
        claim = doc

    return _serialize_task(task, claim, now)


async def claim_task(user_id: int, task_id: str) -> dict:
    _require_enabled()
    rate_hit("task_claim", user_id, 20, 60)
    now = utcnow()
    task = await _load_task(task_id)
    period = _period_key(task, now)
    claim = await _user_claim(user_id, task, period)
    if not claim:
        raise ApiError(409, "TASK_NOT_STARTED", "Start this task first")
    if claim.get("status") == "claimed":
        raise ApiError(409, "ALREADY_CLAIMED", "This task is already claimed")
    if claim.get("status") == "expired":
        raise ApiError(409, "TASK_EXPIRED", "This task has expired")

    if claim.get("status") == "started":
        if task.get("type") in VERIFIABLE_TYPES:
            verified, reason = await verify_task(task, user_id)
            if not verified:
                await task_claims.update_one(
                    {"_id": claim["_id"]},
                    {"$set": {"verify_reason": reason or "not_verified",
                              "last_checked_at": now}},
                )
                raise ApiError(
                    409, "NOT_VERIFIED",
                    "We could not verify this task yet. Try again after "
                    "completing it.")
            await task_claims.update_one(
                {"_id": claim["_id"]},
                {"$set": {"status": "claimable", "claimable_at": now,
                          "verify_reason": None}},
            )
            claim["status"] = "claimable"
        else:
            ready_at = claim.get("claimable_at")
            if not isinstance(ready_at, datetime):
                ready_at = (claim.get("started_at") or now) + timedelta(
                    seconds=max(0, settings.TASKS_OPEN_LINK_WAIT))
                await task_claims.update_one(
                    {"_id": claim["_id"]},
                    {"$set": {"claimable_at": ready_at}},
                )
            if now < ready_at:
                raise ApiError(409, "NOT_READY",
                               "Wait a few seconds before claiming")

    reward = int(task.get("reward") or 0)
    if not await _reserve_daily(user_id, reward, now):
        raise ApiError(
            409, "DAILY_CAP",
            "You reached today's coin cap. Come back tomorrow.")

    # Atomically take the claim so two taps cannot both pay.
    taken = await task_claims.find_one_and_update(
        {"_id": claim["_id"], "status": {"$in": ["started", "claimable"]}},
        {"$set": {"status": "claimed", "claimed_at": now, "reward": reward}},
        return_document=ReturnDocument.AFTER,
    )
    if not taken:
        await _release_daily(user_id, reward, now)
        raise ApiError(409, "ALREADY_CLAIMED", "This task is already claimed")

    try:
        balance = await coins.credit_once(
            user_id,
            reward,
            "task",
            source=f"task:{task['task_id']}",
            grant_key=f"task:{task['task_id']}:{period}:{int(user_id)}",
        )
    except Exception:
        # Put the claim back so the player can retry. The ledger grant key
        # still makes a partial success safe: a retry cannot pay twice.
        await task_claims.update_one(
            {"_id": taken["_id"], "status": "claimed"},
            {"$set": {"status": "claimable", "claimed_at": None}},
        )
        await _release_daily(user_id, reward, now)
        raise
    return {
        "ok": True,
        "reward": reward,
        "balance": balance,
        "task": _serialize_task(task, taken, now),
    }


async def _reserve_daily(user_id: int, amount: int,
                         now: datetime | None = None) -> bool:
    """Atomically reserve part of the user's UTC daily earn cap.

    A counter on the user row keeps two concurrent claims from both passing
    the cap check. Ledger rows remain the source of truth for history.
    """
    cap = max(0, int(settings.TASKS_DAILY_COIN_CAP))
    if cap <= 0:
        return True
    if amount < 0 or amount > cap:
        return False
    now = now or utcnow()
    today = now.astimezone(timezone.utc).strftime("%Y-%m-%d")
    uid = int(user_id)
    user = await miniapp_users.find_one({"telegram_id": uid}, {"_id": 1})
    if not user:
        return True
    await miniapp_users.update_one(
        {"telegram_id": uid, "task_earn_day": {"$ne": today}},
        {"$set": {"task_earn_day": today, "task_earn_total": 0}},
    )
    doc = await miniapp_users.find_one_and_update(
        {"telegram_id": uid, "task_earn_day": today,
         "$or": [
             {"task_earn_total": {"$lte": cap - amount}},
             {"task_earn_total": {"$exists": False}},
         ]},
        {"$inc": {"task_earn_total": amount}},
        return_document=ReturnDocument.AFTER,
    )
    return bool(doc)


async def _release_daily(user_id: int, amount: int,
                         now: datetime | None = None) -> None:
    now = now or utcnow()
    today = now.astimezone(timezone.utc).strftime("%Y-%m-%d")
    try:
        await miniapp_users.update_one(
            {"telegram_id": int(user_id), "task_earn_day": today},
            {"$inc": {"task_earn_total": -max(0, int(amount))}},
        )
    except Exception:
        logger.exception("could not release daily task reservation")


async def daily_remaining(user_id: int, now: datetime | None = None) -> int:
    now = now or utcnow()
    cap = max(0, int(settings.TASKS_DAILY_COIN_CAP))
    if cap <= 0:
        return 10**9
    doc = await miniapp_users.find_one(
        {"telegram_id": int(user_id)},
        {"task_earn_day": 1, "task_earn_total": 1},
    )
    today = now.astimezone(timezone.utc).strftime("%Y-%m-%d")
    if not doc or doc.get("task_earn_day") != today:
        return cap
    return max(0, cap - int(doc.get("task_earn_total") or 0))


async def home_summary(user_id: int) -> dict:
    data = await list_for_user(user_id)
    now = utcnow()
    unfinished = [t for t in data["tasks"]
                  if t["status"] in ("available", "started", "claimable")]
    referral = data["referral"]
    if ((referral.get("reward") or 0) > 0
            and not any(t["type"] == "invite_friend"
                        for t in data["tasks"])):
        unfinished.append({
            "id": "invite",
            "title": "Invite a friend",
            "description": "Share your link. New players count once.",
            "type": "invite_friend",
            "category": "one_time",
            "reward": int(referral["reward"]),
            "status": "available",
            "group": "invite",
            "target": "",
            "target_count": 1,
            "claimable_at": None,
            "started_at": None,
            "claimed_at": None,
            "expires_at": None,
            "created_at": None,
            "unverifiable": False,
            "verification": "server",
        })

    def priority(task: dict) -> tuple:
        status = task["status"]
        if status == "claimable":
            return (0, 0, task["title"].lower())
        if task.get("expires_at"):
            return (1, 0, task["title"].lower())
        if task["group"] == "new":
            return (2, 0, task["title"].lower())
        if task["type"] == "invite_friend":
            return (3, 0, task["title"].lower())
        return (4, 0, task["title"].lower())

    picks = sorted(unfinished, key=priority)[:3]
    return {
        "enabled": True,
        "server_time": iso(now),
        "tasks": picks,
        "unfinished": len(unfinished),
        "all_caught_up": len(unfinished) == 0,
        "referral": data["referral"],
    }


# ---------------------------------------------------------------------------
# Admin
# ---------------------------------------------------------------------------
async def _audit(actor, action: str, task_id: str | None,
                 meta: dict | None = None, reason: str = "") -> None:
    try:
        await admin_actions.insert_one({
            "admin_id": int(actor.id),
            "admin_role": actor.role,
            "action": action,
            "target_id": None,
            "target_task_id": task_id,
            "reason": reason or None,
            "result": "success",
            "meta": meta or None,
            "error": None,
            "created_at": utcnow(),
        })
    except Exception:
        logger.exception("task audit failed action=%s", action)


def _validate_type(value: str) -> str:
    if value not in TASK_TYPES:
        raise ApiError(400, "BAD_TASK_TYPE", "Unknown task type")
    return value


def _validate_category(value: str, ttype: str) -> str:
    if value not in CATEGORIES:
        raise ApiError(400, "BAD_CATEGORY", "Unknown task category")
    if ttype == "invite_friend":
        return "one_time"
    return value


def _clean_verify(raw: dict | None) -> dict:
    raw = raw or {}
    out = {}
    chat_id = str(raw.get("chat_id") or "").strip()[:120]
    if chat_id:
        out["chat_id"] = chat_id
    contains = str(raw.get("contains") or "").strip()[:300]
    if contains:
        out["contains"] = contains
    if raw.get("message_id") is not None:
        try:
            out["message_id"] = int(raw["message_id"])
        except (TypeError, ValueError):
            raise ApiError(400, "BAD_VERIFY", "message_id must be a number")
    return out


def _definition_doc(payload: dict, *, task_id: str, actor_id: int,
                    existing: dict | None = None) -> dict:
    ttype = _validate_type(payload.get("type") or
                           (existing or {}).get("type") or "open_link")
    category = _validate_category(
        payload.get("category") or (existing or {}).get("category") or
        ("daily" if ttype in DAILY_TYPES else "one_time"),
        ttype,
    )
    doc = {
        "title": _clean_title(payload.get("title") if payload.get("title")
                              is not None else (existing or {}).get("title")),
        "description": _clean_description(
            payload.get("description") if payload.get("description") is not None
            else (existing or {}).get("description")),
        "reward": _clean_reward(payload.get("reward") if payload.get("reward")
                                is not None else (existing or {}).get("reward")),
        "type": ttype,
        "category": category,
        "target": _clean_target(
            payload.get("target") if payload.get("target") is not None
            else (existing or {}).get("target")),
        "target_count": _clean_target_count(
            payload.get("target_count") if payload.get("target_count") is not None
            else (existing or {}).get("target_count") or 1),
        "verify": _clean_verify(
            payload.get("verify") if payload.get("verify") is not None
            else (existing or {}).get("verify")),
        "enabled": bool(payload.get("enabled") if payload.get("enabled")
                        is not None else (existing or {}).get("enabled", True)),
        "sort_order": int(payload.get("sort_order")
                          if payload.get("sort_order") is not None
                          else (existing or {}).get("sort_order") or 0),
        "unverifiable": _unverifiable(ttype),
        "updated_at": utcnow(),
        "updated_by": int(actor_id),
    }
    if "ends_at" in payload:
        ends_at = payload.get("ends_at")
        if ends_at in (None, ""):
            doc["ends_at"] = None
        elif isinstance(ends_at, datetime):
            doc["ends_at"] = ends_at
        else:
            try:
                parsed = datetime.fromisoformat(
                    str(ends_at).replace("Z", "+00:00"))
            except ValueError:
                raise ApiError(400, "BAD_ENDS_AT", "ends_at must be ISO time")
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=timezone.utc)
            doc["ends_at"] = parsed
    elif existing is not None:
        doc["ends_at"] = existing.get("ends_at")
    return doc


def _admin_task(task: dict, stats: dict | None = None) -> dict:
    stats = stats or {}
    return {
        "id": task["task_id"],
        "title": task.get("title") or "",
        "description": task.get("description") or "",
        "type": task.get("type"),
        "category": task.get("category"),
        "reward": int(task.get("reward") or 0),
        "target": task.get("target") or "",
        "target_count": int(task.get("target_count") or 1),
        "verify": task.get("verify") or {},
        "enabled": bool(task.get("enabled")),
        "deleted": bool(task.get("deleted")),
        "sort_order": int(task.get("sort_order") or 0),
        "unverifiable": _unverifiable(task.get("type")),
        "ends_at": iso(task.get("ends_at")),
        "created_at": iso(task.get("created_at")),
        "updated_at": iso(task.get("updated_at")),
        "stats": stats,
    }


async def admin_list() -> dict:
    tasks = await task_definitions.find(
        {"deleted": {"$ne": True}}
    ).sort([("sort_order", 1), ("created_at", 1)]).to_list(500)
    stats_rows = await task_claims.aggregate([
        {"$group": {
            "_id": {"task_id": "$task_id", "status": "$status"},
            "count": {"$sum": 1},
            "coins": {"$sum": {"$cond": [
                {"$eq": ["$status", "claimed"]}, "$reward", 0]}},
        }},
    ]).to_list(5000)
    stats: dict[str, dict] = {}
    for row in stats_rows:
        tid = row["_id"]["task_id"]
        status = row["_id"]["status"]
        entry = stats.setdefault(tid, {
            "started": 0, "claimable": 0, "claimed": 0, "coins_paid": 0,
        })
        if status in entry:
            entry[status] += int(row.get("count") or 0)
        entry["coins_paid"] += int(row.get("coins") or 0)

    referral_counts = await referral_rewards.aggregate([
        {"$group": {"_id": "$status", "count": {"$sum": 1},
                    "coins": {"$sum": {"$cond": [
                        {"$eq": ["$status", "credited"]}, "$reward", 0]}}}},
    ]).to_list(10)
    referrals = {"credited": 0, "flagged": 0, "capped": 0, "coins_paid": 0}
    for row in referral_counts:
        key = row["_id"]
        if key in referrals:
            referrals[key] = int(row.get("count") or 0)
        referrals["coins_paid"] += int(row.get("coins") or 0)

    return {
        "enabled": settings.TASKS_ENABLED,
        "tasks": [_admin_task(t, stats.get(t["task_id"])) for t in tasks],
        "referrals": referrals,
        "limits": {
            "daily_cap": settings.TASKS_DAILY_COIN_CAP,
            "referral_reward": settings.TASKS_REFERRAL_REWARD,
            "referral_daily_cap": settings.TASKS_REFERRAL_DAILY_CAP,
            "referral_total_cap": settings.TASKS_REFERRAL_TOTAL_CAP,
        },
    }


async def admin_create(actor, payload: dict) -> dict:
    now = utcnow()
    task_id = _task_id()
    doc = _definition_doc(payload, task_id=task_id, actor_id=actor.id)
    doc.update({
        "task_id": task_id,
        "deleted": False,
        "created_at": now,
        "created_by": int(actor.id),
    })
    await task_definitions.insert_one(doc)
    await _audit(actor, "task_create", task_id,
                 {"title": doc["title"], "reward": doc["reward"]},
                 reason=str(payload.get("reason") or ""))
    return _admin_task(doc)


async def admin_update(actor, task_id: str, payload: dict) -> dict:
    existing = await task_definitions.find_one(
        {"task_id": task_id, "deleted": {"$ne": True}})
    if not existing:
        raise ApiError(404, "TASK_NOT_FOUND", "Task not found")
    doc = _definition_doc(payload, task_id=task_id, actor_id=actor.id,
                          existing=existing)
    await task_definitions.update_one(
        {"task_id": task_id}, {"$set": doc})
    merged = {**existing, **doc}
    await _audit(actor, "task_update", task_id,
                 {"title": merged.get("title"),
                  "enabled": merged.get("enabled")},
                 reason=str(payload.get("reason") or ""))
    return _admin_task(merged)


async def admin_set_enabled(actor, task_id: str, enabled: bool,
                            reason: str = "") -> dict:
    existing = await task_definitions.find_one(
        {"task_id": task_id, "deleted": {"$ne": True}})
    if not existing:
        raise ApiError(404, "TASK_NOT_FOUND", "Task not found")
    await task_definitions.update_one(
        {"task_id": task_id},
        {"$set": {"enabled": bool(enabled), "updated_at": utcnow(),
                  "updated_by": int(actor.id)}},
    )
    existing["enabled"] = bool(enabled)
    await _audit(actor, "task_enable" if enabled else "task_disable",
                 task_id, {"enabled": bool(enabled)}, reason=reason)
    return _admin_task(existing)


async def admin_delete(actor, task_id: str, reason: str = "") -> dict:
    existing = await task_definitions.find_one(
        {"task_id": task_id, "deleted": {"$ne": True}})
    if not existing:
        raise ApiError(404, "TASK_NOT_FOUND", "Task not found")
    await task_definitions.update_one(
        {"task_id": task_id},
        {"$set": {"deleted": True, "enabled": False,
                  "deleted_at": utcnow(), "deleted_by": int(actor.id),
                  "updated_at": utcnow()}},
    )
    await _audit(actor, "task_delete", task_id,
                 {"title": existing.get("title")}, reason=reason)
    return {"ok": True, "id": task_id}


async def admin_reorder(actor, order: list[str]) -> dict:
    if len(order) > 500:
        raise ApiError(400, "BAD_ORDER", "Too many tasks")
    now = utcnow()
    for index, task_id in enumerate(order):
        await task_definitions.update_one(
            {"task_id": task_id, "deleted": {"$ne": True}},
            {"$set": {"sort_order": index, "updated_at": now,
                      "updated_by": int(actor.id)}},
        )
    await _audit(actor, "task_reorder", None, {"order": order[:500]})
    return {"ok": True}


async def admin_activity(limit: int = 100) -> list[dict]:
    limit = max(1, min(int(limit), 200))
    docs = await admin_actions.find(
        {"action": {"$regex": "^task_"}}
    ).sort("created_at", -1).to_list(limit)
    return [{
        "id": str(doc.get("_id")),
        "action": doc.get("action"),
        "admin_id": doc.get("admin_id"),
        "admin_role": doc.get("admin_role"),
        "task_id": doc.get("target_task_id"),
        "reason": doc.get("reason"),
        "meta": doc.get("meta"),
        "created_at": iso(doc.get("created_at")),
    } for doc in docs]


async def admin_referrals(limit: int = 100, status: str = "") -> list[dict]:
    limit = max(1, min(int(limit), 200))
    query = {}
    if status in ("credited", "flagged", "capped"):
        query["status"] = status
    docs = await referral_rewards.find(query).sort(
        "created_at", -1).to_list(limit)
    ids = set()
    for doc in docs:
        ids.add(int(doc.get("referrer_id") or 0))
        ids.add(int(doc.get("invited_id") or 0))
    users = await miniapp_users.find(
        {"telegram_id": {"$in": list(ids)}},
        {"telegram_id": 1, "username": 1, "first_name": 1},
    ).to_list(len(ids) or 1)
    names = {int(u["telegram_id"]): (
        u.get("username") or u.get("first_name") or str(u["telegram_id"]))
        for u in users}
    return [{
        "referrer_id": doc.get("referrer_id"),
        "referrer": names.get(int(doc.get("referrer_id") or 0), ""),
        "invited_id": doc.get("invited_id"),
        "invited": names.get(int(doc.get("invited_id") or 0), ""),
        "code": doc.get("code"),
        "reward": doc.get("reward"),
        "status": doc.get("status"),
        "created_at": iso(doc.get("created_at")),
    } for doc in docs]
