"""Build backend/data/yamuna_expressway.geojson from raw OpenStreetMap ways.

Input: backend/data/osm_yamuna_raw.json, an Overpass reply (`out geom tags`) for ways named
"Yamuna Expressway". The expressway is mapped as two one-way carriageways, so we follow the
Noida -> Agra carriageway: start at the way nearest Greater Noida that heads south, then keep
taking the way that starts where the last one ended and turns least. Slip roads are skipped.

Map data (c) OpenStreetMap contributors, ODbL. Usage: python scripts/build_road_osm.py
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "backend" / "data" / "osm_yamuna_raw.json"
OUT = ROOT / "backend" / "data" / "yamuna_expressway.geojson"
NOIDA = (77.52, 28.46)  # lon, lat near the Greater Noida (Pari Chowk) end
AGRA = (78.10, 27.22)  # Kuberpur, where the expressway meets the Agra Inner Ring Road


def hav_km(a, b):
    lon1, lat1, lon2, lat2 = map(math.radians, (*a, *b))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * 6371.0088 * math.asin(math.sqrt(h))


def heading(a, b):
    k = math.cos(math.radians((a[1] + b[1]) / 2))
    return math.atan2(b[1] - a[1], (b[0] - a[0]) * k)


def key(p):
    return (round(p[0], 7), round(p[1], 7))


def simplify(pts, tol_km):
    """Douglas-Peucker on a local flat projection."""
    if len(pts) < 3:
        return pts
    k = math.cos(math.radians(pts[0][1])) * 111.32
    xy = [(p[0] * k, p[1] * 110.57) for p in pts]
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        (x1, y1), (x2, y2) = xy[i], xy[j]
        dx, dy = x2 - x1, y2 - y1
        L = math.hypot(dx, dy) or 1e-12
        best, idx = 0.0, -1
        for m in range(i + 1, j):
            d = abs(dy * xy[m][0] - dx * xy[m][1] + x2 * y1 - y2 * x1) / L
            if d > best:
                best, idx = d, m
        if best > tol_km:
            keep[idx] = True
            stack += [(i, idx), (idx, j)]
    return [p for p, f in zip(pts, keep) if f]


def main() -> int:
    raw = json.loads(RAW.read_text(encoding="utf-8"))
    ways = []
    for e in raw["elements"]:
        if e.get("type") != "way" or e.get("tags", {}).get("highway") != "motorway":
            continue
        g = [(p["lon"], p["lat"]) for p in e["geometry"]]
        if e["tags"].get("oneway") == "-1":
            g = g[::-1]
        # Ways share their end node, so an end's rounded coordinates identify it.
        nodes = [key(g[0]), key(g[-1])]
        ways.append({"id": e["id"], "nodes": nodes, "g": g})
    starts: dict[tuple, list[dict]] = {}
    for w in ways:
        starts.setdefault(w["nodes"][0], []).append(w)

    def south(w):
        return w["g"][-1][1] < w["g"][0][1]

    first = min((w for w in ways if south(w)), key=lambda w: hav_km(w["g"][0], NOIDA))
    line, used, cur = list(first["g"]), {first["id"]}, first
    while True:
        nxt = [w for w in starts.get(cur["nodes"][-1], []) if w["id"] not in used]
        if not nxt:
            break
        h0 = heading(line[-2], line[-1])
        cur = min(nxt, key=lambda w: abs((heading(w["g"][0], w["g"][1]) - h0 + math.pi) % (2 * math.pi) - math.pi))
        used.add(cur["id"])
        line += cur["g"][1:]

    km = sum(hav_km(a, b) for a, b in zip(line, line[1:]))
    print(f"chained {len(used)} of {len(ways)} motorway ways, {len(line)} points, {km:.1f} km")
    print(f"start {line[0]} ({hav_km(line[0], NOIDA):.1f} km from Noida), end {line[-1]} ({hav_km(line[-1], AGRA):.1f} km from Agra)")
    if hav_km(line[-1], AGRA) > 8 or hav_km(line[0], NOIDA) > 8:
        print("chain did not reach both ends; not writing", file=sys.stderr)
        return 1
    pts = simplify(line, 0.0015)  # 1.5 m tolerance keeps every curve
    pts = [[round(x, 6), round(y, 6)] for x, y in pts]
    km = sum(hav_km(a, b) for a, b in zip(pts, pts[1:]))
    OUT.write_text(json.dumps({"type": "FeatureCollection", "features": [{
        "type": "Feature",
        "properties": {"name": "Yamuna Expressway", "length_km": round(km, 3),
                       "source": "OpenStreetMap (c) OpenStreetMap contributors, ODbL"},
        "geometry": {"type": "LineString", "coordinates": pts},
    }]}, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)}: {len(pts)} points, {km:.3f} km")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
