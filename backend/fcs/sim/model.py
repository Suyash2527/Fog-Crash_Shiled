"""Pure traffic model: car following on one carriageway direction at a time.

Cars are kept per direction in travel order (front first) and each one is updated from the car
ahead of it in its lane: keep at least a FOLLOW_GAP_S gap, brake up to MAX_BRAKE_MS2, accelerate
up to MAX_ACCEL_MS2. A stopped "blocker" (the crashed trigger truck) blocks every lane.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

from fcs import config

KMH = 1 / 3.6


@dataclass
class SimCar:
    car_id: str
    kind: str
    dir: str
    lane: int
    km: float
    speed_ms: float
    desired_ms: float
    accel_ms2: float = config.MAX_ACCEL_MS2
    brake_ms2: float = config.MAX_BRAKE_MS2
    blocks_all_lanes: bool = False
    # Optional override: a target speed reached at its own rate (used for the driver's advisory).
    target_ms: float | None = None
    target_rate_ms2: float = config.DRIVER_ACCEL_MS2
    extra: dict = field(default_factory=dict)

    def progress_m(self, road_len_km: float) -> float:
        """Metres travelled along this car's direction (bigger = further ahead)."""
        return self.km * 1000.0 if self.dir == "S" else (road_len_km - self.km) * 1000.0

    def set_progress_m(self, p: float, road_len_km: float) -> None:
        km = p / 1000.0 if self.dir == "S" else road_len_km - p / 1000.0
        self.km = min(max(km, 0.0), road_len_km)


def safe_follow_speed(gap_m: float, leader_ms: float, brake_ms2: float, dt: float) -> float:
    """Highest speed that keeps the 2-second gap and lets the car stop behind its leader."""
    room = max(0.0, gap_m - config.MIN_GAP_M)
    v_gap = room / config.FOLLOW_GAP_S
    b = brake_ms2
    v_stop = -b * dt + math.sqrt((b * dt) ** 2 + leader_ms**2 + 2 * b * room)
    return max(0.0, min(v_gap, v_stop))


def step_direction(cars: list[SimCar], road_len_km: float, dt: float) -> None:
    """Advance every car of one direction by dt seconds, in place."""
    order = sorted(cars, key=lambda c: c.progress_m(road_len_km), reverse=True)  # front first
    lane_front: dict[int, SimCar] = {}  # nearest already-updated car ahead, per lane
    blockers: list[SimCar] = []
    for car in order:
        if not car.extra.get("scripted"):  # the trigger truck is moved by the scenario script
            _follow(car, lane_front.get(car.lane), blockers, road_len_km, dt)
        lane_front[car.lane] = car
        if car.blocks_all_lanes:
            blockers.append(car)


def _follow(car: SimCar, lane_leader: SimCar | None, blockers: list[SimCar], road_len_km: float, dt: float) -> None:
    car_p = car.progress_m(road_len_km)
    leaders = [l for l in [lane_leader, *blockers] if l is not None and l.progress_m(road_len_km) > car_p]
    desired = car.desired_ms if car.target_ms is None else min(car.desired_ms, car.target_ms)
    v_traffic = math.inf
    nearest_p = None
    for leader in leaders:
        lp = leader.progress_m(road_len_km)
        v_traffic = min(v_traffic, safe_follow_speed(lp - car_p, leader.speed_ms, car.brake_ms2, dt))
        nearest_p = lp if nearest_p is None else min(nearest_p, lp)

    if v_traffic < desired:  # traffic binds: full braking, normal acceleration
        v_target, down, up = v_traffic, car.brake_ms2, car.accel_ms2
    elif car.target_ms is not None:  # the driver's advisory binds: its own rate both ways
        v_target, down, up = desired, car.target_rate_ms2, car.target_rate_ms2
    else:
        v_target, down, up = desired, car.brake_ms2, car.accel_ms2
    v_new = max(0.0, min(max(v_target, car.speed_ms - down * dt), car.speed_ms + up * dt))

    new_p = car_p + (car.speed_ms + v_new) / 2 * dt
    if nearest_p is not None and new_p > nearest_p - 4.0:
        # Never drive through the car ahead (a fog crash is nose to tail, not overlap).
        new_p = max(car_p, nearest_p - 4.0)
        v_new = min(v_new, (new_p - car_p) / dt)
    car.speed_ms = v_new
    car.set_progress_m(new_p, road_len_km)
