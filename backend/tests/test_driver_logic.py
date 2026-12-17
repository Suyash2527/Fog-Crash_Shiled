from fcs.advisory import forecast_along_road
from fcs.driver_logic import DriverState, decide
from fcs.models import CarPosition

ZONES = {"N-253": {"dir": "N", "km_lo": 126.55, "km_hi": 128.25, "km": 126.75, "vis": 40}}


def driver(km, speed=90.0, dir="N"):
    return CarPosition("driver", 0, 0, 0, km, dir, speed, "driver", 40)


def test_far_away_is_clear():
    msg, st, adv = decide(forecast_along_road(ZONES, 140, 90), driver(140), {}, DriverState(), 0)
    assert msg["type"] == "clear" and adv is None


def test_approaching_speaks_once_then_repeats_if_still_fast():
    st = DriverState()
    d = driver(131.0)
    msg, st, adv = decide(forecast_along_road(ZONES, d.km, d.speed_kmh), d, {"N-253": 0.0}, st, 100)
    assert msg["type"] == "advisory" and msg["speak"] and adv == 20
    assert msg["text"] == "Fog crash ahead in 2800 metres. Slow to 20."
    msg, st, _ = decide(forecast_along_road(ZONES, 130.8, 90), driver(130.8), {}, st, 105)
    assert not msg["speak"]
    msg, st, _ = decide(forecast_along_road(ZONES, 130.5, 90), driver(130.5), {}, st, 111)
    assert msg["speak"]  # 11 s later and still 90 vs 20
    msg, st, _ = decide(forecast_along_road(ZONES, 128.8, 20), driver(128.8, 20), {}, st, 125)
    assert not msg["speak"]  # slowed down: stay quiet


def test_opposite_direction_driver_is_never_warned():
    d = driver(125.0, dir="S")
    msg, _, adv = decide(forecast_along_road(ZONES, d.km, 90), d, {}, DriverState(), 0)
    assert msg["type"] == "clear" and adv is None


def test_hindi():
    d = driver(129.25)
    msg, _, _ = decide(forecast_along_road(ZONES, d.km, 90), d, {}, DriverState(lang="hi"), 0)
    assert msg["text"] == "आगे 1000 मीटर पर कोहरे में हादसा। रफ़्तार 20 करें।"
