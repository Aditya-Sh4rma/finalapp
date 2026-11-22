"""Owner/Admin/Moderator panel operations.

Every function receives the already-authenticated ``AdminActor``. Permission
checks happen in the router dependency, so these functions only enforce the
business safety rules that are specific to the action (target protections,
optimistic counts, transaction boundaries, idempotency and audit logging).

Nothing here trusts a Telegram ID or role sent by the client.
"""
import asyncio
import logging
import re
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from bson import ObjectId
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError, OperationFailure

from backend.app import rbac
from backend.app import status
from backend.app.db import (
    admin_actions,
    auctions,
    character_locks,
    chat_reports,
    global_messages,
    miniapp_users,
    star_payments,
    trades,
    users,
)
from backend.app.services import premium_payments
from backend.app.services.profile_view import profile_card_map
from backend.app.utils import ApiError, clean_username, iso, utcnow

logger = logging.getLogger(__name__)

REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
MAX_REASON = 300
RESOLVED_STATUSES = ("resolved", "dismissed")
PREMIUM_MANUAL_DAYS = (30, 90)

_premium_locks: dict[int, asyncio.Lock] = {}
_harem_locks: dict[int, asyncio.Lock] = {}


def _lock(bucket: dict[int, asyncio.Lock], user_id: int) -> asyncio.Lock:
    return bucket.setdefault(int(user_id), asyncio.Lock())


def _reason(value: str | None) -> str:
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", value or "").strip()[:MAX_REASON]


def _as_dt(value) -> datetime | None:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    return None


def _display_name(doc: dict | None, user_id: int | None = None) -> str:
    doc = doc or {}
    name = (
        (doc.get("display_name") or "").strip()
        or (doc.get("first_name") or "").strip()
        or clean_username(doc.get("username"), user_id or doc.get("telegram_id"))
        or ""
    )
    if name:
        return name
    return f"Player {user_id}" if user_id else "Player"


def _premium_source_label(source: str | None) -> str:
    if source == "manual":
        return "Manually granted"
    if source == "telegram_stars":
        return "Telegram Stars"
    return "Legacy record"


def _premium_state(doc: dict | None) -> str:
    doc = doc or {}
    if status.is_premium(doc):
        return "active"
    if doc.get("premium_revoked_at"):
        return "revoked"
    if status.premium_expires_at(doc):
        return "expired"
    return "inactive"


def _active_premium_filter(now: datetime) -> dict:
    """Mongo equivalent of ``status.is_premium`` for dashboard counts."""
    return {
        "$or": [
            {"premium_expires_at": {"$gt": now}},
            {"premium_expires_at": None, "premium_until": {"$gt": now}},
            {
                "premium_expires_at": None,
                "premium_until": None,
                "premium_active": True,
            },
        ]
    }


# ---------------------------------------------------------------------------
# Idempotent audit records
# ---------------------------------------------------------------------------
async def _claim_operation(actor: rbac.AdminActor, action: str,
                           target_id: int | None, reason: str,
                           request_id: str | None) -> dict:
    """Insert the audit row first; a retried request id is recognised even
    when two requests arrive at the same time."""
    if request_id is not None and not REQUEST_ID_RE.match(request_id):
        raise ApiError(400, "INVALID_REQUEST_ID",
                       "request_id must be 8-64 letters, digits, '_' or '-'")

    doc = {
        "admin_id": int(actor.id),
        "admin_role": actor.role,
        "action": action,
        "target_id": int(target_id) if target_id is not None else None,
        "reason": reason or None,
        "result": "pending",
        "meta": None,
        "error": None,
        "created_at": utcnow(),
    }
    if request_id:
        doc["request_id"] = request_id

    try:
        res = await admin_actions.insert_one(doc)
    except DuplicateKeyError:
        existing = await admin_actions.find_one({"request_id": request_id})
        if (not existing
                or int(existing.get("admin_id") or 0) != actor.id
                or existing.get("action") != action
                or existing.get("target_id") != doc["target_id"]):
            raise ApiError(409, "REQUEST_ID_REUSED",
                           "That operation id was already used")
        return {"_id": existing["_id"], "doc": existing, "duplicate": True}

    return {"_id": res.inserted_id, "doc": doc, "duplicate": False}


def _duplicate_response(claim: dict) -> dict:
    doc = claim["doc"]
    if doc.get("result") == "pending":
        raise ApiError(409, "OPERATION_IN_PROGRESS",
                       "That operation is still being processed")
    if doc.get("result") != "success":
        raise ApiError(409, "OPERATION_ALREADY_FAILED",
                       doc.get("error") or "That operation already failed")
    meta = dict(doc.get("meta") or {})
    meta["duplicate"] = True
    return meta


async def _finish(claim: dict, *, result: str, meta: dict | None = None,
                  error: str | None = None) -> None:
    if claim.get("duplicate"):
        return
    await admin_actions.update_one(
        {"_id": claim["_id"]},
        {"$set": {
            "result": result,
            "meta": meta or None,
            "error": (error or "")[:400] or None,
            "finished_at": utcnow(),
        }},
    )


