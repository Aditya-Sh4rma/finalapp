import logging

from motor.motor_asyncio import AsyncIOMotorClient, AsyncIOMotorDatabase
from pymongo import ReturnDocument

from backend.app.config import settings

logger = logging.getLogger(__name__)

bot_client: AsyncIOMotorClient = None
miniapp_client: AsyncIOMotorClient = None

db: AsyncIOMotorDatabase = None
miniapp_db: AsyncIOMotorDatabase = None


class LazyCollection:
    def __init__(self, name: str, miniapp: bool = False):
        self._name = name
        self._miniapp = miniapp
        self._coll = None

    def _resolve(self):
        if self._coll is None:
            if self._miniapp:
                target = miniapp_db if miniapp_db is not None else db
            else:
                target = db
            if target is None:
                raise RuntimeError("MongoDB not connected yet")
            self._coll = target[self._name]
        return self._coll

    def __getattr__(self, item):
        return getattr(self._resolve(), item)


characters = LazyCollection("anime_characters_lol")
users = LazyCollection("user_collection_lmaoooo")
sequences = LazyCollection("sequences")
user_totals = LazyCollection("user_totals_lmaoooo")

auctions = LazyCollection("auctions", miniapp=True)
auction_bids = LazyCollection("auction_bids", miniapp=True)
character_locks = LazyCollection("character_locks", miniapp=True)
trades = LazyCollection("trades", miniapp=True)
notifications = LazyCollection("notifications", miniapp=True)
coin_transactions = LazyCollection("coin_transactions", miniapp=True)
global_messages = LazyCollection("global_messages", miniapp=True)
chat_reports = LazyCollection("chat_reports", miniapp=True)
admin_actions = LazyCollection("admin_actions", miniapp=True)
announcements = LazyCollection("announcements", miniapp=True)
announcement_settings = LazyCollection("announcement_settings", miniapp=True)
conversations = LazyCollection("conversations", miniapp=True)
messages = LazyCollection("messages", miniapp=True)
miniapp_users = LazyCollection("miniapp_users", miniapp=True)
premium_orders = LazyCollection("premium_orders", miniapp=True)
star_payments = LazyCollection("star_payments", miniapp=True)
star_topup_orders = LazyCollection("star_topup_orders", miniapp=True)
star_topup_payments = LazyCollection("star_topup_payments", miniapp=True)
star_ledger = LazyCollection("star_ledger", miniapp=True)
star_conversions = LazyCollection("star_conversions", miniapp=True)
task_definitions = LazyCollection("task_definitions", miniapp=True)
task_claims = LazyCollection("task_claims", miniapp=True)
task_reactions = LazyCollection("task_reactions", miniapp=True)
referral_rewards = LazyCollection("referral_rewards", miniapp=True)
spin_ad_tokens = LazyCollection("spin_ad_tokens", miniapp=True)
follows = LazyCollection("follows", miniapp=True)
reps = LazyCollection("reps", miniapp=True)
brickstacker_sessions = LazyCollection("brickstacker_sessions", miniapp=True)
brickstacker_scores = LazyCollection("brickstacker_scores", miniapp=True)
mines_sessions = LazyCollection("mines_sessions", miniapp=True)
pacman_sessions = LazyCollection("pacman_sessions", miniapp=True)
pacman_scores = LazyCollection("pacman_scores", miniapp=True)
initdata_seen = LazyCollection("initdata_seen", miniapp=True)


async def connect():
    global bot_client, miniapp_client, db, miniapp_db
    kwargs = dict(appname="waifu-miniapp", tz_aware=True)

    bot_url = settings.MONGO_URL
    mini_url = settings.MINIAPP_MONGO_URL or settings.MONGO_URL
    mini_db_name = settings.MINIAPP_MONGO_DB

    bot_client = AsyncIOMotorClient(bot_url, **kwargs)
    db = bot_client[settings.MONGO_DB]

    if mini_url == bot_url and mini_db_name == settings.MONGO_DB:
        miniapp_client = bot_client
        miniapp_db = db
    else:
        miniapp_client = AsyncIOMotorClient(mini_url, **kwargs)
        miniapp_db = miniapp_client[settings.MINIAPP_MONGO_DB]

    await ensure_indexes()
    logger.info("Bot DB: %s | Mini-App DB: %s",
                settings.MONGO_DB, settings.MINIAPP_MONGO_DB)


