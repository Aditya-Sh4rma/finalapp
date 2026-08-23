"""Seed an isolated test database by COPYING a few docs from the live DB.

Reads prod collections read-only; writes only to TEST_DB.
"""
import asyncio
import os
import sys

from pymongo import AsyncMongoClient

MONGO_URL = os.environ["MONGO_URL"]
PROD_DB = os.environ.get("PROD_DB_NAME", "Character_catcher")  # real game DB
TEST_DB = os.environ["TEST_DB"]

assert TEST_DB != PROD_DB, "SAFETY: TEST_DB must differ from the production DB name"


async def main():
    client = AsyncMongoClient(MONGO_URL)
    prod = client[PROD_DB]
    test = client[TEST_DB]

    # wipe previous test data
    await client.drop_database(TEST_DB)

    chars = await prod["anime_characters_lol"].find({}).to_list(100)
    await test["anime_characters_lol"].insert_many(chars)
    print(f"copied {len(chars)} characters")

    # copy 2 real users (read-only copy) so username search works
    users = await prod["user_collection_lmaoooo"].find({}).limit(3).to_list(3)
    if users:
        await test["user_collection_lmaoooo"].insert_many(users)
        print(f"copied {len(users)} sample users")
        for u in users:
            print("  user:", u.get("id"), u.get("username"), u.get("first_name"))

    print("TEST_DB seeded:", TEST_DB)
    await client.close()


if __name__ == "__main__":
    asyncio.run(main())