async def _run_operation(actor, action, target_id, reason, request_id, fn):
    """Run a write with an immutable audit row and request-id deduplication."""
    claim = await _claim_operation(actor, action, target_id, reason, request_id)
    if claim.get("duplicate"):
        return _duplicate_response(claim)
    try:
        result = await fn()
    except ApiError as exc:
        await _finish(claim, result="failed", error=exc.detail)
        raise
    except Exception:
        await _finish(claim, result="failed", error="internal error")
        logger.exception("admin action failed action=%s admin=%s target=%s",
                         action, actor.id, target_id)
        raise ApiError(500, "ACTION_FAILED", "The operation could not be completed")
    await _finish(claim, result="success", meta=result)
    return result


# ---------------------------------------------------------------------------
# Shared lookups
# ---------------------------------------------------------------------------
async def _target_docs(target_id: int) -> tuple[dict, dict]:
    mini = await miniapp_users.find_one({"telegram_id": int(target_id)})
    bot = await users.find_one({"id": int(target_id)}, {
        "id": 1, "username": 1, "first_name": 1,
        "character_count": 1, "characters": 1, "favorites": 1,
    })
    if not mini and not bot:
        raise ApiError(404, "USER_NOT_FOUND", "No user found with that Telegram ID")
    return mini or {}, bot or {}


def _ensure_target_not_self(actor: rbac.AdminActor, target_id: int) -> None:
    if int(target_id) == int(actor.id):
        raise ApiError(403, "SELF_TARGET", "You cannot perform this action on yourself")


async def _ensure_target_not_owner(target_id: int) -> None:
    if rbac.is_owner(int(target_id)):
        raise ApiError(403, "OWNER_PROTECTED",
                       "Owner accounts cannot be changed from the panel")


async def _ensure_staff_target(actor: rbac.AdminActor, target_id: int,
                               *, for_ban: bool = False) -> str | None:
    """Admins may not touch staff. Owner may target non-owner staff."""
    role = await rbac.resolve_role(int(target_id))
    if role == rbac.OWNER:
        raise ApiError(403, "OWNER_PROTECTED",
                       "Owner accounts cannot be changed from the panel")
    if role is not None and actor.role != rbac.OWNER:
        raise ApiError(403, "STAFF_PROTECTED",
                       "Only the Owner can act on a staff member")
    return role


async def _profile(uid: int, fallback: dict | None = None) -> dict:
    cards = await profile_card_map([int(uid)], fallback_docs={
        int(uid): fallback or {"telegram_id": int(uid)}
    })
    return cards.get(int(uid)) or {
        "id": int(uid), "name": f"Player {uid}", "username": "",
        "photo_url": None, "badge": None,
    }


async def _harem_stats(target_id: int, bot_doc: dict | None = None) -> dict:
    if bot_doc is None:
        bot_doc = await users.find_one({"id": int(target_id)}, {
            "characters": 1, "character_count": 1}) or {}
    entries = [e for e in (bot_doc.get("characters") or [])
               if int(e.get("count") or 0) > 0]
    distinct = len({int(e.get("id")) for e in entries if e.get("id") is not None})
    copies = sum(int(e.get("count") or 0) for e in entries)

    active_locks = await character_locks.count_documents(
        {"user_id": int(target_id), "status": "active"})
    active_auctions = await auctions.count_documents(
        {"seller_id": int(target_id), "status": "active"})
    pending_trades = await trades.count_documents({
        "status": "pending",
        "$or": [{"initiator_id": int(target_id)},
                {"partner_id": int(target_id)}],
    })
    mini = await miniapp_users.find_one(
        {"telegram_id": int(target_id)}, {"pinned_character_ids": 1}) or {}
    pinned = mini.get("pinned_character_ids") or []
    return {
        "characters": distinct,
        "copies": copies,
        "pinned": len(pinned),
        "active_locks": active_locks,
        "active_auctions": active_auctions,
        "pending_trades": pending_trades,
        "blocked": bool(active_locks or active_auctions or pending_trades),
    }


# ---------------------------------------------------------------------------
# Dashboard
# ---------------------------------------------------------------------------
async def dashboard() -> dict:
    now = utcnow()
    total_users = await miniapp_users.count_documents({})
    premium_users = await miniapp_users.count_documents(
        _active_premium_filter(now))
    pending_reports = await chat_reports.count_documents(
        {"status": {"$nin": list(RESOLVED_STATUSES)}})
    return {
        "total_users": int(total_users),
        "premium_users": int(premium_users),
        "pending_reports": int(pending_reports),
        "generated_at": iso(now),
    }