async def close():
    if bot_client:
        bot_client.close()
    if miniapp_client and miniapp_client is not bot_client:
        miniapp_client.close()


async def ensure_indexes():
    await auctions.create_index([("status", 1), ("ends_at", 1)])
    await auctions.create_index([("seller_id", 1)])
    await auctions.create_index([("character_id", 1)])
    await auctions.create_index([("created_at", -1)])

    await auction_bids.create_index([("auction_id", 1), ("amount", -1)])
    await auction_bids.create_index([("bidder_id", 1)])

    await character_locks.create_index(
        [("user_id", 1), ("character_id", 1), ("status", 1)])
    await character_locks.create_index([("reference", 1)])

    await trades.create_index([("initiator_id", 1), ("status", 1)])
    await trades.create_index([("partner_id", 1), ("status", 1)])

    await coin_transactions.create_index([("user_id", 1), ("created_at", -1)])

    await notifications.create_index([("user_id", 1), ("created_at", -1)])
    await notifications.create_index([("user_id", 1), ("read", 1)])
    try:
        await notifications.create_index(
            [("created_at", 1)], expireAfterSeconds=2592000, name="notif_ttl")
    except Exception:
        pass
    await global_messages.create_index([("created_at", -1)])
    try:
        await global_messages.drop_index("created_at_1_ttl_2592000")
    except Exception:
        pass
    await global_messages.create_index(
        [("created_at", 1)],
        expireAfterSeconds=2592000,
        name="global_chat_ttl"
    )
    await global_messages.create_index([("user_id", 1), ("created_at", -1)])
    await global_messages.create_index([("reply_to_message_id", 1)])
    await chat_reports.create_index([("created_at", -1)])
    await chat_reports.create_index([("message_id", 1)])
    await chat_reports.create_index([("status", 1), ("created_at", -1)])
    await chat_reports.create_index([("message_id", 1), ("status", 1)])

    await admin_actions.create_index([("created_at", -1)])
    await admin_actions.create_index([("admin_id", 1), ("created_at", -1)])
    await admin_actions.create_index([("target_id", 1), ("created_at", -1)])
    await admin_actions.create_index(
        [("request_id", 1)],
        unique=True,
        sparse=True,
        name="uniq_admin_request_id",
    )

    await announcements.create_index([("created_at", -1)])

    await conversations.create_index([("key", 1)], unique=True, sparse=True)
    await conversations.create_index([("updated_at", -1)])
    await messages.create_index([("conversation_id", 1), ("created_at", 1)])

    await miniapp_users.create_index([("telegram_id", 1)], unique=True)
    await miniapp_users.create_index([("role", 1)])
    await miniapp_users.create_index([("banned", 1), ("banned_at", -1)])
    await miniapp_users.create_index([("premium_active", 1), ("premium_expires_at", 1)])

    await premium_orders.create_index([("user_id", 1), ("status", 1)])
    await premium_orders.create_index([("created_at", 1)])
    await premium_orders.create_index(
        [("user_id", 1)],
        unique=True,
        partialFilterExpression={"status": "pending"},
        name="uniq_pending_premium_order",
    )
    await star_payments.create_index(
        [("telegram_payment_charge_id", 1)],
        unique=True,
        name="uniq_telegram_payment_charge",
    )
    await star_topup_orders.create_index([("user_id", 1), ("status", 1)])
    await star_topup_orders.create_index([("created_at", 1)])
    await star_topup_orders.create_index(
        [("user_id", 1)],
        unique=True,
        partialFilterExpression={"status": "pending"},
        name="uniq_pending_star_topup",
    )
    await star_topup_payments.create_index(
        [("telegram_payment_charge_id", 1)],
        unique=True,
        name="uniq_topup_charge",
    )
    await star_ledger.create_index([("user_id", 1), ("created_at", -1)])
    await star_ledger.create_index(
        [("user_id", 1), ("reference", 1)],
        unique=True,
        name="uniq_star_ledger_ref",
    )
    await spin_ad_tokens.create_index([("token", 1)], unique=True)
    await spin_ad_tokens.create_index(
        [("expires_at", 1)], expireAfterSeconds=0, name="spin_ad_ttl")

    await follows.create_index(
        [("follower_id", 1), ("following_id", 1)],
        unique=True,
        name="uniq_follow_pair",
    )
    await follows.create_index([("following_id", 1), ("created_at", -1)])
    await follows.create_index([("follower_id", 1), ("created_at", -1)])

    await reps.create_index(
        [("giver_id", 1), ("receiver_id", 1)],
        unique=True,
        name="uniq_rep_pair",
    )
    await reps.create_index([("receiver_id", 1), ("created_at", -1)])

    await brickstacker_sessions.create_index([("token", 1)])
    await brickstacker_sessions.create_index([("created_at", 1)], expireAfterSeconds=600)
    await brickstacker_scores.create_index([("user_id", 1)], unique=True)

    await initdata_seen.create_index([("hash", 1)], unique=True)
    await initdata_seen.create_index(
        [("expires_at", 1)], expireAfterSeconds=0, name="initdata_ttl")

    await mines_sessions.create_index([("token", 1)])
    await mines_sessions.create_index([("user_id", 1), ("status", 1), ("created_at", -1)])
    await mines_sessions.create_index([("created_at", 1)], expireAfterSeconds=86400)

    # The earlier prototype used a unique token index; new sessions use
    # session_id. Drop the stale index so multiple new sessions are allowed.
    try:
        await pacman_sessions.drop_index("token_1")
    except Exception:
        pass
    await pacman_sessions.create_index(
        [("session_id", 1)], unique=True,
        partialFilterExpression={"session_id": {"$exists": True}},
        name="uniq_pacman_session_id")
    await pacman_sessions.create_index(
        [("created_at", 1)], expireAfterSeconds=86400)
    await pacman_scores.create_index([("user_id", 1)], unique=True)

    await task_definitions.create_index([("enabled", 1), ("deleted", 1), ("sort_order", 1)])
    await task_definitions.create_index([("type", 1), ("enabled", 1)])
    await task_claims.create_index(
        [("user_id", 1), ("task_id", 1), ("period_key", 1)],
        unique=True,
        name="uniq_task_claim_period",
    )
    await task_claims.create_index([("task_id", 1), ("status", 1)])
    await task_claims.create_index([("user_id", 1), ("claimed_at", -1)])
    await task_reactions.create_index(
        [("task_id", 1), ("user_id", 1), ("message_id", 1)],
        unique=True,
        name="uniq_task_reaction",
    )
    await referral_rewards.create_index(
        [("referrer_id", 1), ("invited_id", 1)],
        unique=True,
        name="uniq_referral_pair",
    )
    await referral_rewards.create_index([("referrer_id", 1), ("created_at", -1)])
    await miniapp_users.create_index(
        [("referral_code", 1)],
        unique=True,
        partialFilterExpression={"referral_code": {"$type": "string"}},
        name="uniq_referral_code",
    )
    await miniapp_users.create_index([("referrer_id", 1)])
    await coin_transactions.create_index(
        [("grant_key", 1)],
        unique=True,
        partialFilterExpression={"grant_key": {"$type": "string"}},
        name="uniq_coin_grant_key",
    )


async def next_sequence(name: str) -> int:
    doc = await sequences.find_one_and_update(
        {"_id": f"miniapp_{name}"},
        {"$inc": {"sequence_value": 1}},
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    return doc["sequence_value"]
