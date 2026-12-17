import json

import pytest

from fcs import config
from fcs.models import CarPosition
from fcs.sim.scenario import DRIVER_ID, TRIGGER_ID, Scenario


@pytest.fixture(scope="module")
def road():
    from fcs.road import Road

    return Road.load()


def run(scenario: Scenario, steps: int) -> list[CarPosition]:
    pos: list[CarPosition] = []
    for _ in range(steps):
        pos = scenario.step()
    return pos


def test_fifty_cars(road):
    pos = Scenario.default(road=road).step()
    assert len(pos) == 50
    assert sum(p.dir == "N" for p in pos) == 35
    assert sum(p.car_id == "driver" for p in pos) == 1
    assert len({p.car_id for p in pos}) == 50


def test_no_overtaking_through_cars(road):
    s = Scenario.default(road=road)

    def lane_orders():
        orders = {}
        for c in s.cars:
            orders.setdefault((c.dir, c.lane), []).append(c)
        return {
            k: [c.car_id for c in sorted(v, key=lambda c: c.progress_m(road.length_km), reverse=True)]
            for k, v in orders.items()
        }

    before = lane_orders()
    for _ in range(300):
        s.step()
        assert lane_orders() == before


def test_stop_ripples_back(road):
    pos = run(Scenario.default(road=road), 240)
    window = [p for p in pos if p.dir == "N" and 127.0 <= p.km <= 129.5]
    assert window, "expected a queue behind the stopped truck"
    assert sum(p.speed_kmh for p in window) / len(window) < 30


def test_driver_obeys_advisory(road):
    s = Scenario.default(road=road)
    s.set_driver_advisory(40)
    pos = run(s, 20)
    driver = next(p for p in pos if p.car_id == "driver")
    assert driver.speed_kmh <= 41


def test_driver_resumes_after_advisory_cleared(road):
    s = Scenario.default(road=road)
    s.set_driver_advisory(40)
    run(s, 20)
    s.set_driver_advisory(None)
    pos = run(s, 20)
    assert next(p for p in pos if p.car_id == "driver").speed_kmh >= 89


def test_fog_sets_visibility(road):
    s = Scenario.default(road=road)
    s.cars[0].km = 125.0
    s.cars[1].km = 100.0
    by_id = {p.car_id: p for p in s.positions()}
    assert by_id[s.cars[0].car_id].visibility_m == 40
    assert by_id[s.cars[1].car_id].visibility_m == 1000


def test_set_fog_moves_the_fog(road):
    s = Scenario.default(road=road)
    s.set_fog(100, 110, 60)
    assert s.visibility_at(105) == 60
    assert s.visibility_at(125) == config.CLEAR_VISIBILITY_M


def test_trigger_truck_stops_near_km_127_then_moves_off(road):
    s = Scenario.default(road=road)
    pos = run(s, int(config.TRIGGER_AT_S) + 10)
    truck = next(p for p in pos if p.car_id == TRIGGER_ID)
    assert truck.speed_kmh == 0
    assert abs(truck.km - config.TRIGGER_KM) < 0.1
    pos = run(s, int(config.TRIGGER_STOP_S) + 30)
    assert next(p for p in pos if p.car_id == TRIGGER_ID).speed_kmh > 0


def test_driver_starts_a_few_km_behind_the_truck(road):
    pos = {p.car_id: p for p in Scenario.default(road=road).positions()}
    gap = pos[DRIVER_ID].km - pos[TRIGGER_ID].km
    assert pos[DRIVER_ID].dir == "N" and 2 <= gap <= 8


def test_speeds_match_vehicle_kind(road):
    for p in Scenario.default(road=road).positions():
        if p.kind == "car":
            assert 79 <= p.speed_kmh <= 101
        elif p.kind in ("bus", "truck") and p.car_id != TRIGGER_ID:
            assert p.speed_kmh <= 81


def test_car_position_json_round_trip(road):
    p = Scenario.default(road=road).positions()[0]
    assert CarPosition.from_json(p.to_json()) == p
    assert set(json.loads(p.to_json())) == {
        "car_id", "ts", "lng", "lat", "km", "dir", "speed_kmh", "kind", "visibility_m"
    }


def test_same_seed_same_scenario(road):
    a = run(Scenario.default(seed=3, road=road, start_ts=0), 50)
    b = run(Scenario.default(seed=3, road=road, start_ts=0), 50)
    assert a == b
