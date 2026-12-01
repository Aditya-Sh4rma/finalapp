from backend.app.config import settings
from backend.app.pacman import engine


def test_level_bonus_and_rewards_are_server_owned():
    assert engine.level_bonus(1) == 10
    assert engine.level_bonus(99) == settings.PACMAN_LEVEL_BONUSES[-1]
    assert engine.calculate_reward(0) == 0
    assert engine.calculate_reward(2) == 25
    # 3 levels = 50 base, one perfect +20%, one fruit, one ghost4
    val = engine.calculate_reward(3, perfect_levels=1, fruits=1, ghost4_levels=1)
    assert val == 50 + 2 + 1 + 2
    assert engine.calculate_reward(99, 99, 99, 99) <= settings.PACMAN_MAX_REWARD_PER_GAME


def test_progress_validation_blocks_impossible_runs():
    assert engine.validate_progress(1, 1000, 15000)[0] is True
    assert engine.validate_progress(1, 1000, 1000)[0] is False
    assert engine.validate_progress(1, 9999999, 15000)[0] is False
    assert engine.validate_progress(1, 500, 15000, prev_level=2)[0] is False
    assert engine.validate_progress(1, 500, 15000, prev_score=600)[0] is False
    assert engine.validate_progress(0, 16000, 60000)[0] is True
    assert engine.validate_progress(0, 9999999, 60000)[0] is False


def test_stats_caps():
    assert engine.validate_stats(2, 1, 4, 1)[0] is True
    assert engine.validate_stats(2, 3, 0, 0)[0] is False
    assert engine.validate_stats(2, 0, 9, 0)[0] is False


def test_score_bonus_and_breakdown():
    out = engine.reward_breakdown(1, 0, 0, 0, 2500)
    assert out["levels"] == 10
    assert out["score"] == 2
    assert out["total"] == 12
    assert engine.calculate_reward(99, 99, 99, 99, 999999) <= settings.PACMAN_MAX_REWARD_PER_GAME


def test_current_level_fruit_and_ghost_bonus_are_valid():
    # Game over on level 1: 1 fruit and one four-ghost bonus can happen
    # before the level is cleared.
    assert engine.validate_stats(0, 0, 1, 1)[0] is True
    assert engine.validate_stats(0, 0, 3, 0)[0] is False
    assert engine.validate_stats(1, 1, 3, 1)[0] is True