# ---------------------------------------------------------------------------
# Users / bans
# ---------------------------------------------------------------------------
async def find_user(target_id: int) -> dict:
    mini, bot = await _target_docs(target_id)
    role = await rbac.resolve_role(target_id)
    harem = await _harem_stats(target_id, bot)
    card = await _profile(target_id, {
        **bot, "telegram_id": target_id, "display_name": mini.get("display_name"),
    })
    source = mini.get("premium_source")
    if not source and status.is_premium(mini):
        source = "telegram_stars" if await star_payments.find_one(
            {"user_id": int(target_id)}, {"_id": 1}) else "unknown"
    return {
        "telegram_id": int(target_id),
        "name": card.get("name") or _display_name(mini or bot, target_id),
        "username": clean_username(
            mini.get("username") or bot.get("username"), target_id),
        "photo_url": card.get("photo_url"),
        "badge": card.get("badge"),
        "registered": bool(mini),
        "role": role,
        "role_label": rbac.role_label(role),
        "banned": bool(mini.get("banned")),
        "ban_reason": mini.get("ban_reason") or "",
        "banned_at": iso(_as_dt(mini.get("banned_at"))),
        "banned_by": mini.get("banned_by"),
        "premium": {
            "active": status.is_premium(mini),
            "state": _premium_state(mini),
            "since": iso(_as_dt(mini.get("premium_since"))),
            "expires_at": iso(status.premium_expires_at(mini)),
            "source": source or None,
            "source_label": _premium_source_label(source),
        },
        "coins": int(mini.get("coins") or 0),
        "harem": harem,
        "created_at": iso(_as_dt(mini.get("created_at"))),
    }


async def set_ban(actor: rbac.AdminActor, target_id: int, banned: bool,
                  reason: str, request_id: str | None) -> dict:
    reason = _reason(reason)
    mini, bot = await _target_docs(target_id)
    _ensure_target_not_self(actor, target_id)
    target_role = await _ensure_staff_target(actor, target_id, for_ban=True)
    if target_role is not None and not reason:
        raise ApiError(400, "REASON_REQUIRED",
                       "A reason is required when acting on a staff member")

    action = "ban" if banned else "unban"

    async def _apply():
        # Re-read inside the operation so two admins racing on the same
        # account cannot both claim to have changed the ban state.
        current = await miniapp_users.find_one(
            {"telegram_id": int(target_id)}) or mini
        if bool(current.get("banned")) is banned:
            return {
                "ok": True, "telegram_id": int(target_id),
                "banned": banned, "unchanged": True,
            }
        now = utcnow()
        fields = {
            "banned": banned,
            "ban_updated_at": now,
            "ban_updated_by": int(actor.id),
        }
        if banned:
            fields.update({
                "banned_at": now,
                "banned_by": int(actor.id),
                "ban_reason": reason or None,
            })
        else:
            fields.update({
                "ban_released_at": now,
                "ban_released_by": int(actor.id),
                "ban_release_reason": reason or None,
            })
        await miniapp_users.update_one(
            {"telegram_id": int(target_id)},
            {
                "$set": fields,
                "$setOnInsert": {
                    "telegram_id": int(target_id),
                    "username": clean_username(
                        (current or bot).get("username"), target_id),
                    "first_name": (current or bot).get("first_name") or "",
                    "coins": 0,
                    "created_at": now,
                },
            },
            upsert=True,
        )
        return {"ok": True, "telegram_id": int(target_id), "banned": banned}

    return await _run_operation(
        actor, action, target_id, reason, request_id, _apply)


# ---------------------------------------------------------------------------
# Harem
# ---------------------------------------------------------------------------
async def harem_summary(target_id: int) -> dict:
    _mini, bot = await _target_docs(target_id)
    stats = await _harem_stats(target_id, bot)
    return {"telegram_id": int(target_id), **stats}


async def _clear_bot_harem(target_id: int, *, expected_collection=None,
                           expected_count=None) -> int:
    """Clear only this user's ownership document.

    The character array and count live in one document, so the update itself
    is atomic. When a preview was taken, the update is conditional on that
    exact collection, closing the race with a concurrent spin, trade or sale.
    A transaction is used when the deployment supports it; on a standalone
    MongoDB the same single-document update is still all-or-nothing.
    """
    from backend.app import db as db_module

    flt = {"id": int(target_id)}
    if expected_collection is not None:
        flt["characters"] = expected_collection
    if expected_count is not None:
        flt["character_count"] = int(expected_count)
    update = {
        "$set": {
            "characters": [],
            "character_count": 0,
            "favorites": [],
            "updated_at": utcnow(),
        }
    }
    client = getattr(db_module, "bot_client", None)
    if client is None:
        res = await users.update_one(flt, update)
        return int(res.modified_count)

    session = None
    try:
        session = await client.start_session()
        async with session.start_transaction():
            res = await users.update_one(flt, update, session=session)
        return int(res.modified_count)
    except (OperationFailure, NotImplementedError) as exc:
        logger.warning("harem transaction unavailable, using atomic update: %s",
                       exc)
        if session is not None:
            try:
                await session.end_session()
            except Exception:
                pass
            session = None
        res = await users.update_one(flt, update)
        return int(res.modified_count)
    finally:
        if session is not None:
            try:
                await session.end_session()
            except Exception:
                pass


