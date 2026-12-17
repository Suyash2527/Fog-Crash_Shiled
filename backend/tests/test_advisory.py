from fcs.advisory import (
    advisory_text,
    build_advisory,
    forecast_along_road,
    pick_forecast,
    should_speak,
)


def ev(zid, dir, dist, etype="ENTER", inside=False, vis="40"):
    return {"GeofenceId": zid, "EventType": etype, "IsDeviceInGeofence": inside, "NearestDistance": dist,
            "GeofenceProperties": {"dir": dir, "km": "127.2", "vis": vis}}


def test_forecast_filters_other_direction():
    got = pick_forecast([ev("N-254", "N", 0.4), ev("S-250", "S", 1.2)], "S")
    assert got["GeofenceId"] == "S-250"


def test_forecast_picks_nearest_and_keeps_inside_idle():
    events = [ev("a", "N", 2.0), ev("b", "N", 0.0, "IDLE", inside=True), ev("c", "N", 0.5, "EXIT")]
    assert pick_forecast(events, "N")["GeofenceId"] == "b"
    assert pick_forecast([ev("x", "N", 1, "IDLE", inside=False)], "N") is None
    assert pick_forecast([], "N") is None


def test_text_english():
    assert advisory_text(900, 40, "en") == "Fog crash ahead in 900 metres. Slow to 40."


def test_text_hindi():
    assert advisory_text(900, 40, "hi") == "आगे 900 मीटर पर कोहरे में हादसा। रफ़्तार 40 करें।"


def test_text_rounds_to_100_and_inside():
    assert advisory_text(1249, 20, "en") == "Fog crash ahead in 1200 metres. Slow to 20."
    assert advisory_text(0, 20, "en") == "You are in a fog crash zone. Slow to 20."


def test_repeat_only_if_still_fast():
    assert should_speak(100.0, "z", "z", 70, 40, 111.0) is True
    assert should_speak(100.0, "z", "z", 42, 40, 111.0) is False
    assert should_speak(100.0, "z", "z", 70, 40, 105.0) is False


def test_new_zone_always_speaks():
    assert should_speak(None, "z", None, 30, 40, 0) is True
    assert should_speak(100.0, "y", "z", 30, 40, 101.0) is True


def test_build_advisory_uses_visibility_and_zone_speed():
    a = build_advisory(ev("N-254", "N", 0.9), current_kmh=90, zone_speed_kmh=70, lang="en")
    assert (a.advised_kmh, a.distance_m, a.inside) == (45, 900, False)
    assert a.eta_s == 36
    assert a.text == "Fog crash ahead in 900 metres. Slow to 45."


def test_local_forecast_matches_api_shape_and_ignores_heading():
    zones = {
        "N-254": {"dir": "N", "km_lo": 126.8, "km_hi": 128.5, "km": 127.0, "vis": 40},
        "S-250": {"dir": "S", "km_lo": 125.0, "km_hi": 126.7, "km": 126.5, "vis": 40},
    }
    # Driver heading N (towards lower km) at km 131, 90 km/h: horizon 4.5 km.
    evs = forecast_along_road(zones, 131.0, 90)
    assert {e["GeofenceId"] for e in evs} == {"N-254", "S-250"}  # like the API, both carriageways
    picked = pick_forecast(evs, "N")
    assert picked["GeofenceId"] == "N-254" and abs(picked["NearestDistance"] - 2.5) < 1e-6
    inside = forecast_along_road(zones, 127.5, 20)
    assert pick_forecast(inside, "N")["IsDeviceInGeofence"] is True
    assert forecast_along_road(zones, 140.0, 90) == []


def test_pick_forecast_drops_zones_behind_the_driver():
    from fcs.advisory import is_behind
    # N traffic runs towards lower km: a zone stopped at km 127.5 is behind a driver at km 127.0.
    assert is_behind({"km": "127.5"}, "N", 127.0)
    assert not is_behind({"km": "127.5"}, "N", 128.5)
    assert is_behind({"km": "127.5"}, "S", 128.0)
    assert not is_behind({"km": "127.5"}, "S", 126.5)
    behind = {**ev("N-255", "N", 0.1), "GeofenceProperties": {"dir": "N", "km": "127.5", "vis": "40"}}
    assert pick_forecast([behind], "N", 127.0) is None
    assert pick_forecast([behind], "N", 128.0)["GeofenceId"] == "N-255"


def test_forecast_lookahead_does_not_shrink_when_slow():
    zones = {"N-253": {"dir": "N", "km_lo": 126.55, "km_hi": 128.25, "km": 126.75, "vis": 40}}
    # 2.4 km ahead at 20 km/h: still forecast, because the look-ahead uses at least 80 km/h.
    assert [e["GeofenceId"] for e in forecast_along_road(zones, 130.65, 20)] == ["N-253"]
