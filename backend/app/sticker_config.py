"""Sticker pack configuration for Global Chat.

This is the single source of truth for the packs shown in the sticker
panel. Telegram delivers the individual stickers through getStickerSet()
and the service layer caches them.

Each entry:
  set_name: Telegram sticker set name (from t.me/addstickers/<name>)
  title:    Display name shown in the picker
  premium:  True when the whole pack requires an active premium plan
"""

STICKER_PACKS = [
    {"set_name": "set_4382_by_makestick3_bot", "title": "Pack 1", "premium": False},
    {"set_name": "Ammahdlaj", "title": "Pack 2", "premium": False},
    {"set_name": "DanuMaMuuPaing", "title": "Pack 3", "premium": False},
    {"set_name": "spiderdodol", "title": "Pack 4", "premium": False},
    {"set_name": "set_2901_by_makestick3_bot", "title": "Pack 5", "premium": True},
    {"set_name": "gdektochto", "title": "Pack 6", "premium": True},
]

PACKS_BY_NAME = {p["set_name"]: p for p in STICKER_PACKS}