async def delete_harem(actor: rbac.AdminActor, target_id: int,
                       expected_characters: int, reason: str,
                       request_id: str | None) -> dict:
    reason = _reason(reason)
    _mini, bot = await _target_docs(target_id)
    _ensure_target_not_self(actor, target_id)
    await _ensure_staff_target(actor, target_id)

    async def _apply():
        lock = _lock(_harem_locks, target_id)
        async with lock:
            current_bot = await users.find_one({"id": int(target_id)}, {
                "characters": 1, "character_count": 1}) or {}
            stats = await _harem_stats(target_id, current_bot)
            if stats["blocked"]:
                raise ApiError(
                    409, "HAREM_LOCKED",
                    "This user has active auctions, trades or locked copies. "
                    "Resolve those first.")
            if int(stats["characters"]) != int(expected_characters):
                raise ApiError(
                    409, "HAREM_CHANGED",
                    "The collection changed after preview. Review the count again.")
            if int(expected_characters) <= 0:
                raise ApiError(409, "HAREM_EMPTY", "This user has no characters")

            cleared = await _clear_bot_harem(
                target_id,
                expected_collection=current_bot.get("characters") or [],
                expected_count=current_bot.get("character_count"),
            )
            if not cleared:
                raise ApiError(
                    409, "HAREM_CHANGED",
                    "The collection changed while deleting. Review it again.")

            # Re-read to guarantee the operation really cleared the document.
            after = await users.find_one({"id": int(target_id)}, {
                "characters": 1}) or {}
            if after.get("characters"):
                raise ApiError(500, "HAREM_DELETE_INCOMPLETE",
                               "The collection could not be fully cleared")

            try:
                await miniapp_users.update_one(
                    {"telegram_id": int(target_id)},
                    {"$set": {"pinned_character_ids": []}},
                )
            except Exception:
                logger.warning("pinned ids cleanup failed user=%s", target_id)

            return {
                "ok": True,
                "telegram_id": int(target_id),
                "deleted_characters": int(stats["characters"]),
                "deleted_copies": int(stats["copies"]),
            }

    return await _run_operation(
        actor, "harem_delete", target_id, reason, request_id, _apply)


# ---------------------------------------------------------------------------
# Premium
# ---------------------------------------------------------------------------
async def _star_user_ids(ids: list[int]) -> set[int]:
    if not ids:
        return set()
    found: set[int] = set()
    try:
        async for row in star_payments.find(
                {"user_id": {"$in": [int(x) for x in ids]}}, {"user_id": 1}):
            found.add(int(row["user_id"]))
    except Exception:
        logger.warning("could not hydrate premium sources", exc_info=True)
    return found


def _serialize_premium(doc: dict, stars: set[int]) -> dict:
    uid = int(doc["telegram_id"])
    source = doc.get("premium_source")
    if source not in ("manual", "telegram_stars"):
        source = "telegram_stars" if uid in stars else "unknown"
    return {
        "telegram_id": uid,
        "name": _display_name(doc, uid),
        "username": clean_username(doc.get("username"), uid),
        "state": _premium_state(doc),
        "active": status.is_premium(doc),
        "since": iso(_as_dt(doc.get("premium_since"))),
        "expires_at": iso(status.premium_expires_at(doc)),
        "source": source,
        "source_label": _premium_source_label(source),
        "granted_by": doc.get("premium_granted_by"),
        "grant_reason": doc.get("premium_grant_reason") or "",
        "revoked_at": iso(_as_dt(doc.get("premium_revoked_at"))),
        "revoked_by": doc.get("premium_revoked_by"),
        "revoke_reason": doc.get("premium_revoke_reason") or "",
    }


async def list_premium(page: int, limit: int, telegram_id: int | None) -> dict:
    if telegram_id is not None:
        doc = await miniapp_users.find_one({"telegram_id": int(telegram_id)})
        if not doc:
            _mini, bot = await _target_docs(telegram_id)
            doc = {
                "telegram_id": int(telegram_id),
                "first_name": bot.get("first_name"),
                "username": bot.get("username"),
                "premium_active": False,
            }
        stars = await _star_user_ids([int(telegram_id)])
        return {"items": [_serialize_premium(doc, stars)], "total": 1,
                "page": 1, "limit": 1}

    flt = {"$or": [
        {"premium_active": True},
        {"premium_expires_at": {"$ne": None}},
        {"premium_until": {"$ne": None}},
        {"premium_since": {"$ne": None}},
        {"premium_source": {"$in": ["manual", "telegram_stars"]}},
    ]}
    total = await miniapp_users.count_documents(flt)
    cursor = (
        miniapp_users.find(flt, {
            "telegram_id": 1, "first_name": 1, "display_name": 1,
            "username": 1, "premium_active": 1, "premium_since": 1,
            "premium_expires_at": 1, "premium_until": 1, "premium_source": 1,
            "premium_granted_by": 1, "premium_grant_reason": 1,
            "premium_revoked_at": 1, "premium_revoked_by": 1,
            "premium_revoke_reason": 1,
        })
        .sort("premium_expires_at", -1)
        .skip(max(0, page - 1) * limit)
        .limit(limit)
    )
    rows = [row async for row in cursor]
    stars = await _star_user_ids([int(r["telegram_id"]) for r in rows])
    return {
        "items": [_serialize_premium(r, stars) for r in rows],
        "total": int(total), "page": page, "limit": limit,
    }


