"""Control Lambda (Function URL): POST /start /pause /resume /reset /fog /lang, GET /state.
Every call needs the header x-demo-token. Scenario state lives at pk="SCENARIO", sk="STATE"."""
from __future__ import annotations

import base64
import hmac
import json
import logging
import os
import time

from fcs import appsync, config

log = logging.getLogger()
log.setLevel(logging.INFO)
COLLECTION = os.environ.get("GEOFENCE_COLLECTION", "fcs-zones")
KEY = {"pk": "SCENARIO", "sk": "STATE"}
_clients: dict = {}


def clients():
    if not _clients:
        import boto3

        _clients["ddb"] = boto3.client("dynamodb")
        _clients["lambda"] = boto3.client("lambda")
        _clients["location"] = boto3.client("location")
    return _clients


def resp(status: int, body: dict) -> dict:
    return {"statusCode": status, "headers": {"content-type": "application/json"}, "body": json.dumps(body)}


def _key():
    return {"pk": {"S": "SCENARIO"}, "sk": {"S": "STATE"}}


def set_status(ddb, status: str, condition: str | None = None) -> None:
    kw = dict(
        TableName=os.environ["STATE_TABLE"],
        Key=_key(),
        UpdateExpression="SET #s = :s, updated_at = :t",
        ExpressionAttributeNames={"#s": "status"},
        ExpressionAttributeValues={":s": {"S": status}, ":t": {"N": str(int(time.time()))}},
    )
    if condition:
        kw["ConditionExpression"] = condition
        # DynamoDB rejects ExpressionAttributeValues the expressions don't use, so add only these.
        for name, value in ((":running", "RUNNING"), (":paused", "PAUSED")):
            if name in condition:
                kw["ExpressionAttributeValues"][name] = {"S": value}
    ddb.update_item(**kw)


def start(c) -> dict:
    try:
        set_status(c["ddb"], "RUNNING", "attribute_not_exists(#s) OR (#s <> :running AND #s <> :paused)")
    except c["ddb"].exceptions.ConditionalCheckFailedException:
        return resp(409, {"error": "already running"})
    c["lambda"].invoke(FunctionName=os.environ["SIMULATOR_FUNCTION"], InvocationType="Event", Payload=b'{"seconds": 600}')
    return resp(200, {"status": "RUNNING"})


def pause(c) -> dict:
    try:
        set_status(c["ddb"], "PAUSED", "#s = :running")
    except c["ddb"].exceptions.ConditionalCheckFailedException:
        return resp(409, {"error": "not running"})
    return resp(200, {"status": "PAUSED"})


def resume(c) -> dict:
    try:
        set_status(c["ddb"], "RUNNING", "#s = :paused")
    except c["ddb"].exceptions.ConditionalCheckFailedException:
        return resp(409, {"error": "not paused"})
    return resp(200, {"status": "RUNNING"})


def reset(c, publish=None) -> dict:
    publish = publish or appsync.publish
    ddb, loc = c["ddb"], c["location"]
    set_status(ddb, "STOPPED")
    ids, token = [], None
    while True:
        page = loc.list_geofences(CollectionName=COLLECTION, **({"NextToken": token} if token else {}))
        ids += [e["GeofenceId"] for e in page.get("Entries", [])]
        token = page.get("NextToken")
        if not token:
            break
    for i in range(0, len(ids), 10):
        loc.batch_delete_geofence(CollectionName=COLLECTION, GeofenceIds=ids[i : i + 10])
    # Clear zones, segment history and driver state.
    scan = ddb.scan(
        TableName=os.environ["STATE_TABLE"],
        ProjectionExpression="pk, sk",
        FilterExpression="pk = :z OR begins_with(pk, :seg) OR pk = :segs OR pk = :drv",
        ExpressionAttributeValues={":z": {"S": "ZONE"}, ":seg": {"S": "SEG#"}, ":segs": {"S": "SEGS"}, ":drv": {"S": "DRIVER"}},
    )
    for item in scan.get("Items", []):
        ddb.delete_item(TableName=os.environ["STATE_TABLE"], Key={"pk": item["pk"], "sk": item["sk"]})
    publish(config.CH_HAZARDS, [{"type": "reset", "ts": time.time()}])
    return resp(200, {"status": "STOPPED", "geofences_deleted": len(ids)})


def fog(c, body: dict) -> dict:
    try:
        km_from, km_to, vis = float(body["km_from"]), float(body["km_to"]), int(body["visibility_m"])
    except (KeyError, TypeError, ValueError):
        return resp(400, {"error": "km_from, km_to and visibility_m are required numbers"})
    if km_from >= km_to or not 20 <= vis <= 1000:
        return resp(400, {"error": "need km_from < km_to and visibility_m between 20 and 1000"})
    c["ddb"].update_item(
        TableName=os.environ["STATE_TABLE"],
        Key=_key(),
        UpdateExpression="SET fog_from = :a, fog_to = :b, fog_vis = :v",
        ExpressionAttributeValues={":a": {"N": str(km_from)}, ":b": {"N": str(km_to)}, ":v": {"N": str(vis)}},
    )
    return resp(200, {"fog": {"km_from": km_from, "km_to": km_to, "visibility_m": vis}})


def lang(c, body: dict) -> dict:
    value = body.get("lang")
    if value not in ("en", "hi"):
        return resp(400, {"error": "lang must be en or hi"})
    c["ddb"].update_item(
        TableName=os.environ["STATE_TABLE"],
        Key={"pk": {"S": "DRIVER"}, "sk": {"S": "STATE"}},
        UpdateExpression="SET lang = :l",
        ExpressionAttributeValues={":l": {"S": value}},
    )
    return resp(200, {"lang": value})


def state(c) -> dict:
    item = c["ddb"].get_item(TableName=os.environ["STATE_TABLE"], Key=_key()).get("Item") or {}
    flat = {k: (v.get("S") or v.get("N")) for k, v in item.items() if k not in ("pk", "sk")}
    return resp(200, {"status": flat.get("status", "IDLE"), **flat})


def clean_token(value: str | None) -> str:
    """A pasted token often brings spaces, quotes or Markdown backticks with it; drop them."""
    return (value or "").strip().strip("`'\"").strip()


def handler(event, context=None):
    method = (event.get("requestContext", {}).get("http", {}).get("method") or "GET").upper()
    path = (event.get("rawPath") or "/").strip("/")
    if method == "OPTIONS":
        return resp(204, {})
    headers = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
    expected = clean_token(os.environ.get("DEMO_TOKEN"))
    if not expected or not hmac.compare_digest(clean_token(headers.get("x-demo-token")), expected):
        return resp(401, {"error": "missing or wrong x-demo-token"})
    raw = event.get("body") or ""
    if event.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode()
    try:
        body = json.loads(raw) if raw else {}
    except ValueError:
        return resp(400, {"error": "body must be JSON"})
    c = clients()
    routes = {
        ("POST", "start"): lambda: start(c),
        ("POST", "pause"): lambda: pause(c),
        ("POST", "resume"): lambda: resume(c),
        ("POST", "reset"): lambda: reset(c),
        ("POST", "fog"): lambda: fog(c, body),
        ("POST", "lang"): lambda: lang(c, body),
        ("GET", "state"): lambda: state(c),
    }
    fn = routes.get((method, path))
    return fn() if fn else resp(404, {"error": f"no route {method} /{path}"})
