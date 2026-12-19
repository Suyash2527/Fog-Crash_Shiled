import io

import pytest

from fcs.detect import Hazard
from fcs.models import CarPosition
from functions.detector import app as detector
from functions.driver import app as driver
from functions.hazard import app as hazard
from tests.fakes import FakeTable, Recorder, kinesis_records


@pytest.fixture
def published(monkeypatch):
    out = []
    monkeypatch.setattr("fcs.appsync.publish", lambda ch, ev: out.append((ch, ev)))
    monkeypatch.setenv("STATE_TABLE", "fcs-state")
    monkeypatch.setenv("HAZARD_STREAM", "fcs-hazards")
    monkeypatch.setenv("AUDIO_BUCKET", "fcs-audio-test")
    return out


def car(i, km, speed, dir="N", kind="car"):
    return CarPosition(i, 1000.0, 77.9, 27.3, km, dir, speed, kind, 40)


# ---- detector ----

def test_detector_accumulates_until_final_invoke(published, monkeypatch):
    out = detector.handler({"Records": kinesis_records([car("a", 127.1, 10)]), "state": {}})
    assert out["state"]["N#254"]["n"] == 1 and not published


def test_detector_final_invoke_puts_hazard(published, monkeypatch):
    table, kin = FakeTable(), Recorder(put_records={})
    monkeypatch.setattr(detector, "_clients", {"table": table, "kinesis": kin})
    recs = kinesis_records([car("a", 127.1, 5), car("b", 127.2, 0, kind="truck"), car("driver", 127.3, 90, kind="driver")])
    out = detector.handler({"Records": recs, "state": {}, "isFinalInvokeForWindow": True})
    assert out == {"state": {}}
    (name, kw), = kin.calls
    h = Hazard.from_json(kw["Records"][0]["Data"])
    assert (h.kind, h.hazard_id, h.speed_kmh) == ("open", "N-254", 2.5)
    assert table.items[("SEGS", "OPEN")]["keys"] == ["N#254"]
    # The next window with the same slow traffic emits nothing new.
    detector.handler({"Records": recs, "state": {}, "isFinalInvokeForWindow": True})
    assert len(kin.calls) == 1


# ---- hazard ----

def test_hazard_open_and_clear(published, monkeypatch):
    table, loc = FakeTable(), Recorder(batch_put_geofence={"Errors": []}, batch_delete_geofence={"Errors": []})
    monkeypatch.setattr(hazard, "_clients", {"table": table, "location": loc})
    h = Hazard("N-253", "open", "N", 253, 126.75, 0.0, 40, 1.0)
    hazard.handler({"Records": kinesis_records([h])})
    name, kw = loc.calls[0]
    entry = kw["Entries"][0]
    assert name == "batch_put_geofence" and entry["GeofenceId"] == "N-253"
    assert entry["GeofenceProperties"] == {"dir": "N", "km": "126.8", "vis": "40"}
    ring = entry["Geometry"]["Polygon"][0]
    assert ring[0] == ring[-1]
    assert ("ZONE", "N-253") in table.items
    zone_msgs = [ev[0] for ch, ev in published if ch == "/fcs/hazards"]
    assert zone_msgs[0]["type"] == "zone_open" and zone_msgs[0]["polygon"] == ring

    hazard.handler({"Records": kinesis_records([Hazard("N-253", "clear", "N", 253, 126.75, 60.0, 40, 2.0)])})
    assert loc.calls[1] == ("batch_delete_geofence", {"CollectionName": "fcs-zones", "GeofenceIds": ["N-253"]})
    assert ("ZONE", "N-253") not in table.items
    assert [ev[0]["type"] for ch, ev in published if ch == "/fcs/hazards"] == ["zone_open", "zone_clear"]


# ---- driver ----

def forecast(*events):
    return {"ForecastedEvents": list(events)}


def enter(zid, dir, dist):
    return {"GeofenceId": zid, "EventType": "ENTER", "IsDeviceInGeofence": False, "NearestDistance": dist,
            "GeofenceProperties": {"dir": dir, "km": "126.8", "vis": "40"}}


def driver_setup(monkeypatch, events, cached=False):
    table = FakeTable([{"pk": "ZONE", "sk": "N-253", "speed_kmh": 0}])
    s3 = Recorder(
        head_object=({} if cached else Exception("404")),
        put_object={},
        generate_presigned_url=lambda **kw: "https://signed/" + kw["Params"]["Key"],
    )
    polly = Recorder(synthesize_speech=lambda **kw: {"AudioStream": io.BytesIO(b"mp3" * 400)})
    loc = Recorder(forecast_geofence_events=forecast(*events))
    monkeypatch.setattr(driver, "_clients", {"table": table, "s3": s3, "polly": polly, "location": loc})
    return table, s3, polly, loc


