from __future__ import annotations

import asyncio
import logging

from percepta.config import Settings
from percepta.pipeline import DailyCollectionError, run_daily_collection


logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
logger = logging.getLogger("percepta.daily")


async def _run() -> None:
    settings = Settings.from_env()
    try:
        results = await run_daily_collection(settings)
    except DailyCollectionError:
        logger.exception("Daily trend collection failed")
        raise
    for result in results:
        logger.info(
            "Collection complete platform=%s date=%s sample=%d frequencies=%d active_trends=%d",
            result.platform.value,
            result.collected_on.isoformat(),
            result.sample_size,
            result.frequency_count,
            result.active_trend_count,
        )


def main() -> None:
    asyncio.run(_run())


if __name__ == "__main__":
    main()
