import json
import hmac
import hashlib
import logging
from datetime import datetime, timezone, timedelta
from urllib.parse import parse_qsl

from fastapi import Header, HTTPException, Request
from pymongo.errors import DuplicateKeyError

from backend.app.config import settings
from backend.app.db import initdata_seen
from backend.app.utils import utcnow

DEV_AUTH_ERROR = "Dev auth requires ?dev_id= and ?dev_key="

logger = logging.getLogger(__name__)


class TgUser:
    __slots__ = ("id", "first_name", "last_name", "username", "photo_url",
                 "verified", "start_param")

    def __init__(self, data: dict, verified: bool = False,
                 start_param: str = ""):
        self.id = int(data["id"])
        self.first_name = data.get("first_name") or ""
        self.last_name = data.get("last_name") or ""
        self.username = data.get("username") or ""
        self.photo_url = data.get("photo_url") or ""
        self.verified = bool(verified)
        self.start_param = str(start_param or "")

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "first_name": self.first_name,
            "last_name": self.last_name,
            "username": self.username,
            "photo_url": self.photo_url,
        }


async def _remember_initdata(init_data: str, user_id: int,
                             auth_date: int) -> None:
    """Record the initData hash so it can never be replayed as another user.

    The same hash is intentionally reusable for the same Telegram user while
    its auth_date is still inside AUTH_MAX_AGE_SECONDS: the Mini App sends the
    same initData string on every API call.
    """
    pairs = dict(parse_qsl(init_data, keep_blank_values=True))
    received_hash = pairs.get("hash")
    if not received_hash:
        return

    now = utcnow()
    expires_at = now + timedelta(seconds=settings.AUTH_MAX_AGE_SECONDS)
    try:
        seen = await initdata_seen.find_one_and_update(
            {"hash": received_hash},
            {"$setOnInsert": {
                "hash": received_hash,
                "user_id": user_id,
                "auth_date": auth_date,
                "created_at": now,
                "expires_at": expires_at,
            }},
            upsert=True,
            return_document=True,
        )
    except DuplicateKeyError:
        seen = await initdata_seen.find_one({"hash": received_hash})

    if seen and int(seen.get("user_id") or 0) != user_id:
        logger.warning("initData replay rejected user=%s reason=hash_owner_mismatch",
                       user_id)
        raise HTTPException(status_code=401, detail="Invalid initData")


async def validate_init_data(init_data: str) -> TgUser:
    """Validate Telegram Mini App initData per official spec.

    secret_key = HMAC_SHA256(key=b"WebAppData", msg=bot_token)
    hash       = HMAC_SHA256(key=secret_key,  msg=data_check_string)
    """
    if not init_data:
        raise HTTPException(status_code=401, detail="Missing initData")
    if not settings.BOT_TOKEN:
        raise HTTPException(status_code=401,
                            detail="initData validation is not configured")

    pairs = dict(parse_qsl(init_data, keep_blank_values=True))
    received_hash = pairs.pop("hash", None)
    if not received_hash:
        raise HTTPException(status_code=401, detail="Missing initData hash")

    data_check_string = "\n".join(f"{k}={v}" for k, v in sorted(pairs.items()))
    secret_key = hmac.new(b"WebAppData", settings.BOT_TOKEN.encode(), hashlib.sha256).digest()
    calculated = hmac.new(secret_key, data_check_string.encode(), hashlib.sha256).hexdigest()

    if not hmac.compare_digest(calculated, received_hash):
        logger.warning("initData rejected reason=bad_signature")
        raise HTTPException(status_code=401, detail="Invalid initData signature")

    try:
        auth_date = int(pairs.get("auth_date") or "0")
    except (TypeError, ValueError):
        auth_date = 0
    if auth_date <= 0:
        raise HTTPException(status_code=401, detail="initData missing auth_date")

    now_ts = int(datetime.now(timezone.utc).timestamp())
    max_age = min(int(settings.AUTH_MAX_AGE_SECONDS),
                  int(settings.INITDATA_HARD_MAX_AGE_SECONDS))
    # A future auth_date would make ``now_ts - auth_date`` negative and keep
    # a stolen payload valid indefinitely. Allow only a small clock skew.
    if auth_date > now_ts + 60:
        logger.warning("initData rejected reason=future_auth_date")
        raise HTTPException(status_code=401,
                            detail="initData auth_date is in the future")
    if now_ts - auth_date > max_age:
        logger.warning("initData rejected reason=expired")
        raise HTTPException(status_code=401, detail="initData expired")

    try:
        user_raw = json.loads(pairs.get("user", "{}"))
    except json.JSONDecodeError:
        raise HTTPException(status_code=401, detail="Invalid initData user")

    if not user_raw.get("id"):
        raise HTTPException(status_code=401, detail="Missing initData user")

    tg_user = TgUser(user_raw, verified=True,
                     start_param=pairs.get("start_param", ""))
    await _remember_initdata(init_data, tg_user.id, auth_date)
    return tg_user


def dev_auth_from_values(dev_id: str | None, dev_key: str | None) -> TgUser:
    if not settings.DEV_KEY:
        raise HTTPException(
            status_code=401,
            detail="Dev auth requires DEV_KEY on the server",
        )
    if not dev_id or not dev_id.lstrip("-").isdigit() or not dev_key:
        raise HTTPException(status_code=401, detail=DEV_AUTH_ERROR)
    if not hmac.compare_digest(str(dev_key), settings.DEV_KEY):
        raise HTTPException(status_code=401, detail=DEV_AUTH_ERROR)

    return TgUser({
        "id": int(dev_id),
        "first_name": f"DevUser{dev_id}",
        "username": f"dev_{dev_id}",
    }, verified=False)


def _dev_user(request: Request) -> TgUser:
    dev_id = request.query_params.get("dev_id") or request.headers.get("X-Dev-Id")
    dev_key = request.query_params.get("dev_key") or request.headers.get("X-Dev-Key")
    user = dev_auth_from_values(dev_id, dev_key)
    # Development-only launch parameter so referral flows can be exercised
    # without a real Telegram client. Production always reads initData.
    user.start_param = (
        request.query_params.get("startapp")
        or request.query_params.get("start_param")
        or ""
    )
    return user


async def _reject_banned(user_id: int) -> None:
    """Stop a suspended account on every authenticated request.

    The ban flag lives in the Mini-App database and is re-read here rather
    than trusted from a token, so an in-flight session cannot outlive a ban.
    """
    try:
        from backend.app.db import miniapp_users

        doc = await miniapp_users.find_one(
            {"telegram_id": int(user_id)}, {"banned": 1})
    except RuntimeError:
        # MongoDB is not connected (unit tests / misconfigured bootstrap);
        # authentication itself already failed in that case.
        return
    if doc and doc.get("banned"):
        raise HTTPException(status_code=403, detail="This account is suspended")


async def get_current_user(
    request: Request,
    authorization: str = Header(default=""),
) -> TgUser:
    auth = authorization.strip()
    if settings.DEV_MODE and not (auth.startswith("tma ") and len(auth) > 4):
        user = _dev_user(request)
        await _reject_banned(user.id)
        return user

    if not auth.startswith("tma "):
        raise HTTPException(
            status_code=401,
            detail="Expected Authorization: tma <initData>",
        )
    user = await validate_init_data(auth[4:].strip())
    await _reject_banned(user.id)
    return user
