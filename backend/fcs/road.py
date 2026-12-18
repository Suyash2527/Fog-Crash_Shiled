"""The Yamuna Expressway as a polyline, with km <-> lat/lng maths.

km counts from the Greater Noida end. dir "S" drives towards higher km (Noida to Agra),
dir "N" towards lower km. Each carriageway is offset to its own left (India drives on the left).
Pure Python (no shapely) so Lambdas stay dependency-free.
"""
from __future__ import annotations

import bisect
import json
import math
from pathlib import Path

from fcs import config

EARTH_R_M = 6_371_008.8
DEFAULT_PATH = Path(__file__).resolve().parent.parent / "data" / "yamuna_expressway.geojson"

Coord = tuple[float, float]  # (lng, lat)


def haversine_m(a: Coord, b: Coord) -> float:
    lng1, lat1 = map(math.radians, a)
    lng2, lat2 = map(math.radians, b)
    dlat, dlng = lat2 - lat1, lng2 - lng1
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlng / 2) ** 2
    return 2 * EARTH_R_M * math.asin(math.sqrt(h))


def initial_bearing(a: Coord, b: Coord) -> float:
    lng1, lat1 = map(math.radians, a)
    lng2, lat2 = map(math.radians, b)
    dlng = lng2 - lng1
    x = math.sin(dlng) * math.cos(lat2)
    y = math.cos(lat1) * math.sin(lat2) - math.sin(lat1) * math.cos(lat2) * math.cos(dlng)
    return (math.degrees(math.atan2(x, y)) + 360.0) % 360.0


def offset(p: Coord, bearing_deg: float, dist_m: float) -> Coord:
    """Move dist_m from p along bearing_deg (small-distance flat-earth approximation)."""
    lng, lat = p
    b = math.radians(bearing_deg)
    dlat = dist_m * math.cos(b) / EARTH_R_M
    dlng = dist_m * math.sin(b) / (EARTH_R_M * math.cos(math.radians(lat)))
    return (lng + math.degrees(dlng), lat + math.degrees(dlat))


class Road:
    def __init__(self, coords: list[Coord], offset_m: float = config.CARRIAGEWAY_OFFSET_M):
        if len(coords) < 2:
            raise ValueError("a road needs at least two points")
        self.coords = [(float(c[0]), float(c[1])) for c in coords]
        self.offset_m = offset_m
        self._cum_km = [0.0]
        for a, b in zip(self.coords, self.coords[1:]):
            self._cum_km.append(self._cum_km[-1] + haversine_m(a, b) / 1000.0)
        self.length_km = self._cum_km[-1]

    @classmethod
    def load(cls, path: str | None = None) -> "Road":
        data = json.loads(Path(path or DEFAULT_PATH).read_text())
        geom = data["features"][0]["geometry"] if data.get("type") == "FeatureCollection" else data.get("geometry", data)
        return cls([tuple(c) for c in geom["coordinates"]])

    def _clamp(self, km: float) -> float:
        return min(max(km, 0.0), self.length_km)

    def _locate(self, km: float) -> tuple[int, float]:
        """Segment index i (between coords[i] and coords[i+1]) and the fraction along it."""
        km = self._clamp(km)
        i = bisect.bisect_right(self._cum_km, km) - 1
        i = min(max(i, 0), len(self.coords) - 2)
        seg = self._cum_km[i + 1] - self._cum_km[i]
        t = 0.0 if seg == 0 else (km - self._cum_km[i]) / seg
        return i, t

    def centre_at(self, km: float) -> Coord:
        i, t = self._locate(km)
        (x1, y1), (x2, y2) = self.coords[i], self.coords[i + 1]
        return (x1 + (x2 - x1) * t, y1 + (y2 - y1) * t)

    def bearing_at(self, km: float, dir: str) -> float:
        """Direction of travel in degrees for carriageway dir at km."""
        i, _ = self._locate(km)
        b = initial_bearing(self.coords[i], self.coords[i + 1])  # towards higher km
        return b if dir == "S" else (b + 180.0) % 360.0

    def point_at(self, km: float, dir: str, extra_left_m: float = 0.0) -> Coord:
        """(lng, lat) on carriageway dir at km, offset to the driver's left of the centre line."""
        heading = self.bearing_at(km, dir)
        return offset(self.centre_at(km), (heading - 90.0) % 360.0, self.offset_m + extra_left_m)

    def km_near(self, p: Coord) -> float:
        """km of the centre-line point nearest p (projects onto each segment in a local flat frame)."""
        best_d2, best_km = math.inf, 0.0
        for i, (a, b) in enumerate(zip(self.coords, self.coords[1:])):
            k = math.cos(math.radians(a[1]))
            ax, ay, bx, by, px, py = a[0] * k, a[1], b[0] * k, b[1], p[0] * k, p[1]
            dx, dy = bx - ax, by - ay
            seg2 = dx * dx + dy * dy
            t = 0.0 if seg2 == 0 else min(1.0, max(0.0, ((px - ax) * dx + (py - ay) * dy) / seg2))
            d2 = (ax + dx * t - px) ** 2 + (ay + dy * t - py) ** 2
            if d2 < best_d2:
                best_d2 = d2
                best_km = self._cum_km[i] + (self._cum_km[i + 1] - self._cum_km[i]) * t
        return best_km

    def slice(self, km_from: float, km_to: float) -> list[Coord]:
        """Centre-line coordinates from km_from to km_to (in increasing km order)."""
        a, b = sorted((self._clamp(km_from), self._clamp(km_to)))
        pts = [self.centre_at(a)]
        for km, c in zip(self._cum_km, self.coords):
            if a < km < b:
                pts.append(c)
        pts.append(self.centre_at(b))
        return pts
