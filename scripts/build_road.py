#!/usr/bin/env python3
"""Build backend/data/yamuna_expressway.geojson.

Default: ask Amazon Location Routes v2 (boto3 client "geo-routes") for the car route from the
expressway's Greater Noida end (Zero Point) to its Agra end, join the legs, simplify to about one
point per 100 m and write a GeoJSON LineString with properties.length_km.

--offline: no AWS call; densify a hand-traced list of waypoints along the expressway instead.
That line is approximate (good enough for local development) and should be replaced by the
Routes line before the demo.

Usage (from the repo root):
    python scripts/build_road.py --out backend/data/yamuna_expressway.geojson
    python scripts/build_road.py --offline --out backend/data/yamuna_expressway.geojson
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))
from fcs.road import haversine_m  # noqa: E402

REGION = "ap-south-1"
ZERO_POINT = [77.5263, 28.4573]  # Greater Noida end (lng, lat)
AGRA_END = [78.1030, 27.2230]  # Agra end near Etmadpur (lng, lat)
# Optional waypoint on the expressway near Mathura, used if Routes picks another road.
MATHURA_WAYPOINT = [77.7350, 27.5850]

# Approximate trace of the expressway, Greater Noida -> Agra (lng, lat). Used by --offline only.
OFFLINE_WAYPOINTS = [
    [77.5263, 28.4573], [77.5420, 28.4210], [77.5520, 28.3790], [77.5560, 28.3330],
    [77.5640, 28.2850], [77.5760, 28.2380], [77.5850, 28.1900], [77.5900, 28.1420],
    [77.6000, 28.0950], [77.6150, 28.0500], [77.6290, 28.0040], [77.6400, 27.9560],
    [77.6550, 27.9100], [77.6740, 27.8660], [77.6950, 27.8230], [77.7150, 27.7790],
    [77.7330, 27.7340], [77.7500, 27.6890], [77.7660, 27.6430], [77.7800, 27.5960],
    [77.7930, 27.5490], [77.8130, 27.5060], [77.8380, 27.4660], [77.8650, 27.4290],
    [77.8970, 27.3960], [77.9310, 27.3650], [77.9660, 27.3330], [78.0010, 27.3010],
    [78.0340, 27.2680], [78.0680, 27.2400], [78.1030, 27.2230],
]


def densify(coords: list[list[float]], step_m: float = 100.0) -> list[list[float]]:
    out = [coords[0]]
    for a, b in zip(coords, coords[1:]):
        d = haversine_m(tuple(a), tuple(b))
        n = max(1, int(d // step_m))
        for k in range(1, n + 1):
            t = k / n
            out.append([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
    return out


def simplify(coords: list[list[float]], step_m: float = 100.0) -> list[list[float]]:
    """Keep roughly one point per step_m, always keeping the first and last point."""
    out = [coords[0]]
    acc = 0.0
    for prev, cur in zip(coords, coords[1:]):
        acc += haversine_m(tuple(prev), tuple(cur))
        if acc >= step_m:
            out.append(cur)
            acc = 0.0
    if out[-1] != coords[-1]:
        out.append(coords[-1])
    return out


def length_km(coords: list[list[float]]) -> float:
    return sum(haversine_m(tuple(a), tuple(b)) for a, b in zip(coords, coords[1:])) / 1000.0


def from_routes(use_waypoint: bool) -> list[list[float]]:
    import boto3

    client = boto3.client("geo-routes", region_name=REGION)
    kwargs = dict(Origin=ZERO_POINT, Destination=AGRA_END, TravelMode="Car", LegGeometryFormat="Simple")
    if use_waypoint:
        kwargs["Waypoints"] = [{"Position": MATHURA_WAYPOINT}]
    resp = client.calculate_routes(**kwargs)
    coords: list[list[float]] = []
    for leg in resp["Routes"][0]["Legs"]:
        line = leg["Geometry"]["LineString"]
        coords.extend(line if not coords else line[1:])
    return coords


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="backend/data/yamuna_expressway.geojson")
    ap.add_argument("--offline", action="store_true", help="no AWS call; use the hand-traced waypoints")
    ap.add_argument("--via-mathura", action="store_true", help="add a waypoint on the expressway near Mathura")
    args = ap.parse_args()

    if args.offline:
        coords, source = densify(OFFLINE_WAYPOINTS), "offline-approximate-trace"
    else:
        coords, source = simplify(from_routes(args.via_mathura)), "amazon-location-routes-v2"
    coords = [[round(x, 6), round(y, 6)] for x, y in coords]
    km = round(length_km(coords), 3)
    feature = {
        "type": "Feature",
        "properties": {"name": "Yamuna Expressway", "length_km": km, "source": source},
        "geometry": {"type": "LineString", "coordinates": coords},
    }
    Path(args.out).write_text(json.dumps({"type": "FeatureCollection", "features": [feature]}, separators=(",", ":")))
    print(f"{source}: {len(coords)} points, {km:.1f} km -> {args.out}")
    if not 160 <= km <= 170:
        print("WARNING: expected 160 to 170 km; check the line follows the expressway", file=sys.stderr)


if __name__ == "__main__":
    main()
