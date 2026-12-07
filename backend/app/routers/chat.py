import asyncio

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict

from backend.app.auth import TgUser, get_current_user
from backend.app.routers.common import page_params
from backend.app.services import chat as chat_service
from backend.app.services import stickers as sticker_service
from backend.app.utils import iso, utcnow

router = APIRouter(prefix="/chat", tags=["chat"])

# Kept as a module alias for existing hardening tests/callers.
_valid_media_path = sticker_service.valid_media_path


@router.get("/conversations")
async def conversations(tg: TgUser = Depends(get_current_user)):
    return {"items": await chat_service.list_conversations(tg.id)}


class OpenConvBody(BaseModel):
    peer_id: int


@router.post("/conversations")
async def open_conversation(body: OpenConvBody, tg: TgUser = Depends(get_current_user)):
    return await chat_service.get_or_create_conversation(tg.id, body.peer_id)


@router.get("/conversations/{conv_id}/messages")
async def get_messages(
    conv_id: str,
    after: str | None = Query(None),
    limit: int = Query(100, le=200),
    tg: TgUser = Depends(get_current_user),
):
    items = await chat_service.list_messages(tg.id, conv_id, after, limit)
    await chat_service.mark_read(tg, conv_id)
    return {"items": items}


class SendMessageBody(BaseModel):
    text: str | None = None
    card_character_id: int | None = None
    trade_id: int | None = None


@router.post("/conversations/{conv_id}/messages")
async def send_message(conv_id: str, body: SendMessageBody,
                       tg: TgUser = Depends(get_current_user)):
    return await chat_service.send_message(
        tg, conv_id, body.text, body.card_character_id, body.trade_id
    )


@router.post("/conversations/{conv_id}/read")
async def mark_read(conv_id: str, tg: TgUser = Depends(get_current_user)):
    await chat_service.mark_read(tg, conv_id)
    return {"ok": True}


# ---------- Global community chat ----------

class GlobalSendBody(BaseModel):
    # Reject media fields and any other client-invented message shapes.
    model_config = ConfigDict(extra="forbid")

    type: str | None = None
    text: str | None = None
    sticker_id: str | None = None
    reply_to_message_id: str | None = None


class EditMessageBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str


class ReactionBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    emoji: str


class PremiumStyleBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name_color_id: str | None = None
    bubble_style_id: str | None = None
    profile_theme_id: str | None = None
    badge_id: str | None = None


@router.get("/global")
async def global_messages(
    after: str | None = Query(None),
    before: str | None = Query(None),
    limit: int = Query(20, le=100),
    tg: TgUser = Depends(get_current_user),
):
    from backend.app.services import global_chat

    return {
        "items": await global_chat.list_global(
            after, before, limit, viewer_id=tg.id),
        # Server clock anchor: an empty chat still needs a cursor so polling
        # picks up the first incoming message even if the phone clock is off.
        "now": iso(utcnow()),
    }


@router.post("/global")
async def send_global(body: GlobalSendBody, tg: TgUser = Depends(get_current_user)):
    from backend.app.services import global_chat

    return await global_chat.send_global(
        tg, body.type, body.text,
        reply_to_message_id=body.reply_to_message_id,
        sticker_id=body.sticker_id,
    )


@router.delete("/global/{message_id}")
async def delete_global(message_id: str,
                        tg: TgUser = Depends(get_current_user)):
    from backend.app.services import global_chat

    return await global_chat.delete_message(tg, message_id)


@router.post("/global/{message_id}/edit")
async def edit_global(message_id: str, body: EditMessageBody,
                      tg: TgUser = Depends(get_current_user)):
    from backend.app.services import global_chat

    return await global_chat.edit_message(tg, message_id, body.text)


@router.post("/global/{message_id}/reaction")
async def react_global(message_id: str, body: ReactionBody,
                       tg: TgUser = Depends(get_current_user)):
    from backend.app.services import global_chat

    return await global_chat.toggle_reaction(tg, message_id, body.emoji)


@router.post("/global/{message_id}/report")
async def report_global(message_id: str, body: dict | None = None,
                        tg: TgUser = Depends(get_current_user)):
    from backend.app.services import global_chat

    reason = (body or {}).get("reason") if isinstance(body, dict) else ""
    return await global_chat.report_message(tg, message_id, reason or "")


@router.get("/premium")
async def premium_info(tg: TgUser = Depends(get_current_user)):
    from backend.app import premium

    return await premium.info_for_user(tg.id)


@router.post("/premium/style")
async def premium_style(body: PremiumStyleBody,
                        tg: TgUser = Depends(get_current_user)):
    from backend.app import premium

    return await premium.set_style(
        tg.id,
        name_color_id=body.name_color_id,
        bubble_style_id=body.bubble_style_id,
        profile_theme_id=body.profile_theme_id,
        badge_id=body.badge_id,
    )


@router.get("/global/unread")
async def global_unread(tg: TgUser = Depends(get_current_user)):
    """Drawer counts without marking anything read."""
    from backend.app.services import global_chat
    return {
        "unread": await global_chat.unread_count(tg.id),
        "online": global_chat.online_count(),
    }


