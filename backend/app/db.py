import logging

from motor.motor_asyncio import AsyncIOMotorClient, AsyncIOMotorDatabase

from backend.app.config import settings

logger = logging.getLogger(__name__)

client: AsyncIOMotorClient = None
db: AsyncIOMotorDatabase = None

characters = None
users = None
user_totals = None
sequences = None

auctions = None
auction_bids = None
character_locks = None
trades = None
conversations = None
messages = None
notifications = None
coin_transactions = None


async def connect():
    global client, db, characters, users, user_totals, sequences
    global auctions, auction_bids, character_locks, trades
    global conversations, messages, notifications, coin_transactions

    client = AsyncIOMotorClient(settings.MONGO_URL, appname="waifu-miniapp")
    db = client[settings.MONGO_DB]

    characters = db["anime_characters_lol"]
    users = db["user_collection_lmaoooo"]
    user_totals = db["user_totals_lmaoooo"]
    sequences = db["sequences"]

    auctions = db["auctions"]
    auction_bids = db["auction_bids"]
    character_locks = db["character_locks"]
    trades = db["trades"]
    conversations = db["conversations"]
    messages = db["messages"]
    notifications = db["notifications"]
    coin_transactions = db["coin_transactions"]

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

    await conversations.create_index(
        [("participants", 1)], unique=True, name="uniq_participants"
    )
    await conversations.create_index([("updated_at", -1)])

    await messages.create_index([("conversation_id", 1), ("created_at", 1)])

    await notifications.create_index([("user_id", 1), ("created_at", -1)])
    await notifications.create_index([("user_id", 1), ("read", 1)])

    await coin_transactions.create_index([("user_id", 1), ("created_at", -1)])


async def next_sequence(name: str) -> int:
    from pymongo import ReturnDocument

    doc = await sequences.find_one_and_update(
        {"_id": f"miniapp_{name}"},
        {"$inc": {"sequence_value": 1}},
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    return doc["sequence_value"]
