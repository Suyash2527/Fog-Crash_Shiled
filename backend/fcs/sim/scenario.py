"""The demo scenario: 50 cars on the Yamuna Expressway, fog from km 120 to 135, and a truck that
brakes hard near km 127 on the Agra -> Noida (N) carriageway at minute 3."""
from __future__ import annotations

import random
import time

from fcs import config
from fcs.models import CarPosition
from fcs.road import Road
from fcs.sim.model import KMH, SimCar, step_direction

LANE_WIDTH_M = 3.5
TRIGGER_ID = "truck-trigger"
DRIVER_ID = "driver"


class Scenario:
    def __init__(self, road: Road, cars: list[SimCar], start_ts: float | None = None):
        self.road = road
        self.cars = cars
        self.elapsed_s = 0.0
        self.start_ts = time.time() if start_ts is None else start_ts
        self.fog = (config.FOG_KM[0], config.FOG_KM[1], config.FOG_VISIBILITY_M)
        self._trigger = next((c for c in cars if c.car_id == TRIGGER_ID), None)
        self._driver = next((c for c in cars if c.car_id == DRIVER_ID), None)

    # ---- construction -------------------------------------------------------------------------
    @classmethod
    def default(cls, seed: int = 7, road: Road | None = None, start_ts: float | None = None) -> "Scenario":
        road = road or Road.load()
        rng = random.Random(seed)
        cars: list[SimCar] = []

        def add(car_id: str, kind: str, dir: str, lane: int, km: float, speed_kmh: float) -> SimCar:
            car = SimCar(car_id, kind, dir, lane, km, speed_kmh * KMH, speed_kmh * KMH)
            cars.append(car)
            return car

        def random_vehicle(i: int, dir: str, km: float, lanes: tuple[int, ...]) -> None:
            heavy = rng.random() < 0.25
            kind = rng.choice(["bus", "truck"]) if heavy else "car"
            speed = rng.uniform(*(config.HEAVY_SPEED_KMH if heavy else config.CAR_SPEED_KMH))
            lane = 0 if heavy and 0 in lanes else rng.choice(lanes)
            add(f"{dir.lower()}-{i:02d}", kind, dir, lane, km, speed)

        # The trigger truck: cruises at 70 km/h and brakes at minute 3 so that it stops at km 127.
        trig_speed = 70.0
        brake_m = (trig_speed * KMH) ** 2 / (2 * config.TRIGGER_BRAKE_MS2)
        trig_start = config.TRIGGER_KM + (trig_speed * KMH * config.TRIGGER_AT_S + brake_m) / 1000.0
        trig = add(TRIGGER_ID, "truck", config.TRIGGER_DIR, 0, trig_start, trig_speed)
        trig.extra.update(scripted=True, phase="cruise")

        # The driver: a few km behind the truck on the same carriageway, at 90 km/h.
        add(DRIVER_ID, "driver", "N", 1, trig_start + config.DRIVER_START_BEHIND_KM, config.DRIVER_SPEED_KMH)


        # N carriageway (33 more vehicles):
        #  - 6 fast cars already ahead of the truck (they pull away in the fast lanes),
        #  - 18 timed to reach km 127 between 5 s and 50 s after the stop (they form the queue),
        #  - 9 behind the driver (they arrive later and pile up behind the driver).
        n = 0
        for km in _spaced(rng, 6, trig_start - 9.0, trig_start - 0.4, min_gap_km=0.1):
            add(f"n-{n:02d}", "car", "N", rng.choice((1, 2)), km, rng.uniform(*config.CAR_SPEED_KMH))
            n += 1
        for arrive_s in _spaced(rng, 18, config.TRIGGER_AT_S + 5, config.TRIGGER_AT_S + 50, min_gap_km=0.5):
            heavy = rng.random() < 0.25
            kind = rng.choice(["bus", "truck"]) if heavy else "car"
            speed = rng.uniform(*(config.HEAVY_SPEED_KMH if heavy else config.CAR_SPEED_KMH))
            km = config.TRIGGER_KM + speed * KMH * arrive_s / 1000.0
            if heavy:
                km = max(km, trig_start + 0.15)  # never start ahead of the truck in its lane
            add(f"n-{n:02d}", kind, "N", 0 if heavy else rng.choice((0, 1, 2)), km, speed)
            n += 1
        driver_km = trig_start + config.DRIVER_START_BEHIND_KM
        for km in _spaced(rng, 9, driver_km + 0.6, driver_km + 7.0, min_gap_km=0.1):
            random_vehicle(n, "N", km, (0, 1, 2))
            n += 1

        # S carriageway: 15 vehicles spread around the fog stretch.
        for i, km in enumerate(_spaced(rng, config.N_SOUTH, 108.0, 140.0, min_gap_km=0.15)):
            random_vehicle(i, "S", km, (0, 1, 2))

        _separate_lanes(cars, road.length_km)
        return cls(road, cars, start_ts)

    # ---- controls ------------------------------------------------------------------------------
    def set_fog(self, km_from: float, km_to: float, visibility_m: int) -> None:
        self.fog = (min(km_from, km_to), max(km_from, km_to), int(visibility_m))

    def set_driver_advisory(self, speed_kmh: float | None) -> None:
        if self._driver is not None:
            self._driver.target_ms = None if speed_kmh is None else speed_kmh * KMH

    def visibility_at(self, km: float) -> int:
        lo, hi, vis = self.fog
        return vis if lo <= km <= hi else config.CLEAR_VISIBILITY_M

    # ---- stepping ------------------------------------------------------------------------------
    def step(self, dt_s: float = 1.0) -> list[CarPosition]:
        self._script_trigger(dt_s)
        for d in ("N", "S"):
            step_direction([c for c in self.cars if c.dir == d], self.road.length_km, dt_s)
        self.elapsed_s += dt_s
        return self.positions()

    def positions(self) -> list[CarPosition]:
        ts = round(self.start_ts + self.elapsed_s, 3)
        out = []
        for c in self.cars:
            lng, lat = self.road.point_at(c.km, c.dir, extra_left_m=(1 - c.lane) * LANE_WIDTH_M)
            out.append(
                CarPosition(
                    car_id=c.car_id,
                    ts=ts,
                    lng=round(lng, 6),
                    lat=round(lat, 6),
                    km=round(c.km, 4),
                    dir=c.dir,
                    speed_kmh=round(c.speed_ms * 3.6, 1),
                    kind=c.kind,
                    visibility_m=self.visibility_at(c.km),
                )
            )
        return out

    def _script_trigger(self, dt: float) -> None:
        t = self._trigger
        if t is None:
            return
        phase = t.extra["phase"]
        now = self.elapsed_s
        if phase == "cruise" and now >= config.TRIGGER_AT_S:
            phase = "brake"
            t.blocks_all_lanes = True  # a crash in fog blocks the whole carriageway
        if phase == "brake":
            v_new = max(0.0, t.speed_ms - config.TRIGGER_BRAKE_MS2 * dt)
            if v_new == 0.0:
                phase, t.extra["stopped_at"] = "stopped", now + dt
        elif phase == "stopped":
            v_new = 0.0
            if now >= t.extra["stopped_at"] + config.TRIGGER_STOP_S:
                phase = "resume"
                t.blocks_all_lanes = False
        elif phase == "resume":
            v_new = min(t.desired_ms, t.speed_ms + config.MAX_ACCEL_MS2 * dt)
        else:
            v_new = t.desired_ms
        p = t.progress_m(self.road.length_km) + (t.speed_ms + v_new) / 2 * dt
        t.speed_ms = v_new
        t.set_progress_m(p, self.road.length_km)
        t.extra["phase"] = phase


