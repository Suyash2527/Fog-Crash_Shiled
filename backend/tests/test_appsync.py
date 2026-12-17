import json

import pytest
from botocore.credentials import Credentials

from fcs import appsync


class FakeResponse:
    def __init__(self, status=200, body=b'{"successful":[],"failed":[]}'):
        self.status = status
        self._body = body

    def read(self):
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


@pytest.fixture
def sent(monkeypatch):
    calls = []

    def fake_urlopen(request, timeout=None):
        calls.append(request)
        return FakeResponse()

    monkeypatch.setattr(appsync.urllib.request, "urlopen", fake_urlopen)
    monkeypatch.setattr(appsync, "_credentials", lambda: Credentials("AKIDEXAMPLE", "secret"))
    monkeypatch.setenv("EVENTS_HTTP_DOMAIN", "example.appsync-api.ap-south-1.amazonaws.com")
    return calls


def body(req):
    return json.loads(req.data)


def test_batches_of_five(sent):
    appsync.publish("/fcs/cars", [{"i": i} for i in range(12)])
    assert [len(body(r)["events"]) for r in sent] == [5, 5, 2]
    assert all(body(r)["channel"] == "/fcs/cars" for r in sent)


def test_events_are_json_strings(sent):
    events = [{"type": "cars", "n": i, "cars": [{"car_id": "a"}]} for i in range(3)]
    appsync.publish("/fcs/cars", events)
    posted = body(sent[0])["events"]
    assert all(isinstance(e, str) for e in posted)
    assert [json.loads(e) for e in posted] == events


def test_request_is_signed(sent):
    appsync.publish("/fcs/pipeline", [{"stage": "kinesis"}])
    req = sent[0]
    assert req.full_url == "https://example.appsync-api.ap-south-1.amazonaws.com/event"
    assert req.get_header("Authorization").startswith("AWS4-HMAC-SHA256")


def test_non_2xx_raises(monkeypatch, sent):
    import urllib.error

    def boom(request, timeout=None):
        raise urllib.error.HTTPError(request.full_url, 403, "Forbidden", {}, None)

    monkeypatch.setattr(appsync.urllib.request, "urlopen", boom)
    with pytest.raises(appsync.PublishError):
        appsync.publish("/fcs/cars", [{"a": 1}])


def test_failed_events_raise(monkeypatch, sent):
    monkeypatch.setattr(
        appsync.urllib.request,
        "urlopen",
        lambda request, timeout=None: FakeResponse(body=b'{"successful":[],"failed":[{"index":0}]}'),
    )
    with pytest.raises(appsync.PublishError):
        appsync.publish("/fcs/cars", [{"a": 1}])
