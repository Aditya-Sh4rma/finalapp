from backend.app.config import settings
from backend.app.pacman.engine import calculate_reward, validate_result


def test_reward_uses_score_divisor_and_cap():
    assert calculate_reward(0) == 0
    assert calculate_reward(199) == 9
    assert calculate_reward(4000) == 200
    assert calculate_reward(10_000_000) == settings.PACMAN_MAX_REWARD


def test_result_validation_blocks_impossible_scores():
    assert validate_result(0, 1, 10)[0] is True
    assert validate_result(5000, 3, 120)[0] is True
    assert validate_result(-1, 1, 10)[0] is False
    assert validate_result(200000, 99, 1)[0] is False
    assert validate_result(999999, 1, 60)[0] is False
    assert validate_result(500, 0, 10)[0] is False
