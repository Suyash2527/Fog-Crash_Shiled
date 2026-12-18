import json

import boto3
import pytest
from botocore.stub import ANY, Stubber

from functions.control import app


@pytest.fixture
def env(monkeypatch):
    monkeypatch.setenv("STATE_TABLE", "fcs-state")
    monkeypatch.setenv("DEMO_TOKEN", "t0k")
    monkeypatch.setenv("SIMULATOR_FUNCTION", "fcs-simulator")
    monkeypatch.setenv("AWS_DEFAULT_REGION", "ap-south-1")
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    c = {
        "ddb": boto3.client("dynamodb", region_name="ap-south-1"),
        "lambda": boto3.client("lambda", region_name="ap-south-1"),
        "location": boto3.client("location", region_name="ap-south-1"),
    }
    monkeypatch.setattr(app, "_clients", c)
    published = []
    monkeypatch.setattr(app.appsync, "publish", lambda ch, ev: published.append((ch, ev)))
    stubs = {k: Stubber(v) for k, v in c.items()}
    for s in stubs.values():
        s.activate()
    yield stubs, published
    for s in stubs.values():
        s.deactivate()


def call(path, body=None, token="t0k", method="POST"):
    ev = {"rawPath": f"/{path}", "requestContext": {"http": {"method": method}}, "headers": {}}
    if token:
        ev["headers"]["X-Demo-Token"] = token
    if body is not None:
        ev["body"] = json.dumps(body)
    r = app.handler(ev)
    return r["statusCode"], json.loads(r["body"])


def test_start_invokes_simulator(env):
    stubs, _ = env
    stubs["ddb"].add_response("update_item", {}, {"TableName": "fcs-state", "Key": ANY, "UpdateExpression": ANY,
                              "ConditionExpression": ANY, "ExpressionAttributeNames": ANY, "ExpressionAttributeValues": ANY})
    stubs["lambda"].add_response("invoke", {"StatusCode": 202}, {"FunctionName": "fcs-simulator", "InvocationType": "Event", "Payload": ANY})
    assert call("start")[0] == 200
    stubs["lambda"].assert_no_pending_responses()


def test_start_is_idempotent(env):
    stubs, _ = env
    stubs["ddb"].add_client_error("update_item", "ConditionalCheckFailedException")
    status, body = call("start")
    assert status == 409
    stubs["lambda"].assert_no_pending_responses()  # no invoke queued or made


def test_rejects_missing_token(env):
    assert call("start", token=None)[0] == 401
    assert call("start", token="wrong")[0] == 401


def test_reset_clears_zones(env):
    stubs, published = env
    stubs["ddb"].add_response("update_item", {})
    stubs["location"].add_response("list_geofences", {"Entries": [_gf("N-253"), _gf("N-254")], "NextToken": "p2"}, {"CollectionName": "fcs-zones"})
    stubs["location"].add_response("list_geofences", {"Entries": [_gf("S-250")]}, {"CollectionName": "fcs-zones", "NextToken": "p2"})
    stubs["location"].add_response("batch_delete_geofence", {"Errors": []},
                                   {"CollectionName": "fcs-zones", "GeofenceIds": ["N-253", "N-254", "S-250"]})
    stubs["ddb"].add_response("scan", {"Items": [{"pk": {"S": "ZONE"}, "sk": {"S": "N-253"}}]})
    stubs["ddb"].add_response("delete_item", {}, {"TableName": "fcs-state", "Key": {"pk": {"S": "ZONE"}, "sk": {"S": "N-253"}}})
    status, body = call("reset")
    assert status == 200 and body["geofences_deleted"] == 3
    stubs["location"].assert_no_pending_responses()
    assert published == [("/fcs/hazards", [{"type": "reset", "ts": published[0][1][0]["ts"]}])]


@pytest.mark.parametrize("body", [
    {"km_from": 130, "km_to": 120, "visibility_m": 40},
    {"km_from": 120, "km_to": 130, "visibility_m": 10},
    {"km_from": 120, "km_to": 130, "visibility_m": 1001},
    {"km_from": 120},
])
def test_fog_validates_range(env, body):
    assert call("fog", body)[0] == 400


def test_fog_writes_state(env):
    stubs, _ = env
    stubs["ddb"].add_response("update_item", {})
    status, body = call("fog", {"km_from": 118, "km_to": 132, "visibility_m": 60})
    assert status == 200 and body["fog"]["visibility_m"] == 60


def test_lang_and_unknown_route(env):
    stubs, _ = env
    stubs["ddb"].add_response("update_item", {})
    assert call("lang", {"lang": "hi"})[0] == 200
    assert call("lang", {"lang": "fr"})[0] == 400
    assert call("nope")[0] == 404


def _gf(i):
    import datetime as dt

    now = dt.datetime(2026, 12, 17)
    return {"GeofenceId": i, "Geometry": {"Circle": {"Center": [77.9, 27.3], "Radius": 10}}, "Status": "ACTIVE", "CreateTime": now, "UpdateTime": now}


@pytest.mark.parametrize("condition", [
    "#s = :running",
    "#s = :paused",
    "attribute_not_exists(#s) OR (#s <> :running AND #s <> :paused)",
    None,
])
def test_set_status_sends_only_used_values(monkeypatch, condition):
    # DynamoDB rejects ExpressionAttributeValues that no expression uses (found running on Moto).
    monkeypatch.setenv("STATE_TABLE", "fcs-state")
    seen = {}

    class DDB:
        def update_item(self, **kw):
            seen.update(kw)

    app.set_status(DDB(), "PAUSED", condition)
    used = seen["UpdateExpression"] + " " + seen.get("ConditionExpression", "")
    assert all(k in used for k in seen["ExpressionAttributeValues"])
