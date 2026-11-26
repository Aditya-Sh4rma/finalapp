from backend.app.config import settings


def calculate_reward(score: int) -> int:
    score = max(0, int(score or 0))
    divisor = max(1, int(settings.PACMAN_REWARD_DIVISOR))
    return min(int(settings.PACMAN_MAX_REWARD), score // divisor)


def validate_result(score: int, level: int, elapsed_seconds: float):
    if score < 0 or score > settings.PACMAN_MAX_SCORE:
        return False, "score out of range"
    if level < 1 or level > 99:
        return False, "level out of range"
    if elapsed_seconds is None or elapsed_seconds < 0:
        return False, "session has no valid start time"
    min_seconds = max(0.0, float(settings.PACMAN_MIN_SECONDS))
    if elapsed_seconds < min_seconds:
        return False, "game ended too quickly"
    # Pac-Man scoring is quick, but not infinite. Keep a generous ceiling so
    # honest long runs pass while impossible submissions are rejected.
    ceiling = int(elapsed_seconds * 90) + 2500
    if score > ceiling:
        return False, "score is implausible for the elapsed time"
    return True, ""
