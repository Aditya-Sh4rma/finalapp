"""Repair Mini-App identities overwritten by legacy numeric dev auth.

Before DEV_KEY enforcement, `?dev_id=<telegram_id>` created/updated
`miniapp_users` rows with synthetic `dev_<id>` usernames and `DevUser<id>`
first names. This script restores the real Telegram identity from the bot's
`users` collection.

Safe by default: without flags it only reports affected documents. Use
`--apply` to write the repairs. The script is idempotent and never prints
credentials.
"""
import argparse
import asyncio
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from motor.motor_asyncio import AsyncIOMotorClient  # noqa: E402

from backend.app.config import settings  # noqa: E402
from backend.app.utils import clean_username  # noqa: E402

DEV_USERNAME_RE = re.compile(r"^dev_\d+$")


async def repair(apply: bool) -> dict:
    bot_url = settings.MONGO_URL
    mini_url = settings.MINIAPP_MONGO_URL or bot_url
    bot_client = AsyncIOMotorClient(bot_url, appname="repair-dev-usernames")
    mini_client = AsyncIOMotorClient(mini_url, appname="repair-dev-usernames")
    try:
        bot_db = bot_client[settings.MONGO_DB]
        mini_db = mini_client[settings.MINIAPP_MONGO_DB]
        # The bot stores players in `user_collection_lmaoooo`; tolerate the
        # legacy `users` name as a fallback for older deployments.
        bot_users = bot_db["user_collection_lmaoooo"]
        if await bot_db.list_collection_names() and \
                "user_collection_lmaoooo" not in \
                await bot_db.list_collection_names():
            bot_users = bot_db["users"]

        stats = {"affected": 0, "restored": 0, "skipped": 0}
        cursor = mini_db.miniapp_users.find(
            {"username": {"$regex": r"^dev_[0-9]+$"}},
            {"telegram_id": 1, "username": 1, "first_name": 1},
        )
        async for doc in cursor:
            stats["affected"] += 1
            telegram_id = doc.get("telegram_id")
            if not telegram_id:
                stats["skipped"] += 1
                continue

            real = await bot_users.find_one(
                {"id": telegram_id},
                {"id": 1, "username": 1, "first_name": 1},
            )
            if not real:
                stats["skipped"] += 1
                print(f"skip {telegram_id}: no bot user found")
                continue

            username = clean_username(real.get("username"), telegram_id)
            first_name = real.get("first_name") or ""
            updates = {}
            if username != (doc.get("username") or ""):
                updates["username"] = username
            if first_name and first_name != (doc.get("first_name") or ""):
                updates["first_name"] = first_name

            if not updates:
                print(f"ok   {telegram_id}: already restored")
                continue

            stats["restored"] += 1
            action = "fix " if apply else "would fix"
            print(f"{action} {telegram_id}: username={username!r} "
                  f"first_name={first_name!r}")
            if apply:
                await mini_db.miniapp_users.update_one(
                    {"_id": doc["_id"]}, {"$set": updates})

        return stats
    finally:
        bot_client.close()
        if mini_client is not bot_client:
            mini_client.close()


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Restore Telegram identities corrupted by legacy dev auth")
    parser.add_argument(
        "--apply", action="store_true",
        help="write repairs (default is a dry run)")
    parser.add_argument(
        "--dry-run", action="store_true",
        help="report only; this is the default")
    args = parser.parse_args()

    apply = args.apply and not args.dry_run
    stats = asyncio.run(repair(apply))
    mode = "applied" if apply else "dry-run"
    print(f"{mode}: affected={stats['affected']} "
          f"restored={stats['restored']} skipped={stats['skipped']}")
    if not apply:
        print("No changes written. Re-run with --apply to repair.")


if __name__ == "__main__":
    main()
