import pytest

from fcs import config
from functions.simulator.serve import ControlError, LocalController


def kinds(events):
    return [e["type"] for e in events]


def test_running_tick_emits_cars_pipeline_and_state():
    c = LocalController()
    evs = c.tick()
    assert kinds(evs) == ["cars", "pipeline", "pipeline", "clear", "pipeline", "state"]
    assert len(evs[0]["cars"]) == 50
    assert evs[-1]["elapsed_s"] == 1.0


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


def test_full_pipeline_warns_the_driver_and_slows_it_before_the_crash():
    c = LocalController(loop=False)
    opened, spoken, driver_speed_at_edge = [], [], None
    for _ in range(360):
        for ev in c.tick():
            if ev["type"] == "zone_open":
                opened.append((c.scenario.elapsed_s, ev["zone_id"]))
                assert ev["polygon"][0] == ev["polygon"][-1]
            if ev["type"] == "advisory" and ev["speak"]:
                spoken.append(ev)
            if ev["type"] == "cars":
                d = next(x for x in ev["cars"] if x["car_id"] == "driver")
                if driver_speed_at_edge is None and len(opened) > 1 and d["km"] <= 128.75:  # edge of N-254
                    driver_speed_at_edge = d["speed_kmh"]
    assert opened[0] == (190, "N-253")
    first = spoken[0]
    assert first["zone_id"] == "N-253" and first["advised_kmh"] == 20 and first["distance_m"] > 2000
    assert any(s["inside"] for s in spoken)
    assert driver_speed_at_edge is not None and driver_speed_at_edge <= 35


def test_lang_switch_and_reset_clear_zones():
    c = LocalController(loop=False)
    for _ in range(200):
        c.tick()
    assert c.state()["zones_open"] == 1
    assert c.set_lang("hi")["lang"] == "hi"
    with pytest.raises(ControlError):
        c.set_lang("fr")
    c.reset()
    assert c.state()["zones_open"] == 0 and c.last_driver_msg is None
