from backend.app.routers.chat import _valid_media_path
from backend.app.services.global_chat import REACTION_EMOJIS, serialize_reactions


def test_telegram_thumbnail_paths_are_served():
    # The sticker picker uses Telegram's thumbnail files; rejecting the
    # thumbnails/ prefix left every preview image as a 404.
    assert _valid_media_path("thumbnails/file_25138.webp")
    assert _valid_media_path("stickers/file_25137.webm")
    assert not _valid_media_path("../thumbnails/file.webp")


def test_reactions_are_ordered_and_marked_for_viewer():
    doc = {"reactions": [
        {"emoji": "😂", "user_id": 8},
        {"emoji": "❤️", "user_id": 9},
        {"emoji": "❤️", "user_id": 7},
    ]}
    out = serialize_reactions(doc, viewer_id=7)
    assert [r["emoji"] for r in out] == ["❤️", "😂"]
    assert out[0] == {"emoji": "❤️", "count": 2, "mine": True}
    assert out[1]["mine"] is False
    assert "👍" in REACTION_EMOJIS and "🔥" in REACTION_EMOJIS