async def grant_premium(actor: rbac.AdminActor, target_id: int, days: int,
                        reason: str, request_id: str | None) -> dict:
    reason = _reason(reason)
    if int(days) not in PREMIUM_MANUAL_DAYS:
        raise ApiError(400, "INVALID_DURATION", "Choose 30 or 90 days")
    mini, _bot = await _target_docs(target_id)
    _ensure_target_not_self(actor, target_id)
    await _ensure_staff_target(actor, target_id)

    async def _apply():
        lock = _lock(_premium_locks, target_id)
        async with lock:
            doc = await miniapp_users.find_one(
                {"telegram_id": int(target_id)}) or mini
            now = utcnow()
            active = status.is_premium(doc)
            current_expiry = status.premium_expires_at(doc)
            if active and current_expiry is None:
                raise ApiError(409, "LIFETIME_PREMIUM",
                               "This user already has lifetime Premium")
            base = current_expiry if active and current_expiry and \
                current_expiry > now else now
            expires = base + timedelta(days=int(days))
            fields = {
                "premium_active": True,
                "premium_since": _as_dt(doc.get("premium_since")) or now,
                "premium_expires_at": expires,
                "premium_until": expires,
                "premium_source": "manual",
                "premium_source_updated_at": now,
                "premium_granted_by": int(actor.id),
                "premium_granted_at": now,
                "premium_grant_reason": reason or "Manually granted",
                "premium_revoked_at": None,
                "premium_revoked_by": None,
                "premium_revoke_reason": None,
            }
            if doc.get("badge_selected") in (None, ""):
                fields["badge_selected"] = status.DEFAULT_PREMIUM_BADGE
            await miniapp_users.update_one(
                {"telegram_id": int(target_id)},
                {
                    "$set": fields,
                    "$setOnInsert": {
                        "telegram_id": int(target_id),
                        "username": clean_username(doc.get("username"), target_id),
                        "first_name": doc.get("first_name") or "",
                        "coins": 0,
                        "created_at": now,
                    },
                },
                upsert=True,
            )
            return {
                "ok": True,
                "telegram_id": int(target_id),
                "days": int(days),
                "active": True,
                "since": iso(fields["premium_since"]),
                "expires_at": iso(expires),
                "source": "manual",
                "source_label": _premium_source_label("manual"),
                "granted_by": int(actor.id),
            }

    return await _run_operation(
        actor, "premium_grant", target_id, reason, request_id, _apply)


async def revoke_premium(actor: rbac.AdminActor, target_id: int,
                         reason: str, request_id: str | None) -> dict:
    reason = _reason(reason)
    mini, _bot = await _target_docs(target_id)
    _ensure_target_not_self(actor, target_id)
    await _ensure_staff_target(actor, target_id)

    async def _apply():
        lock = _lock(_premium_locks, target_id)
        async with lock:
            doc = await miniapp_users.find_one(
                {"telegram_id": int(target_id)}) or mini
            if not status.is_premium(doc):
                raise ApiError(409, "PREMIUM_NOT_ACTIVE",
                               "This user does not have active Premium")
            previous_expiry = status.premium_expires_at(doc)
            previous_source = doc.get("premium_source")
            await premium_payments.revoke_premium(
                target_id, revoked_by=actor.id,
                reason=reason or "Revoked by admin")
            return {
                "ok": True,
                "telegram_id": int(target_id),
                "active": False,
                "previous_expires_at": iso(previous_expiry),
                "previous_source": previous_source,
                "payment_history_preserved": True,
            }

    return await _run_operation(
        actor, "premium_revoke", target_id, reason, request_id, _apply)


# ---------------------------------------------------------------------------
# Reports
# ---------------------------------------------------------------------------
def _oid(raw: str) -> ObjectId | None:
    try:
        return ObjectId(str(raw))
    except Exception:
        return None


async def _render_report(report: dict, *, with_context: bool = True) -> dict:
    mid = str(report.get("message_id") or "")
    oid = _oid(mid)
    message = await global_messages.find_one({"_id": oid}) if oid else None
    snapshot = report.get("message_snapshot") or {}

    sender_id = report.get("message_user_id") or (
        message or snapshot).get("user_id")
    reporter_id = report.get("reporter_id")
    ids = [x for x in (sender_id, reporter_id) if x]
    cards = await profile_card_map(ids)

    if message and not message.get("deleted"):
        text = message.get("text")
        mtype = message.get("message_type", "text")
        deleted = False
        created_at = message.get("created_at")
        sticker_id = message.get("sticker_id")
    else:
        # Fall back to the immutable snapshot captured when the report was
        # filed. A sender deleting their message must not erase evidence.
        text = snapshot.get("text") if snapshot else (
            message.get("text") if message else None)
        mtype = snapshot.get("message_type") or (
            message.get("message_type", "text") if message else "text")
        deleted = True
        created_at = snapshot.get("created_at") or (
            message.get("created_at") if message else None)
        sticker_id = snapshot.get("sticker_id") or (
            message.get("sticker_id") if message else None)

    context = []
    if with_context and message and message.get("created_at"):
        before = global_messages.find(
            {"created_at": {"$lt": message["created_at"]}}
        ).sort("created_at", -1).limit(2)
        after = global_messages.find(
            {"created_at": {"$gt": message["created_at"]}}
        ).sort("created_at", 1).limit(2)
        rows = [r async for r in before] + [message] + [r async for r in after]
        rows.sort(key=lambda r: r.get("created_at") or utcnow())
        ctx_ids = [r.get("user_id") for r in rows if r.get("user_id")]
        ctx_cards = await profile_card_map(ctx_ids)
        for row in rows:
            card = ctx_cards.get(row.get("user_id")) or {}
            context.append({
                "id": str(row["_id"]),
                "user_id": row.get("user_id"),
                "name": card.get("name") or "Player",
                "text": row.get("text"),
                "message_type": row.get("message_type", "text"),
                "deleted": bool(row.get("deleted")),
                "created_at": iso(row.get("created_at")),
                "is_reported": str(row["_id"]) == mid,
            })

    sender_card = cards.get(sender_id) or {}
    reporter_card = cards.get(reporter_id) or {}
    return {
        "id": str(report["_id"]),
        "status": report.get("status") or "pending",
        "reason": report.get("reason") or "",
        "created_at": iso(report.get("created_at")),
        "reporter": {
            "telegram_id": reporter_id,
            "name": reporter_card.get("name") or f"Player {reporter_id}",
            "username": reporter_card.get("username") or "",
        },
        "sender": {
            "telegram_id": sender_id,
            "name": sender_card.get("name") or f"Player {sender_id}",
            "username": sender_card.get("username") or "",
        },
        "message": {
            "id": mid or None,
            "text": text,
            "message_type": mtype,
            "sticker_id": sticker_id,
            "deleted": deleted,
            "created_at": iso(created_at),
        },
        "context": context,
        "resolution": report.get("resolution"),
        "handled_by": report.get("handled_by"),
        "handled_at": iso(report.get("handled_at")),
        "handling_reason": report.get("handling_reason") or "",
    }


