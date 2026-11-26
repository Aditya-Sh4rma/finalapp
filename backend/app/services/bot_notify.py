import logging
from datetime import timedelta
from urllib.parse import quote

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


def _app_link(start_param: str) -> str:
    """Direct HTTPS link into the mini app with a start parameter.

    Bot inline buttons use ``web_app`` instead of a ``t.me/<bot>/<short>``
    URL: the short-name link only works when that mini app is configured
    in BotFather, and this bot has no such app. A direct Web App URL
    launches reliably and still carries our own ``startapp`` parameter,
    which the frontend routes to the right screen.
    """
    base = (settings.APP_BASE_URL
            or "https://waifuminiapp.qd.je").rstrip("/")
    if "?" not in base:
        base += "/"
    sep = "&" if "?" in base else "?"
    return f"{base}{sep}startapp={quote(start_param, safe='')}"


def _web_app_button(text: str, start_param: str) -> dict:
    return {"text": text, "web_app": {"url": _app_link(start_param)}}


def _deep_link() -> str:
    return _app_link("chat")


def music_invite_links(room_id: str) -> tuple[str, str]:
    return (_app_link(f"join_{room_id}"), _app_link(f"decline_{room_id}"))


async def notify_music_invite(target_id: int, host_name: str,
                              room_name: str, room_id: str,
                              room_code: str = "") -> None:
    """Bot DM for a music-room invite with working Join / Decline links."""
    try:
        await _notify_music_invite(
            target_id, host_name, room_name, room_id, room_code)
    except Exception:
        logger.exception("notify_music_invite failed")


async def _notify_music_invite(target_id: int, host_name: str,
                               room_name: str, room_id: str,
                               room_code: str = "") -> None:
    name = (host_name or "Someone").strip()[:32]
    title = (room_name or "Music Room").strip()[:40]
    join_url, decline_url = music_invite_links(room_id)
    text = (f"🎵 <b>{_esc(name)}</b> invited you to "
            f"<b>{_esc(title)}</b> in Waifu Realm.")
    code = (room_code or "").strip().upper()
    if code:
        text += f"\nRoom code: <code>{_esc(code)}</code>"
    await _api("sendMessage", {
        "chat_id": target_id,
        "text": text,
        "parse_mode": "HTML",
        "disable_web_page_preview": True,
        "reply_markup": {"inline_keyboard": [[
            {"text": "🎵 Join Room", "web_app": {"url": join_url}},
            {"text": "Decline", "web_app": {"url": decline_url}},
        ]]},
    })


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
                _web_app_button("💬 Open Global Chat", "chat")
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
            _web_app_button("💬 Open Global Chat", "chat")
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


START_TEXT = (
    "Welcome to Waifu Realm.\n\n"
    "Collect characters, trade with other players, and climb the leaderboards.\n\n"
    "Tap the button below to open the app."
)


async def send_start_message(chat_id: int) -> bool:
    """Reply to /start with one clean message and the Mini App button."""
    result = await _api("sendMessage", {
        "chat_id": chat_id,
        "text": START_TEXT,
        "disable_web_page_preview": True,
        "reply_markup": {
            "inline_keyboard": [[
                _web_app_button("Start Mini App", "home"),
            ]],
        },
    })
    return bool(result)


async def handle_message_update(message: dict) -> bool:
    """Handle plain bot commands the Mini App cares about."""
    if not isinstance(message, dict):
        return False
    sender = message.get("from") or {}
    if sender.get("is_bot"):
        return False
    text = (message.get("text") or "").strip()
    if not text:
        return False
    command = text.split()[0].split("@")[0].lower()
    chat = message.get("chat") or {}
    if command != "/start" or chat.get("type") != "private":
        return False
    chat_id = chat.get("id")
    if not chat_id:
        return False
    return await send_start_message(int(chat_id))
