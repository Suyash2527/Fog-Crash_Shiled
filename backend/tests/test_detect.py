from fcs import config
from fcs.detect import Hazard, SegHistory, StreamDetector, aggregate, evaluate, segment_of, window_averages
from fcs.models import CarPosition
from fcs.sim.scenario import Scenario

K = "N#254"


def hist(avg, n=6, open_=False):
    return {K: SegHistory([avg] * n, open_)}


def test_segment_of():
    assert segment_of(127.0) == 254 and segment_of(127.49) == 254 and segment_of(127.5) == 255


def test_flags_sudden_drop():
    hz, h = evaluate({K: 20.0}, hist(85), now=100)
    assert [(x.kind, x.hazard_id, x.dir, x.seg) for x in hz] == [("open", "N-254", "N", 254)]
    assert h[K].hazard_open


def test_ignores_slow_but_steady():
    assert evaluate({K: 20.0}, hist(25), now=100)[0] == []


def test_ignores_moderate_drop():
    assert evaluate({K: 45.0}, hist(85), now=100)[0] == []


def test_no_duplicate_open():
    hz, _ = evaluate({K: 15.0}, hist(15, open_=True), now=100)
    assert hz == []


def test_detector_clears_after_recovery():
    h = hist(10, open_=True)
    kinds = []
    for i, t in enumerate((110, 120, 130, 140)):
        hz, h = evaluate({K: 60.0}, h, now=t)
        kinds.append([x.kind for x in hz])
    assert kinds == [[], [], ["clear"], []]
    assert not h[K].hazard_open


def test_slow_window_resets_recovery():
    h = hist(10, open_=True)
    _, h = evaluate({K: 60.0}, h, now=110)
    _, h = evaluate({K: 20.0}, h, now=120)
    hz, h = evaluate({K: 60.0}, h, now=130)
    assert hz == [] and h[K].hazard_open


def test_empty_segment_counts_as_recovered():
    h = hist(0, open_=True)
    out = [evaluate({}, h, now=t) for t in (110,)]
    hz, h = out[0]
    hz2, h = evaluate({}, h, now=120)
    hz3, h = evaluate({}, h, now=130)
    assert [x.kind for x in hz + hz2 + hz3] == ["clear"]


def test_driver_excluded():
    p = CarPosition("x", 0, 0, 0, 127.1, "N", 80.0, "car", 40)
    d = CarPosition("driver", 0, 0, 0, 127.1, "N", 0.0, "driver", 40)
    assert aggregate({}, [p, d]) == aggregate({}, [p])
    assert window_averages(aggregate({}, [p, d])) == {"N#254": 80.0}


def test_hazard_json_round_trip():
    h = Hazard("N-254", "open", "N", 254, 127.25, 12.0, 40, 1.0)
    assert Hazard.from_json(h.to_json()) == h


def test_end_to_end_with_simulator():
    s = Scenario.default()
    det = StreamDetector()
    opened = []
    for _ in range(300):
        pos = s.step()
        for hz in det.add(pos, s.elapsed_s):
            if hz.kind == "open":
                opened.append((s.elapsed_s, hz))
    north = [(t, h) for t, h in opened if h.dir == "N" and 126.5 <= h.km <= 129.5]
    assert north, f"no N hazard; opened={opened}"
    t, h = north[0]
    assert t <= config.TRIGGER_AT_S + 20
    assert h.visibility_m == 40
    assert not [h for _, h in opened if h.dir == "S"]  # the other carriageway stays clear


def test_hazard_clears_after_truck_moves_off():
    s = Scenario.default()
    det = StreamDetector()
    events = []
    for _ in range(600):
        pos = s.step()
        events += [(s.elapsed_s, h.kind, h.hazard_id) for h in det.add(pos, s.elapsed_s)]
    opened = {hid for _, k, hid in events if k == "open"}
    cleared = {hid for _, k, hid in events if k == "clear"}
    assert opened and opened == cleared, events


def test_empty_history_assumes_free_flow():
    hz, _ = evaluate({K: 5.0}, {}, now=100)
    assert [x.kind for x in hz] == ["open"]
    assert evaluate({K: 60.0}, {}, now=100)[0] == []