async def list_reports(status_filter: str, page: int, limit: int) -> dict:
    flt: dict = {}
    if status_filter == "pending":
        flt = {"status": {"$nin": list(RESOLVED_STATUSES)}}
    elif status_filter in RESOLVED_STATUSES:
        flt = {"status": status_filter}
    elif status_filter != "all":
        raise ApiError(400, "INVALID_STATUS", "Unknown report status")

    total = await chat_reports.count_documents(flt)
    cursor = (
        chat_reports.find(flt)
        .sort("created_at", -1)
        .skip(max(0, page - 1) * limit)
        .limit(limit)
    )
    rows = [row async for row in cursor]
    return {
        "items": [await _render_report(row) for row in rows],
        "total": int(total),
        "page": page,
        "limit": limit,
        "pending": await chat_reports.count_documents(
            {"status": {"$nin": list(RESOLVED_STATUSES)}}),
    }


async def get_report(report_id: str) -> dict:
    oid = _oid(report_id)
    if not oid:
        raise ApiError(404, "REPORT_NOT_FOUND", "Report not found")
    report = await chat_reports.find_one({"_id": oid})
    if not report:
        raise ApiError(404, "REPORT_NOT_FOUND", "Report not found")
    return await _render_report(report)


async def _claim_report(report_oid: ObjectId, actor: rbac.AdminActor,
                        reason: str) -> dict:
    report = await chat_reports.find_one_and_update(
        {"_id": report_oid,
         "status": {"$nin": ["resolved", "dismissed", "processing"]}},
        {"$set": {
            "status": "processing",
            "processing_started_at": utcnow(),
            "handled_by": int(actor.id),
            "handling_reason": reason or None,
        }},
        return_document=ReturnDocument.AFTER,
    )
    if not report:
        raise ApiError(409, "REPORT_ALREADY_HANDLED",
                       "This report was already processed")
    return report


async def _resolve_reports_for_message(message_id: str, actor: rbac.AdminActor,
                                       resolution: str, reason: str) -> int:
    res = await chat_reports.update_many(
        {"message_id": str(message_id),
         "status": {"$nin": list(RESOLVED_STATUSES)}},
        {"$set": {
            "status": "resolved",
            "resolution": resolution,
            "handled_by": int(actor.id),
            "handled_at": utcnow(),
            "handling_reason": reason or None,
        }},
    )
    return int(res.modified_count)


async def _revert_report(report_oid: ObjectId) -> None:
    try:
        await chat_reports.update_one(
            {"_id": report_oid, "status": "processing"},
            {"$set": {"status": "pending"}, "$unset": {
                "processing_started_at": "", "handled_by": "",
                "handling_reason": ""}},
        )
    except Exception:
        logger.warning("could not revert report claim id=%s", report_oid)