def test_driver_warns_and_slows_the_car(published, monkeypatch):
    table, s3, polly, loc = driver_setup(monkeypatch, [enter("S-250", "S", 0.3), enter("N-253", "N", 0.9)])
    msg = driver.handler({"Records": kinesis_records([car("driver", 127.9, 90, kind="driver")])})
    assert msg["type"] == "advisory" and msg["zone_id"] == "N-253" and msg["speak"]
    assert msg["text"] == "Fog crash ahead in 900 metres. Slow to 20."
    assert msg["audio_url"].startswith("https://signed/audio/")
    assert polly.calls[0][1]["VoiceId"] == "Kajal" and polly.calls[0][1]["LanguageCode"] == "en-IN"
    assert table.items[("DRIVER", "ADVISORY")]["advised_kmh"] == 20
    assert ("/fcs/driver", [msg]) in published


def test_driver_reuses_cached_audio(published, monkeypatch):
    _, s3, polly, _ = driver_setup(monkeypatch, [enter("N-253", "N", 0.9)], cached=True)
    driver.handler({"Records": kinesis_records([car("driver", 127.9, 90, kind="driver")])})
    assert polly.calls == [] and not any(n == "put_object" for n, _ in s3.calls)


def test_driver_clear_when_no_forecast(published, monkeypatch):
    table, *_ = driver_setup(monkeypatch, [enter("S-250", "S", 0.3)])
    table.put_item({"pk": "DRIVER", "sk": "ADVISORY", "advised_kmh": 20})
    msg = driver.handler({"Records": kinesis_records([car("driver", 127.9, 90, kind="driver")])})
    assert msg["type"] == "clear" and ("DRIVER", "ADVISORY") not in table.items


def test_driver_throttles_to_every_two_seconds(published, monkeypatch):
    table, _, _, loc = driver_setup(monkeypatch, [])
    table.put_item({"pk": "DRIVER", "sk": "STATE", "last_run_ts": 999.5})
    out = driver.handler({"Records": kinesis_records([car("driver", 127.9, 90, kind="driver")])})
    assert out == {"skipped": "throttled"} and loc.calls == []


def test_driver_ignores_other_cars(published, monkeypatch):
    assert driver.handler({"Records": kinesis_records([car("n-01", 127.9, 90)])}) == {"skipped": "no driver record"}


def _zone(zid, dir_, km_lo, km_hi, km, speed=0):
    return {"pk": "ZONE", "sk": zid, "dir": dir_, "km": km, "km_lo": km_lo, "km_hi": km_hi, "speed_kmh": speed, "visibility_m": 40}


def test_driver_warned_inside_zone_when_location_forecast_is_empty(published, monkeypatch):
    # Location returns nothing for a zone it has not indexed yet, or for a car already inside it.
    table, *_ = driver_setup(monkeypatch, [])
    table.put_item(_zone("N-253", "N", 126.6, 128.3, 126.8))
    msg = driver.handler({"Records": kinesis_records([car("driver", 127.5, 90, kind="driver")])})
    assert msg["type"] == "advisory" and msg["zone_id"] == "N-253" and msg["speak"]
    assert msg["distance_m"] == 0 and msg["text"].startswith("You are in a fog crash zone")
    assert table.items[("DRIVER", "ADVISORY")]["advised_kmh"] == msg["advised_kmh"]


def test_driver_warned_ahead_of_zone_when_location_forecast_is_empty(published, monkeypatch):
    table, *_ = driver_setup(monkeypatch, [])
    table.put_item(_zone("N-253", "N", 126.6, 128.3, 126.8))
    msg = driver.handler({"Records": kinesis_records([car("driver", 129.5, 90, kind="driver")])})
    assert msg["type"] == "advisory" and msg["zone_id"] == "N-253" and msg["distance_m"] == 1200


def test_driver_ignores_zone_on_other_carriageway_or_behind(published, monkeypatch):
    table, *_ = driver_setup(monkeypatch, [])
    table.put_item(_zone("S-250", "S", 128.0, 129.7, 129.5))
    table.put_item(_zone("N-260", "N", 129.8, 131.5, 130.0))  # already passed: N traffic runs to lower km
    msg = driver.handler({"Records": kinesis_records([car("driver", 127.5, 90, kind="driver")])})
    assert msg["type"] == "clear"
