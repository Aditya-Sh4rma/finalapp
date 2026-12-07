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


def _optional_int(name: str) -> int | None:
    raw = os.getenv(name, "").strip()
    if not raw:
        return None
    try:
        return int(raw)
    except (TypeError, ValueError):
        return None


class Settings:
    APP_NAME = "Waifu Mini App"
    API_PREFIX = "/api/v1"

    MONGO_URL = os.getenv("MONGO_URL", "")
    MONGO_DB = os.getenv("MONGO_DB", "Character_catcher")

    MINIAPP_MONGO_URL = os.getenv("MINIAPP_MONGO_URL", "") or os.getenv("MONGO_URL", "")
    MINIAPP_MONGO_DB = os.getenv("MINIAPP_MONGO_DB", "waifu_miniapp")

    BOT_TOKEN = os.getenv("BOT_TOKEN", "")
    AUTH_MAX_AGE_SECONDS = _int("AUTH_MAX_AGE_SECONDS", 3600)
    # Telegram initData is never accepted older than one hour, even if the
    # deployment env still carries the old 24-hour value.
    INITDATA_HARD_MAX_AGE_SECONDS = 3600

    DEV_MODE = os.getenv("DEV_MODE", "0") == "1"
    DEV_KEY = os.getenv("DEV_KEY", "")

    # Telegram Stars premium. Plans are server-owned: clients only ever send
    # a plan id. Prices are in Stars; durations are part of the plan snapshot.
    PREMIUM_PLAN_1M_STARS = _int("PREMIUM_PLAN_1M_STARS", 79)
    PREMIUM_PLAN_3M_STARS = _int("PREMIUM_PLAN_3M_STARS", 199)
    PREMIUM_PLAN_12M_STARS = _int("PREMIUM_PLAN_12M_STARS", 599)
    PREMIUM_DURATION_DAYS = _optional_int("PREMIUM_DURATION_DAYS")

    # Feature limits shared by the API and the Premium comparison screen.
    PROFILES_BIO_LIMIT_FREE = _int("PROFILES_BIO_LIMIT_FREE", 150)
    PROFILES_BIO_LIMIT_PREMIUM = _int("PROFILES_BIO_LIMIT_PREMIUM", 300)
    PINNED_CHARACTERS_FREE = _int("PINNED_CHARACTERS_FREE", 3)
    PINNED_CHARACTERS_PREMIUM = _int("PINNED_CHARACTERS_PREMIUM", 9)
    WEBHOOK_SECRET = os.getenv("WEBHOOK_SECRET", "")
    TELEGRAM_WEBHOOK_URL = os.getenv("TELEGRAM_WEBHOOK_URL", "")

    WELCOME_COINS = _int("WELCOME_COINS", 2500)

    # Earn Coins / Tasks feature. The flag is on by default for this release;
    # set TASKS_ENABLED=0 to hide the whole feature without touching code.
    TASKS_ENABLED = os.getenv("TASKS_ENABLED", "1") == "1"
    TASKS_CACHE_SECONDS = _int("TASKS_CACHE_SECONDS", 60)
    # Must fit every one-time task plus the referral rewards that count toward
    # the 3-friend goal: 1000 + 1000 + 500 + 3000 + 3 x 250 = 6250. Ten
    # credited referrals in one day still fit comfortably.
    TASKS_DAILY_COIN_CAP = _int("TASKS_DAILY_COIN_CAP", 10000)
    TASKS_REFERRAL_REWARD = _int("TASKS_REFERRAL_REWARD", 250)
    TASKS_REFERRAL_WELCOME_BONUS = _int("TASKS_REFERRAL_WELCOME_BONUS", 0)
    TASKS_REFERRAL_DAILY_CAP = _int("TASKS_REFERRAL_DAILY_CAP", 10)
    TASKS_REFERRAL_TOTAL_CAP = _int("TASKS_REFERRAL_TOTAL_CAP", 100)
    TASKS_REFERRAL_FLAG_WINDOW_SECONDS = _int(
        "TASKS_REFERRAL_FLAG_WINDOW_SECONDS", 60)
    TASKS_REFERRAL_FLAG_COUNT = _int("TASKS_REFERRAL_FLAG_COUNT", 3)
    TASKS_NEW_USER_DAYS = _int("TASKS_NEW_USER_DAYS", 7)
    TASKS_OPEN_LINK_WAIT = _int("TASKS_OPEN_LINK_WAIT", 10)
    TASKS_VERIFY_TIMEOUT_SECONDS = _int("TASKS_VERIFY_TIMEOUT_SECONDS", 8)
    SPIN_COST = _int("SPIN_COST", 200)
    SPIN_PAID_COSTS = os.getenv("SPIN_PAID_COSTS", "1,2,4,8,16")
    SPIN_RESET_TZ = os.getenv("SPIN_RESET_TZ", "Asia/Kolkata")
    STAR_TOPUP_MIN = _int("STAR_TOPUP_MIN", 10)
    STAR_TOPUP_MAX = _int("STAR_TOPUP_MAX", 1000000)
    # Server-owned exchange rate: 1 Star = 50 coins.
    STAR_TO_COIN_RATE = _int("STAR_TO_COIN_RATE", 50)

    B2_KEY_ID = os.getenv("B2_KEY_ID", "")
    B2_APPLICATION_KEY = os.getenv("B2_APPLICATION_KEY", "")
    B2_ENDPOINT_URL = os.getenv("B2_ENDPOINT_URL", "https://s3.us-east-005.backblazeb2.com")
    B2_REGION = os.getenv("B2_REGION", "us-east-005")
    B2_BUCKET_NAME = os.getenv("B2_BUCKET_NAME", "waifu-media")
    B2_PRESIGN_TTL = _int("B2_PRESIGN_TTL", 3600)

    SELL_VALUES = _list_int("SELL_VALUES", [150, 400, 1000, 2500, 6000, 15000])
    EVENT_SELL_MULTIPLIER = _float("EVENT_SELL_MULTIPLIER", 1.5)

    BID_INCREMENT_PERCENT = _float("BID_INCREMENT_PERCENT", 5)
    AUCTION_FEE_PERCENT = _float("AUCTION_FEE_PERCENT", 0)
    AUCTION_DURATIONS_HOURS = _list_int("AUCTION_DURATIONS_HOURS", [3, 12, 24, 48, 72])
    AUCTION_MAX_DURATION_HOURS = _int("AUCTION_MAX_DURATION_HOURS", 168)

    TRADE_TTL_HOURS = _int("TRADE_TTL_HOURS", 48)
    MAX_TRADE_SLOTS_PER_SIDE = _int("MAX_TRADE_SLOTS_PER_SIDE", 6)

    BRICK_STACKER_COST = _int("BRICK_STACKER_COST", 100)
    BRICK_STACKER_MAX_HEIGHT = _int("BRICK_STACKER_MAX_HEIGHT", 999)
    BRICK_STACKER_COINS_PER_BRICK = _int("BRICK_STACKER_COINS_PER_BRICK", 1)
    BRICK_STACKER_MAX_COMBO = _int("BRICK_STACKER_MAX_COMBO", 10)
    BRICK_STACKER_MIN_BRICK_SECONDS = max(
        0.05, _float("BRICK_STACKER_MIN_BRICK_SECONDS", 0.20))
    BRICK_STACKER_START_COOLDOWN_SECONDS = _float(
        "BRICK_STACKER_START_COOLDOWN_SECONDS", 3.0)
    BRICK_STACKER_DAILY_CAP = _int("BRICK_STACKER_DAILY_CAP", 20000)

    PACMAN_COST = _int("PACMAN_COST", 40)
    PACMAN_MAX_REWARD_PER_GAME = _int("PACMAN_MAX_REWARD_PER_GAME", 600)
    PACMAN_MAX_REWARD_PER_DAY = _int("PACMAN_MAX_REWARD_PER_DAY", 1000)
    PACMAN_SESSION_TTL_SECONDS = _int("PACMAN_SESSION_TTL_SECONDS", 600)
    PACMAN_START_COOLDOWN_SECONDS = _float("PACMAN_START_COOLDOWN_SECONDS", 2.0)
    PACMAN_MIN_LEVEL_SECONDS = _float("PACMAN_MIN_LEVEL_SECONDS", 10.0)
    PACMAN_MAX_SCORE_PER_LEVEL = _int("PACMAN_MAX_SCORE_PER_LEVEL", 18000)
    PACMAN_PERFECT_BONUS_PCT = _int("PACMAN_PERFECT_BONUS_PCT", 20)
    PACMAN_SCORE_COIN_RATE = _int("PACMAN_SCORE_COIN_RATE", 1000)
    PACMAN_FRUIT_COIN = _int("PACMAN_FRUIT_COIN", 1)
    PACMAN_GHOST4_COIN = _int("PACMAN_GHOST4_COIN", 2)
    PACMAN_LEVEL_BONUSES = _list_int(
        "PACMAN_LEVEL_BONUSES",
        [10, 15, 25, 35, 45, 55, 65, 75, 90, 110],
    )

    MINES_MIN_BET = _int("MINES_MIN_BET", 50)
    MINES_MAX_BET = _int("MINES_MAX_BET", 50000)
    MINES_HOUSE_EDGE = _float("MINES_HOUSE_EDGE", 0.02)
    MINES_MAX_MULTIPLIER = _float("MINES_MAX_MULTIPLIER", 250.0)
    MINES_GRID_SIZES = _list_int("MINES_GRID_SIZES", [3, 4, 5])
    MINES_IDLE_TTL_SECONDS = _int("MINES_IDLE_TTL_SECONDS", 3600)

    CHAT_MAX_MESSAGE_LENGTH = _int("CHAT_MAX_MESSAGE_LENGTH", 2000)
    CHAT_TEXT_LIMIT_FREE = _int("CHAT_TEXT_LIMIT_FREE", 200)
    CHAT_TEXT_LIMIT_PREMIUM = _int("CHAT_TEXT_LIMIT_PREMIUM", 500)
    CHAT_RATE_PER_SECOND = _int("CHAT_RATE_PER_SECOND", 1)
    CHAT_RATE_PER_10_SECONDS = _int("CHAT_RATE_PER_10_SECONDS", 5)

    # Telegram IDs allowed to publish official announcements.
    ADMIN_IDS = _list_int("ADMIN_IDS", [])

    GLOBAL_NOTIF_EDIT_WINDOW = _int("GLOBAL_NOTIF_EDIT_WINDOW", 21600)
    GLOBAL_NOTIF_MAX_EDITS = _int("GLOBAL_NOTIF_MAX_EDITS", 20)
    BOT_USERNAME = os.getenv("BOT_USERNAME", "Kdkdjtestminibot")
    # Public HTTPS origin of this mini app. Bot DM buttons open this URL
    # directly as a Telegram Web App (no BotFather short-name needed).
    APP_BASE_URL = os.getenv(
        "APP_BASE_URL", "https://waifuminiapp.qd.je").rstrip("/")
    MINI_APP_SHORT_NAME = os.getenv("MINI_APP_SHORT_NAME", "app")

    MUSIC_MAX_ROOMS = _int("MUSIC_MAX_ROOMS", 30)
    MUSIC_ROOM_MAX_MEMBERS = _int("MUSIC_ROOM_MAX_MEMBERS", 10)
    MUSIC_ROOM_IDLE_TTL = _int("MUSIC_ROOM_IDLE_TTL", 7200)
    MUSIC_CACHE_DIR = os.getenv("MUSIC_CACHE_DIR", "music_cache")
    MUSIC_CACHE_MAX_FILES = _int("MUSIC_CACHE_MAX_FILES", 80)
    # Sticker bytes are immutable for a given Telegram file_id. Keep them on
    # local disk so browsers/CDNs can cache them for a year without hitting
    # Telegram again; the caps stop an unexpected file path flood from
    # filling the VPS disk.
    STICKER_CACHE_DIR = os.getenv("STICKER_CACHE_DIR", "sticker_cache")
    STICKER_CACHE_MAX_BYTES = _int(
        "STICKER_CACHE_MAX_BYTES", 512 * 1024 * 1024)
    STICKER_CACHE_MAX_FILES = _int("STICKER_CACHE_MAX_FILES", 6000)
    MUSIC_QUEUE_MAX = _int("MUSIC_QUEUE_MAX", 30)
    MUSIC_CHAT_MAX = _int("MUSIC_CHAT_MAX", 200)

    DEVIL_API_URL = os.getenv("DEVIL_API_URL", "")
    DEVIL_API_KEY = os.getenv("DEVIL_API_KEY", "")
    SHRUTI_API_URL = os.getenv("SHRUTI_API_URL", "https://api.shrutibots.site")
    SHRUTI_API_KEY = os.getenv("SHRUTI_API_KEY", "")

    SUPPORT_CHAT_URL = os.getenv("SUPPORT_CHAT_URL", "https://t.me/SamuraisSupport")

    SCHEDULER_INTERVAL_SECONDS = _int("SCHEDULER_INTERVAL_SECONDS", 15)

    PORT = _int("PORT", 8000)

    BOOT_ID = f"{_int('PORT', 8000)}-{int(time.time())}"

    TELEGRAM_CHANNEL = os.getenv("TELEGRAM_CHANNEL", "bot_Updates_Smr").lstrip("@")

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
