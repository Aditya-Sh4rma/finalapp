import asyncio
import logging

from backend.app.db import character_locks
from backend.app.services.ownership import owned_count
from backend.app.utils import ApiError, utcnow

logger = logging.getLogger(__name__)


class LockBusy(ApiError):
    def __init__(self, detail="Character copies are locked by another offer"):
        super().__init__(409, "LOCK_BUSY", detail)


async def locked_qty(user_id: int, character_id: int) -> int:
    pipeline = [
        {
            "$match": {
                "user_id": user_id,
                "character_id": character_id,
                "status": "active",
            }
        },
        {"$group": {"_id": None, "total": {"$sum": "$quantity"}}},
    ]
    rows = await character_locks.aggregate(pipeline).to_list(1)
    return rows[0]["total"] if rows else 0


async def available_qty(user_id: int, character_id: int) -> int:
    owned = await owned_count(user_id, character_id)
    locked = await locked_qty(user_id, character_id)
    return max(0, owned - locked)


async def acquire_lock(
    user_id: int,
    character_id: int,
    quantity: int,
    lock_type: str,
    reference: str,
) -> str:
    """Insert a lock then verify availability; retry on contention."""
    for attempt in range(4):
        res = await character_locks.insert_one({
            "user_id": user_id,
            "character_id": character_id,
            "quantity": quantity,
            "lock_type": lock_type,
            "reference": reference,
            "status": "active",
            "created_at": utcnow(),
        })
        owned = await owned_count(user_id, character_id)
        total_locked = await locked_qty(user_id, character_id)
        if total_locked <= owned:
            return str(res.inserted_id)
        await character_locks.delete_one({"_id": res.inserted_id})
        logger.info("Lock contention u=%s c=%s attempt=%d", user_id, character_id, attempt)
        await asyncio.sleep(0.05 * (attempt + 1))
    raise LockBusy()


async def release_reference(reference: str) -> int:
    """Release all active locks for a reference (e.g. 'auction:<id>', 'trade:<n>')."""
    res = await character_locks.update_many(
        {"reference": reference, "status": "active"},
        {"$set": {"status": "released", "released_at": utcnow()}},
    )
    return res.modified_count


async def serialize_lock(doc: dict) -> dict:
    return {
        "id": str(doc["_id"]),
        "user_id": doc.get("user_id"),
        "character_id": doc.get("character_id"),
        "quantity": doc.get("quantity"),
        "lock_type": doc.get("lock_type"),
        "reference": doc.get("reference"),
        "status": doc.get("status"),
        "created_at": doc.get("created_at"),
    }
