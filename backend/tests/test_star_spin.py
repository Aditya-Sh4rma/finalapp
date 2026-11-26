from datetime import datetime, timezone

import pytest

from backend.app.services import spin_daily, star_wallet
from backend.app.utils import ApiError

UTC = timezone.utc


def test_ist_reset_is_fixed_midnight_not_rolling():
    before = datetime(2026, 11, 25, 18, 29, tzinfo=UTC)  # 23:59 IST
    after = datetime(2026, 11, 25, 18, 30, tzinfo=UTC)   # 00:00 IST
    assert spin_daily.day_key(before) == '2026-11-25'
    assert spin_daily.day_key(after) == '2026-11-26'
    assert spin_daily.reset_at(before).isoformat() == '2026-11-25T18:30:00+00:00'
    assert spin_daily.reset_at(after).isoformat() == '2026-11-26T18:30:00+00:00'


def test_paid_ladder_is_server_owned_and_stops_after_sixteen():
    doc = {
        'star_balance': 7, 'spin_paid_step': 0, 'spin_free_used': False,
        'spin_ad_used': False,
    }
    state = spin_daily._state(doc, '2026-11-26')
    assert state['free_available'] is True
    assert state['ad_available'] is True
    assert state['paid_cost'] == 1
    doc['spin_paid_step'] = 1
    assert spin_daily._state(doc, '2026-11-26')['paid_cost'] == 2
    doc['spin_paid_step'] = 4
    assert spin_daily._state(doc, '2026-11-26')['paid_cost'] == 16
    doc['spin_paid_step'] = 5
    state = spin_daily._state(doc, '2026-11-26')
    assert state['paid_cost'] is None
    assert state['paid_maxed'] is True


def test_star_topup_minimum_and_upper_guard():
    assert star_wallet._clean_amount(10) == 10
    with pytest.raises(ApiError):
        star_wallet._clean_amount(9)
    with pytest.raises(ApiError):
        star_wallet._clean_amount(0)
    with pytest.raises(ApiError):
        star_wallet._clean_amount(True)


def test_star_to_coin_rate_and_amount_validation():
    from backend.app.config import settings

    assert int(settings.STAR_TO_COIN_RATE) == 50
    assert star_wallet._clean_stars(1) == 1
    assert star_wallet._clean_stars('25') == 25
    for bad in (0, -3, True, 'x', None):
        with pytest.raises(ApiError):
            star_wallet._clean_stars(bad)


def test_conversion_request_id_validation():
    assert star_wallet._clean_request_id('6d0d8c2e-3ec4-4a2a') == '6d0d8c2e-3ec4-4a2a'
    for bad in ('', 'short', 'has spaces here', 'x' * 90, None):
        with pytest.raises(ApiError):
            star_wallet._clean_request_id(bad)
