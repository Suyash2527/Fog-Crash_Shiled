import json

from functions.simulator import app


class FakeKinesis:
    def __init__(self):
        self.calls = []

    def put_records(self, StreamName, Records):
        self.calls.append((StreamName, Records))
        return {"FailedRecordCount": 0}


class FakeTable:
    def __init__(self, statuses):
        self.statuses = list(statuses)

    def get_item(self, Key):
        if Key == {"pk": "DRIVER", "sk": "ADVISORY"}:
            return {}
        assert Key == {"pk": "SCENARIO", "sk": "STATE"}
        status = self.statuses.pop(0) if len(self.statuses) > 1 else self.statuses[0]
        return {"Item": {"pk": "SCENARIO", "sk": "STATE", "status": status}}


def test_one_put_records_per_tick_with_all_fifty_cars():
    k = FakeKinesis()
    out = app.run(5, kinesis=k, stream="fcs-cars", realtime=False)
    assert out["ticks"] == 5 and len(k.calls) == 5
    stream, records = k.calls[0]
    assert stream == "fcs-cars" and len(records) == 50
    assert all(r["PartitionKey"] == json.loads(r["Data"])["car_id"] for r in records)


def test_stops_when_state_says_stopped():
    k = FakeKinesis()
    out = app.run(60, kinesis=k, stream="s", table=FakeTable(["RUNNING", "RUNNING", "STOPPED"]), realtime=False)
    assert out["ticks"] == 2


def test_pause_holds_the_clock():
    k = FakeKinesis()
    table = FakeTable(["RUNNING", "PAUSED", "PAUSED", "RUNNING", "STOPPED"])
    out = app.run(60, kinesis=k, stream="s", table=table, realtime=False)
    assert out["ticks"] == 2 and out["elapsed_s"] == 2.0


class RecordingTable:
    def __init__(self):
        self.updates = []

    def update_item(self, **kw):
        self.updates.append(kw)


def test_mark_idle_only_flips_an_active_run():
    t = RecordingTable()
    app.mark_idle(t)
    (call,) = t.updates
    assert call["ExpressionAttributeValues"][":idle"] == "IDLE"
    assert "IN (:running, :paused)" in call["ConditionExpression"]


def test_driver_obeys_the_advisory_item():
    from decimal import Decimal

    class T(FakeTable):
        def get_item(self, Key):
            if Key == {"pk": "DRIVER", "sk": "ADVISORY"}:
                return {"Item": {"advised_kmh": Decimal(20), "distance_m": Decimal(0)}}
            return super().get_item(Key)

    assert app.read_state(T(["RUNNING"]))["driver_advisory_kmh"] == 20
