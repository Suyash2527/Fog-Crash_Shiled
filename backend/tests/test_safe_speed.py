import pytest

from fcs.safe_speed import advised_speed_kmh, stopping_speed_kmh


@pytest.mark.parametrize("d,expected", [(30, 38), (50, 53), (100, 82)])
def test_stopping_speed_matches_doc(d, expected):
    assert abs(stopping_speed_kmh(d) - expected) <= 1


def test_advised_is_floor_and_min():
    assert 45 <= stopping_speed_kmh(40) < 47
    assert advised_speed_kmh(40, 70) == 45
    assert advised_speed_kmh(40, 12) == 20


def test_zero_visibility_is_minimum():
    assert stopping_speed_kmh(0) == 0
    assert advised_speed_kmh(0, 90) == 20


def test_advised_always_multiple_of_five():
    for vis in range(20, 300, 7):
        for zone in (0, 33, 61, 120):
            v = advised_speed_kmh(vis, zone)
            assert v % 5 == 0 and v >= 20
