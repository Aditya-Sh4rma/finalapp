from backend.app.brickstacker import engine


def test_reward_scales_with_height():
    assert engine.calculate_reward(0) == 0
    assert engine.calculate_reward(-1) == 0
    assert engine.calculate_reward(5) == 5 * engine.settings.BRICK_STACKER_COINS_PER_BRICK


def test_instant_high_height_is_rejected():
    ok, reason = engine.validate_result(999, 999, elapsed_seconds=0.1)
    assert ok is False
    assert "implausible" in reason


def test_height_must_fit_elapsed_time():
    assert engine.validate_result(5, 15, 0.5)[0] is False
    assert engine.validate_result(5, 15, 1.0)[0] is True


def test_score_tolerance_is_bounded():
    height = 10
    maximum = engine.max_score_for(height)
    tolerance = max(10, height)
    assert engine.validate_result(height, maximum + tolerance, 10)[0] is True
    ok, reason = engine.validate_result(
        height, maximum + tolerance + 1, 10)
    assert ok is False
    assert "too high" in reason


def test_impossible_values_are_rejected():
    assert engine.validate_result(-1, 0, 10)[0] is False
    assert engine.validate_result(1000, 1000, 1000)[0] is False
    assert engine.validate_result(5, 4, 10)[0] is False
    assert engine.validate_result(5, 15, -1)[0] is False
