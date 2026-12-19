"""Driver Lambda: the driver car's positions (Kinesis filter car_id = "driver") ->
Location ForecastGeofenceEvents -> advisory -> Polly (cached in S3) -> /fcs/driver.
It also writes the advised speed to pk="DRIVER", sk="ADVISORY" so the simulated driver car slows."""
from __future__ import annotations

import base64
import hashlib
import json
import logging
import os
import time
from decimal import Decimal

from fcs import appsync, config
from fcs.advisory import forecast_along_road
from fcs.driver_logic import DriverState, decide
from fcs.models import CarPosition

log = logging.getLogger()
log.setLevel(logging.INFO)
COLLECTION = os.environ.get("GEOFENCE_COLLECTION", "fcs-zones")
EVERY_S = 2.0
VOICES = {"en": ("Kajal", "en-IN"), "hi": ("Kajal", "hi-IN")}
_clients: dict = {}


def clients():
    if not _clients:
        import boto3

        _clients["location"] = boto3.client("location")
        _clients["polly"] = boto3.client("polly")
        _clients["s3"] = boto3.client("s3")
        _clients["table"] = boto3.resource("dynamodb").Table(os.environ["STATE_TABLE"])
    return _clients


def latest_driver(records: list[dict]) -> CarPosition | None:
    best = None
    for rec in records:
        try:
            p = CarPosition.from_json(base64.b64decode(rec["kinesis"]["data"]))
        except (KeyError, ValueError, TypeError):
            continue
        if p.car_id == "driver" and (best is None or p.ts >= best.ts):
            best = p
    return best


def audio_url(text: str, lang: str, polly, s3, bucket: str) -> str:
    key = f"audio/{hashlib.sha1((lang + text).encode()).hexdigest()}.mp3"
    try:
        s3.head_object(Bucket=bucket, Key=key)
        log.info("audio cache hit %s", key)
    except Exception:  # noqa: BLE001 - a 404 means not cached yet
        voice, code = VOICES.get(lang, VOICES["en"])
        audio = polly.synthesize_speech(Engine="neural", VoiceId=voice, LanguageCode=code, OutputFormat="mp3", Text=text)
        s3.put_object(Bucket=bucket, Key=key, Body=audio["AudioStream"].read(), ContentType="audio/mpeg")
        log.info("audio synthesised %s", key)
    return s3.generate_presigned_url("get_object", Params={"Bucket": bucket, "Key": key}, ExpiresIn=600)


def open_zones(table) -> dict[str, dict]:
    """Open danger zones from fcs-state (pk="ZONE"), keyed by zone id, with dir, km, km_lo, km_hi, vis."""
    from boto3.dynamodb.conditions import Key

    out = {}
    for item in table.query(KeyConditionExpression=Key("pk").eq("ZONE")).get("Items", []):
        try:
            out[str(item["sk"])] = {"dir": item["dir"], "km": float(item["km"]), "km_lo": float(item["km_lo"]),
                                    "km_hi": float(item["km_hi"]), "vis": float(item.get("visibility_m", config.CLEAR_VISIBILITY_M)),
                                    "speed_kmh": float(item.get("speed_kmh", 0))}
        except (KeyError, TypeError, ValueError):
            continue
    return out


def merge_events(location_events: list[dict], road_events: list[dict]) -> list[dict]:
    """Location ForecastGeofenceEvents often returns nothing for a zone that opened seconds ago, or for
    a car already inside it, so the along-road forecast from our own zone records backs it up.
    Location's event wins when both know a zone."""
    seen = {e.get("GeofenceId") for e in location_events}
    return list(location_events) + [e for e in road_events if e.get("GeofenceId") not in seen]


def handler(event, context=None):
    d = latest_driver(event.get("Records", []))
    if d is None:
        return {"skipped": "no driver record"}
    c = clients()
    table = c["table"]
    raw = table.get_item(Key={"pk": "DRIVER", "sk": "STATE"}).get("Item") or {}
    if float(raw.get("last_run_ts", 0)) > d.ts - EVERY_S:
        return {"skipped": "throttled"}
    state = DriverState.from_item(json.loads(json.dumps(raw, default=float)))

    resp = c["location"].forecast_geofence_events(
        CollectionName=COLLECTION,
        DeviceState={"Position": [d.lng, d.lat], "Speed": max(d.speed_kmh, config.LOOKAHEAD_KMH)},
        TimeHorizonMinutes=3,
        DistanceUnit="Kilometers",
        SpeedUnit="KilometersPerHour",
    )
    zones = open_zones(table)
    events = merge_events(resp.get("ForecastedEvents", []), forecast_along_road(zones, d.km, d.speed_kmh))
    speeds = {zid: float(z.get("speed_kmh", 0)) for zid, z in zones.items()}
    for zid in {e.get("GeofenceId") for e in events} - set(speeds):
        item = table.get_item(Key={"pk": "ZONE", "sk": zid}).get("Item")
        if item:
            speeds[zid] = float(item.get("speed_kmh", 0))
    now = time.time()
    msg, new_state, advised = decide(events, d, speeds, state, now)
    if msg["type"] == "advisory" and msg["speak"]:
        try:
            msg["audio_url"] = audio_url(msg["text"], msg["lang"], c["polly"], c["s3"], os.environ["AUDIO_BUCKET"])
        except Exception as e:  # noqa: BLE001 - no audio is fine: the phone speaks msg["text"] itself
            log.warning("no Polly audio: %s", e)

    table.put_item(Item=json.loads(json.dumps({"pk": "DRIVER", "sk": "STATE", **new_state.to_item(), "last_run_ts": d.ts}), parse_float=Decimal))
    if advised is None:
        table.delete_item(Key={"pk": "DRIVER", "sk": "ADVISORY"})
    else:
        table.put_item(Item={"pk": "DRIVER", "sk": "ADVISORY", "advised_kmh": advised,
                             "distance_m": int(msg.get("distance_m", 0)), "expires_at": int(now) + 120})
    appsync.publish(config.CH_DRIVER, [msg])
    appsync.publish(config.CH_PIPELINE, [{"type": "pipeline", "stage": "forecast", "n": len(events), "ts": now}])
    log.info(json.dumps({k: msg.get(k) for k in ("type", "zone_id", "distance_m", "advised_kmh", "speak")}))
    return msg
