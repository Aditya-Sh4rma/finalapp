"""Profile avatar/banner lifecycle on top of the private B2 media service."""
import logging

from pymongo import ReturnDocument

from backend.app.db import miniapp_users
from backend.app.services import media
from backend.app.utils import ApiError, utcnow

logger = logging.getLogger(__name__)

_FIELDS = {
    "avatar": (
        "avatar_key", "avatar_width", "avatar_height",
        "avatar_bytes", "avatar_content_type", "avatar_updated_at",
    ),
    "banner": (
        "banner_key", "banner_width", "banner_height",
        "banner_bytes", "banner_content_type", "banner_updated_at",
    ),
}


def _unset_fields(kind: str) -> dict:
    return {field: "" for field in _FIELDS[kind]}


async def replace_image(user_id: int, kind: str, data: bytes) -> dict:
    info = await media.upload_image(user_id, kind, data)
    fields = _FIELDS[kind]
    updates = {
        fields[0]: info["key"],
        fields[1]: info["width"],
        fields[2]: info["height"],
        fields[3]: info["bytes"],
        fields[4]: info["content_type"],
        fields[5]: utcnow(),
    }

    try:
        previous = await miniapp_users.find_one_and_update(
            {"telegram_id": user_id},
            {"$set": updates},
            return_document=ReturnDocument.BEFORE,
        )
    except Exception:
        await media.delete_image(info["key"])
        raise ApiError(500, "MEDIA_SAVE_FAILED", "Could not save the image")

    if previous is None:
        await media.delete_image(info["key"])
        raise ApiError(404, "PROFILE_NOT_FOUND", "Profile not found")

    old_key = previous.get(fields[0])
    if old_key and old_key != info["key"]:
        await media.delete_image(old_key)
    return info


async def remove_image(user_id: int, kind: str) -> bool:
    fields = _FIELDS[kind]
    previous = await miniapp_users.find_one_and_update(
        {"telegram_id": user_id, fields[0]: {"$exists": True}},
        {"$unset": _unset_fields(kind)},
        return_document=ReturnDocument.BEFORE,
    )
    if previous is None:
        return False
    await media.delete_image(previous.get(fields[0]))
    return True
