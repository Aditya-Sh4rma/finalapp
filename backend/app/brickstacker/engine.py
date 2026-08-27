"""Brick Stacker — reward calculation and result validation (pure logic)."""

from backend.app.config import settings


def calculate_reward(height: int) -> int:
    """Return coin reward for a given tower height."""
    for lo, hi, coins in settings.BRICK_STACKER_REWARD_TIERS:
        if lo <= height <= hi:
            return coins
    return 0


def validate_result(height: int, score: int) -> bool:
    """Basic sanity check on reported game result."""
    if height < 1 or height > settings.BRICK_STACKER_MAX_HEIGHT:
        return False
    if score < 0 or score > height * 3 + 200:
        return False
    return True
