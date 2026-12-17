"""Safe speed for a given fog visibility: the speed from which a driver can stop within the
distance they can see, with a reaction time and a damp-road friction coefficient."""
from __future__ import annotations

import math

from fcs import config


def stopping_speed_kmh(visibility_m: float, reaction_s: float = config.REACTION_S, mu: float = config.FRICTION) -> float:
    """v = mu*g*(-t + sqrt(t^2 + 2*d/(mu*g))), in km/h."""
    if visibility_m <= 0:
        return 0.0
    mg = mu * config.G
    v_ms = mg * (-reaction_s + math.sqrt(reaction_s**2 + 2 * visibility_m / mg))
    return v_ms * 3.6


def advised_speed_kmh(visibility_m: float, zone_speed_kmh: float) -> int:
    """The lower of the stopping speed and the zone's traffic speed, rounded down to a multiple
    of 5, never below MIN_ADVISED_KMH."""
    v = min(stopping_speed_kmh(visibility_m), max(0.0, zone_speed_kmh))
    return max(config.MIN_ADVISED_KMH, int(v // 5) * 5)


def comply_speed_kmh(advised_kmh: float, distance_m: float, decel_ms2: float = config.DRIVER_COMPLY_DECEL_MS2) -> float:
    """Highest speed now from which braking at `decel_ms2` still reaches `advised_kmh` at the zone
    edge `distance_m` ahead: sqrt(v_adv^2 + 2*a*d). Inside the zone (d = 0) it is the advised speed."""
    v_adv = max(advised_kmh, 0.0) / 3.6
    return math.sqrt(v_adv**2 + 2 * decel_ms2 * max(distance_m, 0.0)) * 3.6
