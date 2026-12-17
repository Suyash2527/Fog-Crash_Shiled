from fcs.road import Road, haversine_m
from fcs.zones import geofence_properties, signed_area, zone_polygon, zone_range

road = Road.load()


def centroid_km(ring):
    pts = ring[:-1]
    c = (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))
    return min((k / 20 for k in range(0, int(road.length_km * 20))), key=lambda k: haversine_m(road.centre_at(k), c))


def test_polygon_is_closed_ccw():
    ring = zone_polygon(road, 127.0, "N")
    assert ring[0] == ring[-1]
    assert signed_area(ring) > 0


def test_polygon_is_upstream_for_north():
    assert centroid_km(zone_polygon(road, 127.0, "N")) > 127.0
    assert centroid_km(zone_polygon(road, 127.0, "S")) < 127.0


def test_polygon_stays_on_own_carriageway():
    for d, other in (("N", "S"), ("S", "N")):
        ring = zone_polygon(road, 127.0, d)
        for p in ring:
            km = min((k / 100 for k in range(12500, 12900)), key=lambda k: haversine_m(road.centre_at(k), tuple(p)))
            assert haversine_m(tuple(p), road.point_at(km, d)) < haversine_m(tuple(p), road.point_at(km, other))


def test_zone_range():
    assert zone_range(127.0, "N") == (126.8, 128.5)
    assert zone_range(127.0, "S") == (125.5, 127.2)


def test_properties_fit_limits():
    props = geofence_properties("N", 127.25, 40)
    assert len(props) <= 3 and all(len(v) <= 40 for v in props.values())
    assert props == {"dir": "N", "km": "127.2", "vis": "40"} or props == {"dir": "N", "km": "127.3", "vis": "40"}
