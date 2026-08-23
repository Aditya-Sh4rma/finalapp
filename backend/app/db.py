import logging

from motor.motor_asyncio import AsyncIOMotorClient, AsyncIOMotorDatabase
from pymongo import ReturnDocument

from backend.app.config import settings

logger = logging.getLogger(__name__)

client: AsyncIOMotorClient = None
db: AsyncIOMotorDatabase = None


class LazyCollection:
    """Proxies an AsyncIOMotorCollection resolved after connect().

    Lets services do `from backend.app.db import users` safely regardless
    of import order.
    """

    def __init__(self, name: str):
        self._name = name
        self._coll = None

    def _resolve(self):
        if self._coll is None:
            if db is None:
                raise RuntimeError("MongoDB not connected yet")
            self._coll = db[self._name]
        return self._coll

    def __getattr__(self, item):
        return getattr(self._resolve(), item)


characters = LazyCollection("anime_characters_lol")
users = LazyCollection("user_collection_lmaoooo")
user_totals = LazyCollection("user_totals_lmaoooo")
sequences = LazyCollection("sequences")

auctions = LazyCollection("auctions")
auction_bids = LazyCollection("auction_bids")
character_locks = LazyCollection("character_locks")
trades = LazyCollection("trades")
conversations = LazyCollection("conversations")
messages = LazyCollection("messages")
global_messages = LazyCollection("global_messages")
notifications = LazyCollection("notifications")
coin_transactions = LazyCollection("coin_transactions")


async def connect():
    global client, db
    client = AsyncIOMotorClient(
        settings.MONGO_URL,
        appname="waifu-miniapp",
        tz_aware=True,  # all datetimes read back as UTC-aware
    )
    db = client[settings.MONGO_DB]
    await ensure_indexes()
    logger.info("MongoDB connected (db=%s)", settings.MONGO_DB)


async def close():
    if client:
        client.close()


async def ensure_indexes():
    await auctions.create_index([("status", 1), ("ends_at", 1)])
    await auctions.create_index([("seller_id", 1)])
    await auctions.create_index([("character_id", 1)])
    await auctions.create_index([("created_at", -1)])

    await auction_bids.create_index([("auction_id", 1), ("amount", -1)])
    await auction_bids.create_index([("bidder_id", 1)])

    await character_locks.create_index([("user_id", 1), ("character_id", 1), ("status", 1)])
    await character_locks.create_index([("reference", 1)])

    await trades.create_index([("initiator_id", 1), ("status", 1)])
    await trades.create_index([("partner_id", 1), ("status", 1)])

    # NOTE: a unique index on the raw array would index EACH participant
    # separately (multikey), breaking every user's second conversation.
    # Uniqueness is enforced on the deterministic "lo:hi" key instead.
    try:
        conversations.drop_index("uniq_participants")
    except Exception:
        pass  # never existed or already dropped
    await conversations.create_index([("key", 1)], unique=True, sparse=True)
    await conversations.create_index([("updated_at", -1)])

    await messages.create_index([("conversation_id", 1), ("created_at", 1)])

    await global_messages.create_index([("created_at", -1)])
    await global_messages.create_index([("user_id", 1), ("created_at", -1)])

    await notifications.create_index([("user_id", 1), ("created_at", -1)])
    await notifications.create_index([("user_id", 1), ("read", 1)])

    await coin_transactions.create_index([("user_id", 1), ("created_at", -1)])


async def next_sequence(name: str) -> int:
    doc = await sequences.find_one_and_update(
        {"_id": f"miniapp_{name}"},
        {"$inc": {"sequence_value": 1}},
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    return doc["sequence_value"]
