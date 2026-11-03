from backend.app.config import settings


def calculate_reward(height: int) -> int:
    if height <= 0:
        return 0
    return height * settings.BRICK_STACKER_COINS_PER_BRICK


def max_score_for(height: int) -> int:
    cap = settings.BRICK_STACKER_MAX_COMBO
    capped = min(height, cap)
    total = sum(2 + combo for combo in range(1, capped + 1))
    total += (height - capped) * (2 + cap)
    return total


def validate_result(height: int, score: int, elapsed_seconds: float):
    """Return (ok, reason) for a submitted Brick Stacker result."""
    if height < 0 or height > settings.BRICK_STACKER_MAX_HEIGHT:
        return False, "height out of range"
    if elapsed_seconds is None or elapsed_seconds < 0:
        return False, "session has no valid start time"

    min_seconds = settings.BRICK_STACKER_MIN_BRICK_SECONDS
    max_height = int(elapsed_seconds / min_seconds) + 2
    if height > max_height:
        return False, "height is implausible for the elapsed time"

    if score < height:
        return False, "score is below the reported height"

    tolerance = max(10, height)
    if score > max_score_for(height) + tolerance:
        return False, "score is too high for the reported height"
    return True, ""
