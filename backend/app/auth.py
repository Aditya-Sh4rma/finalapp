import json
import hmac
import hashlib
from datetime import datetime, timezone
from urllib.parse import parse_qsl

from fastapi import Header, HTTPException, Request

from backend.app.config import settings


class TgUser:
    __slots__ = ("id", "first_name", "last_name", "username", "photo_url")

    def __init__(self, data: dict):
        self.id = int(data["id"])
        self.first_name = data.get("first_name") or ""
        self.last_name = data.get("last_name") or ""
        self.username = data.get("username") or ""
        self.photo_url = data.get("photo_url") or ""

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "first_name": self.first_name,
            "last_name": self.last_name,
            "username": self.username,
            "photo_url": self.photo_url,
        }


def validate_init_data(init_data: str) -> TgUser:
    """Validate Telegram Mini App initData per official spec.

    secret_key = HMAC_SHA256(key=b"WebAppData", msg=bot_token)
    hash       = HMAC_SHA256(key=secret_key,  msg=data_check_string)
    """
    if not init_data:
        raise HTTPException(status_code=401, detail="Missing initData")

    pairs = dict(parse_qsl(init_data, keep_blank_values=True))
    received_hash = pairs.pop("hash", None)
    if not received_hash:
        raise HTTPException(status_code=401, detail="Missing initData hash")

    data_check_string = "\n".join(f"{k}={v}" for k, v in sorted(pairs.items()))
    secret_key = hmac.new(b"WebAppData", settings.BOT_TOKEN.encode(), hashlib.sha256).digest()
    calculated = hmac.new(secret_key, data_check_string.encode(), hashlib.sha256).hexdigest()

    if not hmac.compare_digest(calculated, received_hash):
        raise HTTPException(status_code=401, detail="Invalid initData signature")

    auth_date = int(pairs.get("auth_date", "0"))
    now_ts = int(datetime.now(timezone.utc).timestamp())
    if auth_date and now_ts - auth_date > settings.AUTH_MAX_AGE_SECONDS:
        raise HTTPException(status_code=401, detail="initData expired")

    try:
        user_raw = json.loads(pairs.get("user", "{}"))
    except json.JSONDecodeError:
        raise HTTPException(status_code=401, detail="Invalid initData user")

    if not user_raw.get("id"):
        raise HTTPException(status_code=401, detail="Missing initData user")

    return TgUser(user_raw)


def _dev_user(request: Request) -> TgUser:
    dev_id = request.query_params.get("dev_id") or request.headers.get("X-Dev-Id")
    if not dev_id or not dev_id.lstrip("-").isdigit():
        raise HTTPException(
            status_code=401,
            detail="DEV_MODE requires ?dev_id=<telegram_id> (or X-Dev-Id header)",
        )
    return TgUser({
        "id": int(dev_id),
        "first_name": f"DevUser{dev_id}",
        "username": f"dev_{dev_id}",
    })


async def get_current_user(
    request: Request,
    authorization: str = Header(default=""),
) -> TgUser:
    if settings.DEV_MODE:
        auth = authorization.strip()
        if not (auth.startswith("tma ") and len(auth) > 4):
            return _dev_user(request)

    auth = authorization.strip()
    if not auth.startswith("tma "):
        raise HTTPException(
            status_code=401,
            detail="Expected Authorization: tma <initData>",
        )
    return validate_init_data(auth[4:].strip())
