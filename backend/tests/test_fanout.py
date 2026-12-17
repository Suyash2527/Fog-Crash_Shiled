import base64

from fcs.models import CarPosition
from functions.fanout import app


def rec(car_id, ts, km=127.0):
    p = CarPosition(car_id, ts, 77.9, 27.3, km, "N", 80.0, "car", 40)
    return {"kinesis": {"data": base64.b64encode(p.to_json().encode()).decode()}}


def test_keeps_latest_per_car_and_publishes_one_cars_event(monkeypatch):
    published = []
    monkeypatch.setattr(app.appsync, "publish", lambda ch, ev: published.append((ch, ev)))
    out = app.handler({"Records": [rec("a", 1, 128), rec("a", 2, 127.5), rec("b", 1), rec("a", 1.5)]})
    assert out == {"published": 2}
    (ch, events), (ch2, ping) = published
    assert ch == "/fcs/cars" and len(events) == 1
    cars = {c["car_id"]: c for c in events[0]["cars"]}
    assert cars["a"]["km"] == 127.5 and set(cars) == {"a", "b"}
    assert ch2 == "/fcs/pipeline" and ping[0]["stage"] == "kinesis" and ping[0]["n"] == 4


def test_bad_records_are_skipped(monkeypatch):
    monkeypatch.setattr(app.appsync, "publish", lambda ch, ev: None)
    assert app.handler({"Records": [{"kinesis": {"data": "bm90IGpzb24="}}]}) == {"published": 0}
