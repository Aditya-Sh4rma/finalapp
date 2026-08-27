import os
import time

from dotenv import load_dotenv

load_dotenv()


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return default


def _float(name: str, default: float) -> float:
    try:
        return float(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return default


def _list_int(name: str, default: list) -> list:
    raw = os.getenv(name)
    if not raw:
        return default
    return [int(x) for x in raw.split(",") if x.strip().lstrip("-").isdigit()]


class Settings:
    APP_NAME = "Waifu Mini App"
    API_PREFIX = "/api/v1"

    MONGO_URL = os.getenv("MONGO_URL", "")
    MONGO_DB = os.getenv("MONGO_DB", "Character_catcher")

    MINIAPP_MONGO_URL = os.getenv("MINIAPP_MONGO_URL", "") or os.getenv("MONGO_URL", "")
    MINIAPP_MONGO_DB = os.getenv("MINIAPP_MONGO_DB", "waifu_miniapp")

    BOT_TOKEN = os.getenv("BOT_TOKEN", "")
    AUTH_MAX_AGE_SECONDS = _int("AUTH_MAX_AGE_SECONDS", 86400)

    DEV_MODE = os.getenv("DEV_MODE", "0") == "1"

    WELCOME_COINS = _int("WELCOME_COINS", 5000)
    SPIN_COST = _int("SPIN_COST", 200)

    # UNO multiplayer room creation fee (single source of truth)
    UNO_ROOM_COST = _int("UNO_ROOM_COST", 200)

    SELL_VALUES = _list_int("SELL_VALUES", [150, 400, 1000, 2500, 6000, 15000])
    EVENT_SELL_MULTIPLIER = _float("EVENT_SELL_MULTIPLIER", 1.5)

    BID_INCREMENT_PERCENT = _float("BID_INCREMENT_PERCENT", 5)
    AUCTION_FEE_PERCENT = _float("AUCTION_FEE_PERCENT", 0)
    AUCTION_DURATIONS_HOURS = _list_int("AUCTION_DURATIONS_HOURS", [3, 12, 24, 48, 72])
    AUCTION_MAX_DURATION_HOURS = _int("AUCTION_MAX_DURATION_HOURS", 168)

    TRADE_TTL_HOURS = _int("TRADE_TTL_HOURS", 48)
    MAX_TRADE_SLOTS_PER_SIDE = _int("MAX_TRADE_SLOTS_PER_SIDE", 6)

    # Brick Stacker game
    BRICK_STACKER_COST = _int("BRICK_STACKER_COST", 50)
    BRICK_STACKER_MAX_HEIGHT = _int("BRICK_STACKER_MAX_HEIGHT", 999)
    BRICK_STACKER_REWARD_TIERS = [
        (1,   5,   10),
        (6,   15,  25),
        (16,  30,  75),
        (31,  50,  200),
        (51,  100, 500),
        (101, 999, 1000),
    ]

    CHAT_MAX_MESSAGE_LENGTH = _int("CHAT_MAX_MESSAGE_LENGTH", 2000)

    # Public support group opened from Settings -> Support Chat
    SUPPORT_CHAT_URL = os.getenv("SUPPORT_CHAT_URL", "https://t.me/SamuraisSupport")

    SCHEDULER_INTERVAL_SECONDS = _int("SCHEDULER_INTERVAL_SECONDS", 15)

    PORT = _int("PORT", 8000)

    # Changes every process start; used to bust browser caches for
    # character artwork after deployments/purges.
    BOOT_ID = f"{_int('PORT', 8000)}-{int(time.time())}"

    # Public media channel that hosts original character artwork
    # (each anime_characters_lol doc stores its message_id there).
    TELEGRAM_CHANNEL = os.getenv("TELEGRAM_CHANNEL", "bot_Updates_Smr").lstrip("@")

    # OPTIONAL: token of the GAME bot (CatchEmWaifus_Bot). Enables real player
    # PFPs via getUserProfilePhotos. If unset we fall back to reading the game
    # bot's own .env if it exists on this box; otherwise avatars degrade to
    # initials for users who never started the Mini App's bot.
    GAME_BOT_TOKEN = os.getenv("GAME_BOT_TOKEN", "")
    if not GAME_BOT_TOKEN:
        _game_env = "/root/Kkyuhu/.env"
        if os.path.exists(_game_env):
            try:
                for _line in open(_game_env):
                    if _line.startswith("TOKEN="):
                        GAME_BOT_TOKEN = _line.strip().split("=", 1)[1]
                        break
            except OSError:
                pass


settings = Settings()
