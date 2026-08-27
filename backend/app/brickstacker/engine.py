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


def validate_result(height: int, score: int) -> bool:
    if height < 0 or height > settings.BRICK_STACKER_MAX_HEIGHT:
        return False
    if score < height:
        return False
    if score > max_score_for(height) + 200:
        return False
    return True
