import logging
from datetime import timedelta

import httpx

from backend.app.config import settings
from backend.app.db import miniapp_users
from backend.app.utils import utcnow

logger = logging.getLogger(__name__)

API = "https://api.telegram.org/bot{token}/{method}"

EDIT_WINDOW = settings.GLOBAL_NOTIF_EDIT_WINDOW
MAX_EDITS_PER_HOUR = settings.GLOBAL_NOTIF_MAX_EDITS


async def _bot_token() -> str | None:
    return settings.GAME_BOT_TOKEN or settings.BOT_TOKEN or None


async def _api(method: str, payload: dict) -> dict | None:
    token = await _bot_token()
    if not token:
        return None
    url = API.format(token=token, method=method)
    try:
        async with httpx.AsyncClient(timeout=10) as cli:
            r = await cli.post(url, json=payload)
            if r.status_code == 200:
                return r.json().get("result")
            logger.warning("bot_notify %s failed: %s", method, r.text[:200])
            return None
    except Exception:
        return None


def _deep_link() -> str:
    return f"https://t.me/{settings.BOT_USERNAME}/app?startapp=chat"


async def notify_global_reply(target_id: int, sender_name: str) -> None:
    try:
        await _notify_global_reply(target_id, sender_name)
    except Exception:
        logger.exception("notify_global_reply failed")


async def _notify_global_reply(target_id: int, sender_name: str) -> None:
    udoc = await miniapp_users.find_one(
        {"telegram_id": target_id},
        {"chat_notif_msg_id": 1, "chat_notif_count": 1,
         "chat_notif_at": 1, "chat_notif_edits": 1},
    )
    if udoc is None:
        return

    now = utcnow()
    msg_id = udoc.get("chat_notif_msg_id")
    count = udoc.get("chat_notif_count") or 0
    last_at = udoc.get("chat_notif_at")
    edits = udoc.get("chat_notif_edits") or []

    can_edit = (
        msg_id
        and last_at
        and (now - last_at) < timedelta(seconds=EDIT_WINDOW)
    )

    if can_edit:
        count += 1
        new_text = _msg_text(sender_name, count)
        res = await _api("editMessageText", {
            "chat_id": target_id,
            "message_id": msg_id,
            "text": new_text,
            "parse_mode": "HTML",
            "reply_markup": {"inline_keyboard": [[
                {"text": "💬 Open Global Chat", "url": _deep_link()}
            ]]},
        })
        if res:
            await miniapp_users.update_one(
                {"telegram_id": target_id},
                {"$set": {"chat_notif_count": count, "chat_notif_at": now}},
            )
            return
        msg_id = None

    sent = await _api("sendMessage", {
        "chat_id": target_id,
        "text": _msg_text(sender_name, 1),
        "parse_mode": "HTML",
        "reply_markup": {"inline_keyboard": [[
            {"text": "💬 Open Global Chat", "url": _deep_link()}
        ]]},
    })
    if not sent:
        return
    await miniapp_users.update_one(
        {"telegram_id": target_id},
        {"$set": {
            "chat_notif_msg_id": sent["message_id"],
            "chat_notif_count": 1,
            "chat_notif_at": now,
            "chat_notif_edits": [now.isoformat()],
        }},
    )


def _msg_text(sender_name: str, count: int) -> str:
    name = (sender_name or "Someone").strip()[:32]
    if count <= 1:
        return f"💬 <b>{_esc(name)}</b> replied to you in Global Chat!"
    return f"💬 <b>{_esc(name)}</b> replied to you in Global Chat — <b>{count} new replies</b>"


def _esc(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


async def reset_global_notif(target_id: int) -> None:
    try:
        await miniapp_users.update_one(
            {"telegram_id": target_id},
            {"$set": {
                "chat_notif_msg_id": None,
                "chat_notif_count": 0,
                "chat_notif_at": None,
                "chat_notif_edits": [],
            }},
        )
    except Exception:
        logger.exception("reset_global_notif failed")