async def delete_reported_message(actor: rbac.AdminActor, report_id: str,
                                  reason: str, request_id: str | None) -> dict:
    reason = _reason(reason)
    report_oid = _oid(report_id)
    if not report_oid:
        raise ApiError(404, "REPORT_NOT_FOUND", "Report not found")
    report = await chat_reports.find_one({"_id": report_oid})
    if not report:
        raise ApiError(404, "REPORT_NOT_FOUND", "Report not found")
    snapshot = report.get("message_snapshot") or {}
    target_id = report.get("message_user_id") or snapshot.get("user_id")
    if target_id is not None:
        target_id = int(target_id)
        _ensure_target_not_self(actor, target_id)
        await _ensure_staff_target(actor, target_id)
    mid = report.get("message_id")

    async def _apply():
        await _claim_report(report_oid, actor, reason)
        try:
            oid = _oid(mid)
            message = await global_messages.find_one(
                {"_id": oid}) if oid else None
            if not message:
                raise ApiError(404, "MESSAGE_NOT_FOUND",
                               "The reported message no longer exists")

            if not message.get("deleted"):
                await global_messages.update_one(
                    {"_id": oid},
                    {"$set": {
                        "deleted": True,
                        "text": None,
                        "sticker_url": None,
                        "sticker_id": None,
                        "sticker_pack_id": None,
                        "sticker_is_video": None,
                        "deleted_at": utcnow(),
                        "deleted_by": int(actor.id),
                        "deleted_reason": reason or "Reported message removed",
                    }},
                )
                await global_messages.update_many(
                    {"reply_to_message_id": str(mid)},
                    {"$set": {"reply_preview.deleted": True,
                              "reply_preview.text": ""}},
                )

            resolved = await _resolve_reports_for_message(
                mid, actor, "message_deleted", reason)
            return {
                "ok": True,
                "report_id": str(report_oid),
                "message_deleted": True,
                "reports_resolved": resolved,
            }
        except Exception:
            await _revert_report(report_oid)
            raise

    return await _run_operation(
        actor, "report_delete_message", target_id, reason, request_id, _apply)


async def ban_reported_sender(actor: rbac.AdminActor, report_id: str,
                              reason: str, request_id: str | None) -> dict:
    reason = _reason(reason)
    report_oid = _oid(report_id)
    if not report_oid:
        raise ApiError(404, "REPORT_NOT_FOUND", "Report not found")
    report = await chat_reports.find_one({"_id": report_oid})
    if not report:
        raise ApiError(404, "REPORT_NOT_FOUND", "Report not found")
    sender_id = report.get("message_user_id")
    mid = report.get("message_id")
    if not sender_id:
        raise ApiError(409, "MISSING_SENDER",
                       "The reported message has no sender")
    sender_id = int(sender_id)
    _ensure_target_not_self(actor, sender_id)
    await _ensure_staff_target(actor, sender_id, for_ban=True)
    await _target_docs(sender_id)

    async def _apply():
        await _claim_report(report_oid, actor, reason)
        try:
            now = utcnow()
            await miniapp_users.update_one(
                {"telegram_id": sender_id},
                {
                    "$set": {
                        "banned": True,
                        "banned_at": now,
                        "banned_by": int(actor.id),
                        "ban_reason": reason or "Banned from reported message",
                        "ban_updated_at": now,
                        "ban_updated_by": int(actor.id),
                    },
                    "$setOnInsert": {
                        "telegram_id": sender_id,
                        "coins": 0,
                        "created_at": now,
                    },
                },
                upsert=True,
            )
            resolved = await _resolve_reports_for_message(
                mid, actor, "sender_banned", reason)
            return {
                "ok": True,
                "report_id": str(report_oid),
                "sender_id": sender_id,
                "banned": True,
                "reports_resolved": resolved,
            }
        except Exception:
            await _revert_report(report_oid)
            raise

    return await _run_operation(
        actor, "report_ban_sender", sender_id, reason, request_id, _apply)


async def dismiss_report(actor: rbac.AdminActor, report_id: str,
                         reason: str, request_id: str | None) -> dict:
    reason = _reason(reason)
    report_oid = _oid(report_id)
    if not report_oid:
        raise ApiError(404, "REPORT_NOT_FOUND", "Report not found")
    report = await chat_reports.find_one({"_id": report_oid})
    if not report:
        raise ApiError(404, "REPORT_NOT_FOUND", "Report not found")

    async def _apply():
        now = utcnow()
        res = await chat_reports.update_one(
            {"_id": report_oid,
             "status": {"$nin": ["resolved", "dismissed", "processing"]}},
            {"$set": {
                "status": "dismissed",
                "resolution": "dismissed",
                "handled_by": int(actor.id),
                "handled_at": now,
                "handling_reason": reason or None,
            }},
        )
        if not res.modified_count:
            raise ApiError(409, "REPORT_ALREADY_HANDLED",
                           "This report was already processed")
        return {"ok": True, "report_id": str(report_oid),
                "dismissed": True}

    return await _run_operation(
        actor, "report_dismiss", report.get("message_user_id"), reason,
        request_id, _apply)


