"""Hazard Lambda: Kinesis fcs-hazards -> Amazon Location geofence + map push.

open:  batch_put_geofence (GeofenceId = hazard_id, the carriageway polygon, properties dir/km/vis),
       ZONE item in fcs-state (expires in 15 min), zone_open on /fcs/hazards.
clear: batch_delete_geofence, delete the ZONE item, zone_clear on /fcs/hazards."""
from __future__ import annotations

import base64
import json
import logging
import os
import time
from decimal import Decimal

from fcs import appsync, config
from fcs.detect import Hazard
from fcs.road import Road
from fcs.zones import geofence_properties, zone_polygon, zone_range

log = logging.getLogger()
log.setLevel(logging.INFO)
COLLECTION = os.environ.get("GEOFENCE_COLLECTION", "fcs-zones")
_clients: dict = {}
_road: list[Road] = []


def clients():
    if not _clients:
        import boto3

        _clients["location"] = boto3.client("location")
        _clients["table"] = boto3.resource("dynamodb").Table(os.environ["STATE_TABLE"])
    return _clients


def road() -> Road:
    if not _road:
        _road.append(Road.load())
    return _road[0]


def zone_message(h: Hazard, polygon: list[list[float]] | None) -> dict:
    lo, hi = zone_range(h.km, h.dir)
    msg = {"type": f"zone_{h.kind}", "zone_id": h.hazard_id, "dir": h.dir, "km": h.km, "km_lo": round(lo, 3),
           "km_hi": round(hi, 3), "speed_kmh": h.speed_kmh, "visibility_m": h.visibility_m, "ts": h.ts}
    if polygon:
        msg["polygon"] = polygon
    return msg


def handle(h: Hazard, location, table, publish) -> dict:
    if h.kind == "open":
        poly = zone_polygon(road(), h.km, h.dir)
        location.batch_put_geofence(
            CollectionName=COLLECTION,
            Entries=[{
                "GeofenceId": h.hazard_id,
                "Geometry": {"Polygon": [poly]},
                "GeofenceProperties": geofence_properties(h.dir, h.km, h.visibility_m),
            }],
        )
        msg = zone_message(h, poly)
        item = {k: v for k, v in msg.items() if k not in ("type", "polygon")}
        table.put_item(Item=json.loads(json.dumps({"pk": "ZONE", "sk": h.hazard_id, **item, "expires_at": int(time.time()) + 900}), parse_float=Decimal))
    else:
        location.batch_delete_geofence(CollectionName=COLLECTION, GeofenceIds=[h.hazard_id])
        table.delete_item(Key={"pk": "ZONE", "sk": h.hazard_id})
        msg = zone_message(h, None)
    publish(config.CH_HAZARDS, [msg])
    return msg


def handler(event, context=None):
    c = clients()
    done = []
    for rec in event.get("Records", []):
        try:
            h = Hazard.from_json(base64.b64decode(rec["kinesis"]["data"]))
        except (KeyError, ValueError, TypeError):
            continue
        done.append(handle(h, c["location"], c["table"], appsync.publish)["type"])
    if done:
        appsync.publish(config.CH_PIPELINE, [{"type": "pipeline", "stage": "geofence", "n": len(done), "ts": time.time()}])
    log.info(json.dumps({"handled": done}))
    return {"handled": len(done)}
