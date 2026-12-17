import json

import pytest

from fcs.road import DEFAULT_PATH, Road, haversine_m


@pytest.fixture(scope="module")
def road():
    return Road.load()


@pytest.fixture(scope="module")
def geo():
    data = json.loads(DEFAULT_PATH.read_text())
    return data["features"][0]


def test_length_matches_geojson(road, geo):
    assert abs(road.length_km - geo["properties"]["length_km"]) < 0.5


def test_point_at_ends(road, geo):
    coords = geo["geometry"]["coordinates"]
    assert haversine_m(road.point_at(0, "S"), tuple(coords[0])) < 30
    assert haversine_m(road.point_at(road.length_km, "S"), tuple(coords[-1])) < 30


def test_carriageways_are_apart(road):
    d = haversine_m(road.point_at(127, "N"), road.point_at(127, "S"))
    assert 10 < d < 25


def test_bearing_flips_with_direction(road):
    diff = (road.bearing_at(127, "N") - road.bearing_at(127, "S")) % 360
    assert abs(diff - 180) < 5


def test_km_is_clamped(road):
    assert road.point_at(-5, "S") == road.point_at(0, "S")


def test_slice_spans_requested_range(road):
    pts = road.slice(120, 135)
    assert haversine_m(pts[0], road.centre_at(120)) < 1
    assert haversine_m(pts[-1], road.centre_at(135)) < 1
    length = sum(haversine_m(a, b) for a, b in zip(pts, pts[1:])) / 1000
    assert abs(length - 15) < 0.1


def test_carriageway_is_on_drivers_left(road):
    # Driving S (towards Agra, roughly south-east), the left is to the north-east of the centre.
    c = road.centre_at(127)
    s = road.point_at(127, "S")
    n = road.point_at(127, "N")
    assert s[0] > c[0] and s[1] > c[1]
    assert n[0] < c[0] and n[1] < c[1]
