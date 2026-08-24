"""Migrate Mini-App-owned data from Character_catcher to waifu_miniapp.

Safe to run multiple times (idempotent upserts).
Reads from Character_catcher; writes only to waifu_miniapp.
Never touches bot-owned collections or documents.
"""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from dotenv import load_dotenv
load_dotenv()

import motor.motor_asyncio
from pymongo import UpdateOne


async def migrate():
    bot_uri = os.environ.get("MONGO_URL", "")
    mini_uri = os.environ.get("MINIAPP_MONGO_URL", "") or bot_uri
    bot_db_name = os.environ.get("MONGO_DB", "Character_catcher")
    mini_db_name = os.environ.get("MINIAPP_MONGO_DB", "waifu_miniapp")

    print(f"Source: {bot_db_name}")
    print(f"Target: {mini_db_name}")

    if bot_uri == mini_uri and bot_db_name == mini_db_name:
        print("ERROR: Source and target databases are identical. Aborting.")
        return

    bot = motor.motor_asyncio.AsyncIOMotorClient(bot_uri, tz_aware=True)
    bot_db = bot[bot_db_name]
    mini = motor.motor_asyncio.AsyncIOMotorClient(mini_uri, tz_aware=True)
    mini_db = mini[mini_db_name]

    # ---- 1. Migrate additive user fields into miniapp_users ----
    users_col = bot_db["user_collection_lmaoooo"]
    mini_users = mini_db["miniapp_users"]

    ops = []
    async for doc in users_col.find({}):
        uid = doc["id"]
        update = {"$set": {
            "telegram_id": uid,
            "username": doc.get("username", ""),
            "first_name": doc.get("first_name", ""),
        }, "$setOnInsert": {
            "coins": doc.get("coins", 0),
            "spin_count": doc.get("spin_count", 0),
            "last_spin_at": doc.get("last_spin_at"),
            "theme_preference": "light",
            "welcome_granted": True,
            "global_chat_last_read": None,
            "created_at": doc.get("miniapp_created_at"),
        }}
        ops.append(UpdateOne({"telegram_id": uid}, update, upsert=True))

    if ops:
        result = await mini_users.bulk_write(ops, ordered=False)
        print(f"miniapp_users: {result.upserted_count} created, "
              f"{len(ops) - result.upserted_count} updated")

    # ---- 2. Migrate collections by renaming within waifu_miniapp ----
    collections_to_move = [
        "auctions", "auction_bids", "character_locks",
        "coin_transactions", "trades", "notifications",
        "global_messages", "conversations", "messages",
    ]

    for cname in collections_to_move:
        src_coll = bot_db[cname]
        count = await src_coll.count_documents({})
        if count == 0:
            print(f"  {cname}: empty, skipping")
            continue

        tgt = mini_db[cname]
        existing = await tgt.count_documents({})
        if existing >= count:
            print(f"  {cname}: already migrated ({existing} docs)")
            continue

        docs = []
        async for d in src_coll.find({}):
            docs.append(d)

        if docs:
            await tgt.insert_many(docs)
            print(f"  {cname}: migrated {len(docs)} docs")
        else:
            print(f"  {cname}: no docs to migrate")

    # ---- 3. Migrate miniapp sequences ----
    seq_docs = []
    async for s in bot_db["sequences"].find({"_id": {"$regex": "^miniapp_"}}):
        seq_docs.append(s)
    if seq_docs:
        await mini_db["sequences"].insert_many(seq_docs)
        print(f"sequences: migrated {len(seq_docs)}")

    print("\nMigration complete.")
    bot.close()
    await mini.close()


if __name__ == "__main__":
    asyncio.run(migrate())
