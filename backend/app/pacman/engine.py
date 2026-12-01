from backend.app.config import settings

# Classic Maze Chase scoring (mirrors frontend/pacman/game.html).
SCORE_DOT = 10
SCORE_POWER = 50
SCORE_GHOSTS = (200, 400, 800, 1600)
SCORE_FRUITS = (100, 300, 500, 700, 1000)
PELLETS_PER_LEVEL = 244
MAX_FRUIT_PER_LEVEL = 2
MAX_GHOST4_PER_LEVEL = 1

# The 28x31 arcade maze can yield roughly 16,600 points per level:
# 244 pellets (2,600) + four 4-ghost combos (12,000) + two fruits (2,000).
# Keep a little headroom for future level layouts.
MIN_MAX_SCORE_PER_LEVEL = 18000


def level_bonus(level: int) -> int:
    bonuses = list(settings.PACMAN_LEVEL_BONUSES) or [0]
    idx = min(max(1, int(level)) - 1, len(bonuses) - 1)
    return int(bonuses[idx])


def calculate_reward(levels_cleared: int = 0, perfect_levels: int = 0,
                     fruits: int = 0, ghost4_levels: int = 0,
                     score: int = 0) -> int:
    return reward_breakdown(levels_cleared, perfect_levels, fruits,
                            ghost4_levels, score)["total"]


def reward_breakdown(levels_cleared: int = 0, perfect_levels: int = 0,
                     fruits: int = 0, ghost4_levels: int = 0,
                     score: int = 0) -> dict:
    levels = max(0, min(99, int(levels_cleared or 0)))
    perfects = max(0, min(levels, int(perfect_levels or 0)))
    # Fruits and the four-ghost bonus can happen on the *current*, not-yet-
    # cleared level too, so allow one extra level's worth of each.
    fruits = max(0, min(levels * MAX_FRUIT_PER_LEVEL + MAX_FRUIT_PER_LEVEL,
                        int(fruits or 0)))
    ghost4 = max(0, min(levels * MAX_GHOST4_PER_LEVEL + MAX_GHOST4_PER_LEVEL,
                        int(ghost4_levels or 0)))

    base = sum(level_bonus(i) for i in range(1, levels + 1))
    pct = max(0, int(settings.PACMAN_PERFECT_BONUS_PCT))
    perfect = sum(
        int(level_bonus(i) * pct / 100) for i in range(1, perfects + 1))
    fruit_coins = fruits * max(0, int(settings.PACMAN_FRUIT_COIN))
    ghost_coins = ghost4 * max(0, int(settings.PACMAN_GHOST4_COIN))
    rate = max(1, int(settings.PACMAN_SCORE_COIN_RATE))
    score_bonus = max(0, int(score or 0)) // rate
    total = base + perfect + fruit_coins + ghost_coins + score_bonus
    capped = min(int(settings.PACMAN_MAX_REWARD_PER_GAME), total)
    return {
        "levels": base,
        "perfect": perfect,
        "fruit": fruit_coins,
        "ghosts": ghost_coins,
        "score": score_bonus,
        "total": capped,
    }


def max_score_for_level(level: int) -> int:
    per_level = max(MIN_MAX_SCORE_PER_LEVEL,
                    int(settings.PACMAN_MAX_SCORE_PER_LEVEL))
    return max(1, int(level)) * per_level


def validate_progress(level: int, score: int, elapsed_ms: int,
                      prev_level: int = 0, prev_score: int = 0):
    if level < 0 or level > 99:
        return False, "level out of range"
    if score < 0:
        return False, "score out of range"
    if elapsed_ms < 0:
        return False, "elapsed time is invalid"
    if level < prev_level:
        return False, "level went backwards"
    if score < prev_score:
        return False, "score went backwards"
    if level == 0:
        # A run can end on the first level, so score still needs a ceiling.
        if score > max_score_for_level(1) + 5000:
            return False, "score is implausible for the level"
        return True, ""
    min_seconds = max(0.0, float(settings.PACMAN_MIN_LEVEL_SECONDS))
    minimum_ms = int(level * min_seconds * 1000)
    if elapsed_ms + 1500 < minimum_ms:
        return False, "levels cleared too quickly"
    if score > max_score_for_level(level) + 5000:
        return False, "score is implausible for the level"
    return True, ""


def validate_stats(levels_cleared: int, perfect_levels: int,
                   fruits: int, ghost4_levels: int):
    levels = max(0, min(99, int(levels_cleared or 0)))
    if int(perfect_levels or 0) > levels:
        return False, "perfect levels exceed cleared levels"
    # Fruits and the four-ghost bonus can happen on the *current*, not-yet-
    # cleared level too, so allow one extra level's worth of each.
    if int(fruits or 0) > levels * MAX_FRUIT_PER_LEVEL + MAX_FRUIT_PER_LEVEL:
        return False, "fruit count exceeds level maximum"
    if int(ghost4_levels or 0) > levels * MAX_GHOST4_PER_LEVEL + MAX_GHOST4_PER_LEVEL:
        return False, "ghost bonus exceeds cleared levels"
    return True, ""
