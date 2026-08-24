"""Telegram sticker pack integration for Global Chat.

Automatically fetches ALL stickers from configured Telegram sticker sets
via Bot API getStickerSet(). Results cached in memory (24h TTL).

To add/remove packs, edit STICKER_PACKS list and restart.
"""
import os
import time

import httpx

from backend.app.config import settings

STICKER_PACKS = [
    {"set_name": "set_4382_by_makestick3_bot", "title": "Pack 1"},
    {"set_name": "Ammahdlaj", "title": "Pack 2"},
]

# ---- in-memory cache ----
_SET_CACHE: dict[str, dict] = {}       # set_name -> {"result":..., "expires":float}
_FILE_CACHE: dict[str, tuple] = {}     # file_id -> (expires, bytes)
_NEG_CACHE: dict[str, float] = {}      # failed lookups

_POS_TTL = 24 * 3600   # 24h
_NEG_TTL = 300          # 5 min


def _token() -> str:
    return settings.GAME_BOT_TOKEN or settings.BOT_TOKEN


async def fetch_sticker_set(set_name: str) -> dict | None:
    """Fetch sticker set metadata via Bot API getStickerSet. Cached 24h."""
    key = f"set:{set_name}"
    hit = _SET_CACHE.get(key)
    if hit and time.time() < hit["expires"]:
        return hit["data"]

    neg = _NEG_CACHE.get(key)
    if neg and time.time() < neg:
        return None

    token = _token()
    if not token:
        return None

    try:
        async with httpx.AsyncClient(timeout=15) as cli:
            r = await cli.get(f"https://api.telegram.org/bot{token}/getStickerSet",
                              params={"name": set_name})
            data = r.json()
            if not data.get("ok"):
                _NEG_CACHE[key] = time.time() + _NEG_TTL
                return None

            result = data["result"]
            stickers_out = []
            for st in result.get("stickers", []):
                fid = st["file_id"]
                # Get downloadable file path
                gf = await cli.get(f"https://api.telegram.org/bot{token}/getFile",
                                   params={"file_id": fid})
                fp = gf.json().get("result", {}).get("file_path")
                if not fp:
                    continue

                # Build safe proxy URL for frontend
                proxy_url = f"/api/v1/chat/stickers/file/{fp}"

                is_vid = st.get("is_video", False)
                thumb = st.get("thumbnail") or {}

                stickers_out.append({
                    "id": fid[:32],           # short unique id
                    "url": proxy_url,
                    "is_video": is_vid,
                    "width": st.get("width", 512),
                    "height": st.get("height", 512),
                })

            entry = {
                "title": result.get("title", set_name),
                "count": len(stickers_out),
                "stickers": stickers_out,
                "expires": time.time() + _POS_TTL,
            }
            _SET_CACHE[key] = entry
            return entry
    except Exception:
        _NEG_CACHE[key] = time.time() + _NEG_TTL
        return None


async def get_sticker_file_bytes(file_path: str) -> bytes | None:
    """Download sticker file bytes from Telegram's file server."""
    token = _token()
    url = f"https://api.telegram.org/file/bot{token}/{file_path}"
    try:
        async with httpx.AsyncClient(timeout=15) as cli:
            r = await cli.get(url)
            if r.status_code == 200 and len(r.content) > 100:
                return r.content
    except Exception:
        pass
    return None


def validate_sticker(sticker_id: str, pack_id: str) -> bool:
    """Check that a sticker belongs to one of the configured packs."""
    for p in STICKER_PACKS:
        key = f"set:{p['set_name']}"
        entry = _SET_CACHE.get(key)
        if entry and time.time() < entry["expires"]:
            for s in entry["data"].get("stickers", []):
                if s["id"] == sticker_id:
                    return True
    return False


def get_all_packs_summary() -> list[dict]:
    """Return lightweight metadata for all configured packs."""
    out = []
    for p in STICKER_PACKS:
        entry = _SET_CACHE.get(f"set:{p['set_name']}")
        count = entry["data"]["count"] if entry else "?"
        out.append({
            "id": p["set_name"],
            "title": p.get("title", p["set_name"]),
            "count": count,
        })
    return out
