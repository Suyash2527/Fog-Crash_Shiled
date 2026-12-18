"""The local AWS emulator stack: geofence stand-in, road projection, Kinesis event plumbing,
and the EVENTS_HTTP_URL override in fcs.appsync."""
import base64
import json

import pytest

from fcs import appsync
from fcs.local_location import LocalGeofences
from fcs.road import Road
from fcs.zones import geofence_properties, zone_polygon


@pytest.fixture(scope="module")
def road():
    return Road.load()


def test_km_near_inverts_point_at(road):
    for km in (5.0, 60.0, 127.0, 150.0):
        for d in ("N", "S"):
            assert road.km_near(road.point_at(km, d)) == pytest.approx(km, abs=0.02)


def test_geofences_put_list_delete(road):
    g = LocalGeofences(road)
    poly = zone_polygon(road, 127.0, "N")
    g.batch_put_geofence(CollectionName="c", Entries=[{"GeofenceId": "z1", "Geometry": {"Polygon": [poly]},
                                                        "GeofenceProperties": geofence_properties("N", 127.0, 40)}])
    assert [e["GeofenceId"] for e in g.list_geofences(CollectionName="c")["Entries"]] == ["z1"]
    g.batch_delete_geofence(CollectionName="c", GeofenceIds=["z1"])
    assert g.list_geofences(CollectionName="c")["Entries"] == []


def test_forecast_enter_ahead_and_inside(road):
    g = LocalGeofences(road)
    g.batch_put_geofence(CollectionName="c", Entries=[{"GeofenceId": "z1", "Geometry": {"Polygon": [zone_polygon(road, 127.0, "N")]},
                                                        "GeofenceProperties": geofence_properties("N", 127.0, 40)}])
    # N drives towards lower km; the zone spans km 126.8..128.5, so km 130 is 1.5 km upstream.
    ahead = g.forecast_geofence_events(CollectionName="c", DeviceState={"Position": list(road.point_at(130.0, "N")), "Speed": 90})
    (e,) = ahead["ForecastedEvents"]
    assert e["EventType"] == "ENTER" and e["NearestDistance"] == pytest.approx(1.5, abs=0.05)
    inside = g.forecast_geofence_events(CollectionName="c", DeviceState={"Position": list(road.point_at(127.5, "N")), "Speed": 30})
    assert inside["ForecastedEvents"][0]["IsDeviceInGeofence"] is True
    far = g.forecast_geofence_events(CollectionName="c", DeviceState={"Position": list(road.point_at(150.0, "N")), "Speed": 90})
    assert far["ForecastedEvents"] == []


def test_kinesis_event_shape_and_driver_filter():
    from localaws.stack import is_driver, kinesis_event

    recs = kinesis_event([
        {"Data": json.dumps({"car_id": "driver"}).encode(), "PartitionKey": "driver", "SequenceNumber": "1"},
        {"Data": json.dumps({"car_id": "c01"}).encode(), "PartitionKey": "c01", "SequenceNumber": "2"},
    ])
    assert json.loads(base64.b64decode(recs[0]["kinesis"]["data"]))["car_id"] == "driver"
    assert [is_driver(r) for r in recs] == [True, False]


def test_tumbling_window_flags_the_last_invoke():
    from localaws.stack import TumblingWindow

    calls = []

    def handler(ev):
        calls.append(ev)
        return {"state": {"n": ev["state"].get("n", 0) + len(ev["Records"])}}

    w = TumblingWindow(handler, 10)
    start = w.window_end - 10
    w.feed([{"a": 1}, {"a": 2}], now=start + 1)
    w.feed([{"a": 3}], now=start + 5)
    w.feed([], now=start + 10)
    assert [c["isFinalInvokeForWindow"] for c in calls] == [False, False, True]
    assert calls[-1]["state"] == {"n": 3} and w.state == {}


def test_publish_uses_events_http_url(monkeypatch):
    seen = []

    class Resp:
        status = 200

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            return b'{"successful": [], "failed": []}'

    monkeypatch.setenv("EVENTS_HTTP_URL", "http://127.0.0.1:8787/event")
    monkeypatch.setattr(appsync, "_sign", lambda url, body, region: {"content-type": "application/json"})
    monkeypatch.setattr(appsync.urllib.request, "urlopen", lambda req, timeout: seen.append(req.full_url) or Resp())
    appsync.publish("/fcs/cars", [{"type": "cars"}])
    assert seen == ["http://127.0.0.1:8787/event"]
