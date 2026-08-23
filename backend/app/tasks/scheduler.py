import asyncio
import logging

from backend.app.config import settings

logger = logging.getLogger(__name__)


async def scheduler_loop():
    from backend.app.services.auctions import finalize_expired_auctions
    from backend.app.services.trades import expire_stale_trades

    while True:
        try:
            finalized = await finalize_expired_auctions()
            if finalized:
                logger.info("Finalized %d expired auction(s)", finalized)
        except Exception:
            logger.exception("Auction finalizer error")
        try:
            expired = await expire_stale_trades()
            if expired:
                logger.info("Expired %d stale trade(s)", expired)
        except Exception:
            logger.exception("Trade expirer error")
        await asyncio.sleep(settings.SCHEDULER_INTERVAL_SECONDS)


def start_scheduler() -> asyncio.Task:
    return asyncio.create_task(scheduler_loop())