@router.post("/global/read")
async def global_read(tg: TgUser = Depends(get_current_user)):
    from backend.app.services import global_chat
    from backend.app.db import miniapp_users as _mu

    unread = await global_chat.mark_read(tg)
    # heartbeat for presence tracking
    await global_chat.heartbeat(tg.id)
    online = global_chat.online_count()
    await _mu.update_one({"telegram_id": tg.id}, {"$set": {"last_seen": __import__("datetime").datetime.now(__import__("datetime").timezone.utc)}}, upsert=True)
    return {"ok": True, "unread": unread, "online": online}


@router.get("/global/presence")
async def chat_presence(tg: TgUser = Depends(get_current_user)):
    from backend.app.services import global_chat
    return {"online": global_chat.online_count()}



@router.get("/stickers")
async def list_sticker_packs(tg: TgUser = Depends(get_current_user)):
    """Return all configured sticker packs with their stickers.

    Premium packs are flagged and locked for free users. The send endpoint
    repeats the check server-side; this flag only drives the padlock UI.
    """
    from backend.app.db import miniapp_users
    from backend.app.premium import is_premium
    from backend.app.services.stickers import fetch_sticker_set, STICKER_PACKS

    udoc = await miniapp_users.find_one(
        {"telegram_id": tg.id},
        {"premium_active": 1, "premium_expires_at": 1, "premium_until": 1},
    ) or {}
    premium_active = is_premium(udoc)

    # Fetch every pack at once; doing this sequentially made a cold cache
    # feel like the sticker panel was stuck for a long time.
    entries = await asyncio.gather(
        *(fetch_sticker_set(p["set_name"]) for p in STICKER_PACKS),
        return_exceptions=True,
    )
    packs_out = []
    for p, entry in zip(STICKER_PACKS, entries):
        if isinstance(entry, Exception):
            continue
        if entry:
            premium_pack = bool(p.get("premium"))
            packs_out.append({
                "id": p["set_name"],
                "title": p.get("title") or entry.get("title", p["set_name"]),
                "premium": premium_pack,
                "locked": premium_pack and not premium_active,
                "count": entry["count"],
                "stickers": [
                    {
                        "id": s["id"],
                        "url": s["url"],
                        "preview_url": s.get("preview_url") or s["url"],
                        "is_video": s.get("is_video", False),
                    }
                    for s in entry.get("stickers", [])
                ],
            })
    return {"packs": packs_out}

# Sticker path validation lives in the service so the downloader and the
# route cannot drift apart. The alias keeps existing callers/tests working.


def _sticker_not_found() -> HTTPException:
    # A transient Telegram failure must never be cached as a successful,
    # immutable sticker (or as a long-lived 404).
    return HTTPException(
        status_code=404,
        detail="Sticker file not found",
        headers={"Cache-Control": "no-store"},
    )


class _PinnedStickerResponse(FileResponse):
    """FileResponse that keeps its cache entry pinned until sending ends."""

    def __init__(self, path, media_type: str, pin_key: str):
        super().__init__(
            path, media_type=media_type,
            headers={"Cache-Control": sticker_service.CACHE_CONTROL})
        self._pin_key = pin_key

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            sticker_service.unpin_cached(self._pin_key)


def _cached_sticker_response(resource: str, pin_key: str):
    cached = sticker_service.get_cached_sticker(resource)
    if not cached:
        return None
    path, media_type = cached
    return _PinnedStickerResponse(path, media_type, pin_key)


@router.get("/stickers/file/{resource:path}")
async def serve_sticker_file(resource: str):
    """Serve public Telegram sticker media from the local disk cache.

    Unauthenticated like characters/{id}/image: <img>/<video> tags cannot
    send Authorization headers, and sticker sets are public Telegram content.
    Every successful file is immutable for a given URL, so both the browser
    and any CDN can keep it for a year.

    Accepts either:
      - a Telegram file_id from a configured pack or an existing message, or
      - a legacy Telegram media path referenced by an old message.
    """
    if (not resource or len(resource) > 1024
            or ".." in resource or "\\" in resource
            or "\x00" in resource):
        raise _sticker_not_found()

    if "/" in resource:
        # Legacy path from old messages. Validate before it reaches the URL.
        if not _valid_media_path(resource):
            raise _sticker_not_found()
        file_path = resource
    else:
        if not sticker_service.valid_file_id(resource):
            raise _sticker_not_found()
        file_path = None

    # Pin before the lookup so a concurrent prune either deletes the file
    # first (making this a clean miss) or leaves it alone until the response
    # has been fully sent.
    pin_key = sticker_service.pin_cached(resource)
    try:
        response = _cached_sticker_response(resource, pin_key)
        if response is not None:
            return response

        # A cache miss may only download media referenced by a configured
        # pack or by an existing message. This prevents the bot token from
        # becoming a generic Telegram file proxy.
        if not await sticker_service.is_allowed_media(resource):
            raise _sticker_not_found()

        if file_path is None:
            file_path = await sticker_service.resolve_file_path(resource)
            if not file_path or not _valid_media_path(file_path):
                raise _sticker_not_found()

        path = await sticker_service.fetch_and_cache_sticker(
            resource, file_path)
        if not path:
            raise _sticker_not_found()

        response = _cached_sticker_response(resource, pin_key)
        if response is None:
            raise _sticker_not_found()
        return response
    except BaseException:
        sticker_service.unpin_cached(pin_key)
        raise