def _spaced(rng: random.Random, count: int, lo: float, hi: float, min_gap_km: float) -> list[float]:
    """count random km values in [lo, hi], sorted, at least min_gap_km apart (jittered grid)."""
    if count == 0:
        return []
    slot = (hi - lo) / count
    gap = min(min_gap_km, slot * 0.9)
    return [lo + i * slot + rng.uniform(0, slot - gap) for i in range(count)]


def _separate_lanes(cars: list[SimCar], road_len_km: float) -> None:
    """Start every vehicle at least a 2-second gap from the one ahead in its lane: move cars to a
    lane with room first, and only slow a vehicle down if no lane has room."""

    def fits(car: SimCar, lane: int) -> bool:
        p = car.progress_m(road_len_km)
        for o in cars:
            if o is car or o.dir != car.dir or o.lane != lane:
                continue
            op = o.progress_m(road_len_km)
            ahead, behind = (o, car) if op >= p else (car, o)
            if abs(op - p) < config.FOLLOW_GAP_S * behind.speed_ms + config.MIN_GAP_M:
                return False
        return True

    for car in sorted(cars, key=lambda c: c.progress_m(road_len_km), reverse=True):
        if car.extra.get("scripted") or car.car_id == DRIVER_ID:
            continue
        lanes = (0,) if car.kind in ("bus", "truck") else (car.lane, *[l for l in (0, 1, 2) if l != car.lane])
        for _ in range(100):  # nudge upstream in 20 m steps until a lane has room
            free = [l for l in lanes if fits(car, l)]
            if free:
                car.lane = free[0]
                break
            car.set_progress_m(car.progress_m(road_len_km) - 20.0, road_len_km)