# ---------------------------------------------------------------------------
# Admin management
# ---------------------------------------------------------------------------
async def list_admins() -> dict:
    owners = []
    for uid in sorted(rbac.owner_ids()):
        # Owners are deployment-level and may never have opened the Mini App,
        # so their user document is optional here.
        mini = await miniapp_users.find_one({"telegram_id": uid}) or {}
        bot = await users.find_one(
            {"id": uid}, {"id": 1, "first_name": 1, "username": 1}) or {}
        card = await _profile(uid, {**bot, "telegram_id": uid,
                                    "display_name": mini.get("display_name")})
        owners.append({
            "telegram_id": uid,
            "name": card.get("name") or _display_name(mini or bot, uid),
            "username": clean_username(
                mini.get("username") or bot.get("username"), uid),
            "role": rbac.OWNER,
            "role_label": rbac.role_label(rbac.OWNER),
            "source": "deployment",
            "granted_at": None,
            "granted_by": None,
        })

    rows = []
    cursor = miniapp_users.find(
        {"$or": [{"role": {"$in": ["admin", "moderator"]}},
                 {"is_admin": True}]},
        {"telegram_id": 1, "first_name": 1, "display_name": 1,
         "username": 1, "role": 1, "is_admin": 1,
         "role_updated_at": 1, "role_updated_by": 1},
    ).sort("role_updated_at", -1)
    async for doc in cursor:
        uid = int(doc.get("telegram_id") or 0)
        if not uid or rbac.is_owner(uid):
            continue
        role = doc.get("role")
        if role not in ("admin", "moderator"):
            role = "admin" if doc.get("is_admin") is True else None
        if role is None:
            continue
        card = await _profile(uid, dict(doc))
        rows.append({
            "telegram_id": uid,
            "name": card.get("name") or _display_name(doc, uid),
            "username": clean_username(doc.get("username"), uid),
            "role": role,
            "role_label": rbac.role_label(role),
            "source": "panel",
            "granted_at": iso(_as_dt(doc.get("role_updated_at"))),
            "granted_by": doc.get("role_updated_by"),
        })
    return {"items": owners + rows,
            "owners": len(owners), "total": len(owners) + len(rows)}


async def promote_admin(actor: rbac.AdminActor, target_id: int, role: str,
                        reason: str, request_id: str | None) -> dict:
    reason = _reason(reason)
    if role not in ("admin", "moderator"):
        raise ApiError(400, "INVALID_ROLE", "Choose Admin or Moderator")
    _ensure_target_not_self(actor, target_id)
    await _ensure_target_not_owner(target_id)
    mini, _bot = await _target_docs(target_id)
    current = await rbac.resolve_role(target_id)
    if current == rbac.OWNER:
        raise ApiError(403, "OWNER_PROTECTED",
                       "Owner accounts cannot be changed from the panel")

    async def _apply():
        now = utcnow()
        previous = mini.get("role")
        if previous not in ("admin", "moderator"):
            previous = "admin" if mini.get("is_admin") is True else None
        if previous == role:
            return {"ok": True, "telegram_id": int(target_id),
                    "role": role, "unchanged": True}
        await miniapp_users.update_one(
            {"telegram_id": int(target_id)},
            {"$set": {
                "role": role,
                "is_admin": role == "admin",
                "role_updated_at": now,
                "role_updated_by": int(actor.id),
                "role_grant_reason": reason or None,
                "role_removed_at": None,
                "role_removed_by": None,
            }},
        )
        return {"ok": True, "telegram_id": int(target_id),
                "role": role, "previous_role": previous}

    return await _run_operation(
        actor, "admin_promote", target_id, reason, request_id, _apply)


async def remove_admin(actor: rbac.AdminActor, target_id: int,
                       reason: str, request_id: str | None) -> dict:
    reason = _reason(reason)
    _ensure_target_not_self(actor, target_id)
    await _ensure_target_not_owner(target_id)
    mini, _bot = await _target_docs(target_id)
    current = await rbac.resolve_role(target_id)
    if current not in ("admin", "moderator"):
        raise ApiError(409, "NOT_STAFF", "This user is not an Admin or Moderator")

    async def _apply():
        now = utcnow()
        previous = mini.get("role")
        if previous not in ("admin", "moderator"):
            previous = "admin" if mini.get("is_admin") is True else current
        await miniapp_users.update_one(
            {"telegram_id": int(target_id)},
            {
                "$set": {
                    "role": None,
                    "is_admin": False,
                    "role_removed_at": now,
                    "role_removed_by": int(actor.id),
                    "role_remove_reason": reason or None,
                },
                "$push": {"role_history": {
                    "role": previous,
                    "removed_at": now,
                    "removed_by": int(actor.id),
                    "reason": reason or None,
                }},
            },
        )
        return {"ok": True, "telegram_id": int(target_id),
                "removed_role": previous}

    return await _run_operation(
        actor, "admin_remove", target_id, reason, request_id, _apply)


# ---------------------------------------------------------------------------
# Immutable activity log
# ---------------------------------------------------------------------------
def _serialize_action(doc: dict) -> dict:
    return {
        "id": str(doc["_id"]),
        "admin_id": doc.get("admin_id"),
        "admin_role": doc.get("admin_role"),
        "action": doc.get("action"),
        "target_id": doc.get("target_id"),
        "reason": doc.get("reason") or "",
        "result": doc.get("result") or "",
        "error": doc.get("error") or "",
        "meta": doc.get("meta") or {},
        "created_at": iso(doc.get("created_at")),
        "finished_at": iso(doc.get("finished_at")),
    }


async def list_logs(page: int, limit: int, action: str | None,
                    admin_id: int | None, target_id: int | None) -> dict:
    flt: dict = {}
    if action:
        flt["action"] = action
    if admin_id is not None:
        flt["admin_id"] = int(admin_id)
    if target_id is not None:
        flt["target_id"] = int(target_id)
    total = await admin_actions.count_documents(flt)
    cursor = (
        admin_actions.find(flt)
        .sort("created_at", -1)
        .skip(max(0, page - 1) * limit)
        .limit(limit)
    )
    return {
        "items": [_serialize_action(row) async for row in cursor],
        "total": int(total),
        "page": page,
        "limit": limit,
    }
