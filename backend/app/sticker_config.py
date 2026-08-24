"""Sticker pack configuration for the Mini-App Global Chat.

Add or remove packs here. Each pack needs:
  - id: unique string
  - title: display name
  - cover: URL of a small preview image (optional)
  - stickers: list of dicts with at minimum {id, url}
    url must be publicly accessible (no auth required)

Server validates sticker_id + sticker_pack_id on every send.
The frontend never sees bot tokens or private Telegram credentials.
"""

STICKER_PACKS = [
    # Example structure — replace with real packs:
    # {
    #     "id": "waifu_classic",
    #     "title": "Waifu Classic",
    #     "cover": "https://cdn.telesco.pe/file/xxx/cover.jpg",
    #     "stickers": [
    #         {"id": "wc_001", "url": "https://cdn.telesco.pe/file/xxx/s1.webp"},
    #         {"id": "wc_002", "url": "https://cdn.telesco.pe/file/xxx/s2.webp"},
    #     ],
    # },
]

# Flat lookup: sticker_id -> {pack_id, url}
_STICKER_INDEX: dict[str, dict] = {}


def _rebuild_index():
    _STICKER_INDEX.clear()
    for pack in STICKER_PACKS:
        pid = pack["id"]
        for st in pack.get("stickers", []):
            _STICKER_INDEX[st["id"]] = {
                "pack_id": pid,
                "url": st["url"],
            }


_rebuild_index()


def validate_sticker(sticker_id: str, pack_id: str) -> dict | None:
    """Return sticker metadata if valid, None if not configured."""
    entry = _STICKER_INDEX.get(sticker_id)
    if not entry or entry.get("pack_id") != pack_id:
        return None
    return entry


def get_all_packs() -> list[dict]:
    """Return safe public metadata for all configured packs."""
    return [
        {
            "id": p["id"],
            "title": p.get("title", p["id"]),
            "cover": p.get("cover", ""),
            "count": len(p.get("stickers", [])),
        }
        for p in STICKER_PACKS
    ]


def get_pack_stickers(pack_id: str) -> list[dict] | None:
    for p in STICKER_PACKS:
        if p["id"] == pack_id:
            return p.get("stickers", [])
    return None
