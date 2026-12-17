"""Fan-out Lambda: Kinesis fcs-cars -> AppSync Events /fcs/cars (+ a /fcs/pipeline ping)."""
from __future__ import annotations

import base64
import json
import logging
import time

from fcs import appsync, config
from fcs.models import CarPosition

log = logging.getLogger()
log.setLevel(logging.INFO)


def latest_positions(records: list[dict]) -> list[dict]:
    """Decode a Kinesis batch and keep only the newest position per car_id."""
    latest: dict[str, CarPosition] = {}
    for rec in records:
        try:
            pos = CarPosition.from_json(base64.b64decode(rec["kinesis"]["data"]))
        except (KeyError, ValueError, TypeError) as e:
            log.warning("skipping bad record: %s", e)
            continue
        cur = latest.get(pos.car_id)
        if cur is None or pos.ts >= cur.ts:
            latest[pos.car_id] = pos
    return [p.to_dict() for p in sorted(latest.values(), key=lambda p: p.car_id)]


def handler(event, context=None):
    records = event.get("Records", [])
    cars = latest_positions(records)
    if not cars:
        return {"published": 0}
    ts = max(c["ts"] for c in cars)
    appsync.publish(config.CH_CARS, [{"type": "cars", "ts": ts, "cars": cars}])
    appsync.publish(config.CH_PIPELINE, [{"type": "pipeline", "stage": "kinesis", "n": len(records), "ts": time.time()}])
    log.info(json.dumps({"records": len(records), "cars": len(cars)}))
    return {"published": len(cars)}
