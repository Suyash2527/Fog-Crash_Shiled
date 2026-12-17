import pytest

from fcs import config
from functions.simulator.serve import ControlError, LocalController


def kinds(events):
    return [e["type"] for e in events]


def test_running_tick_emits_cars_pipeline_and_state():
    c = LocalController()
    evs = c.tick()
    assert kinds(evs) == ["cars", "pipeline", "state"]
    assert len(evs[0]["cars"]) == 50
    assert evs[2]["elapsed_s"] == 1.0


def test_start_is_idempotent():
    c = LocalController(autostart=False)
    c.start()
    with pytest.raises(ControlError) as e:
        c.start()
    assert e.value.status == 409


def test_pause_holds_the_clock_and_resume_continues():
    c = LocalController()
    c.tick()
    c.pause()
    assert kinds(c.tick()) == ["state"]
    assert c.state()["elapsed_s"] == 1.0
    c.resume()
    c.tick()
    assert c.state()["elapsed_s"] == 2.0


def test_reset_rewinds_and_restores_fog():
    c = LocalController()
    c.set_fog(100, 110, 60)
    for _ in range(5):
        c.tick()
    s = c.reset()
    assert s["status"] == "IDLE" and s["elapsed_s"] == 0
    assert s["fog"] == {"km_from": config.FOG_KM[0], "km_to": config.FOG_KM[1], "visibility_m": config.FOG_VISIBILITY_M}


@pytest.mark.parametrize("args", [(130, 120, 40), (120, 130, 10), (120, 130, 2000), ("a", 130, 40)])
def test_fog_validates_range(args):
    with pytest.raises(ControlError) as e:
        LocalController().set_fog(*args)
    assert e.value.status == 400


def test_fog_change_reaches_the_cars():
    c = LocalController()
    c.set_fog(0, 200, 25)
    cars = c.tick()[0]["cars"]
    assert {car["visibility_m"] for car in cars} == {25}


def test_speed_only_allows_presets():
    c = LocalController()
    assert c.set_speed(5)["speed"] == 5
    with pytest.raises(ControlError):
        c.set_speed(3)


def test_finishes_without_loop():
    c = LocalController(loop=False)
    c.scenario.elapsed_s = config.SIM_MAX_SIM_S - 1
    c.tick()
    assert c.status == "FINISHED"
    c.start()
    assert c.status == "RUNNING" and c.state()["elapsed_s"] == 0
