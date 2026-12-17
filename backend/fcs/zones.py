"""Danger-zone polygons: a corridor over one carriageway, upstream of a stop."""
from __future__ import annotations

from fcs import config
from fcs.road import Road

MEDIAN_GAP_M = 0.5  # the inner edge stops just short of the centre line


def zone_range(km_stop: float, dir: str, length_km: float = 1.5, past_m: float = 200) -> tuple[float, float]:
    """(km_low, km_high) of the zone. Upstream is higher km for N, lower km for S."""
    if dir == "N":
        return km_stop - past_m / 1000, km_stop + length_km
    return km_stop - length_km, km_stop + past_m / 1000


def signed_area(ring: list[list[float]]) -> float:
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:])) / 2


def zone_polygon(road: Road, km_stop: float, dir: str, length_km: float = 1.5, half_width_m: float = 9) -> list[list[float]]:
    """Closed counter-clockwise ring of [lng, lat] over carriageway `dir`."""
    lo, hi = zone_range(km_stop, dir, length_km)
    lo, hi = max(lo, 0.0), min(hi, road.length_km)
    n = max(2, int((hi - lo) / 0.05) + 1)  # a vertex every 50 m
    kms = [lo + (hi - lo) * i / (n - 1) for i in range(n)]
    outer = half_width_m  # metres left of the carriageway line (away from the median)
    inner = -min(half_width_m, road.offset_m - MEDIAN_GAP_M)  # towards the median, never across it
    left = [list(road.point_at(k, dir, extra_left_m=outer)) for k in kms]
    right = [list(road.point_at(k, dir, extra_left_m=inner)) for k in kms]
    ring = left + right[::-1]
    ring.append(ring[0])
    if signed_area(ring) < 0:
        ring.reverse()
    return [[round(x, 6), round(y, 6)] for x, y in ring]


def geofence_properties(dir: str, km: float, visibility_m: int) -> dict[str, str]:
    """At most 3 keys, values at most 40 characters (Amazon Location limits)."""
    return {"dir": dir, "km": f"{km:.1f}", "vis": str(int(visibility_m))}


__all__ = ["zone_polygon", "zone_range", "geofence_properties", "signed_area", "config"]
