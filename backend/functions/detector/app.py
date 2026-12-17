"""Detector Lambda: Kinesis fcs-cars with a 10-second tumbling window.

Each invocation folds its records into the window state; the final invocation of a window
applies the slowdown rule (history in fcs-state, pk="SEG#<dir>#<seg>", sk="HIST", plus an index
of open segments at pk="SEGS", sk="OPEN") and puts each Hazard on Kinesis fcs-hazards."""
from __future__ import annotations

import base64
import json
import logging
import os
import time
from decimal import Decimal

from fcs import appsync, config
from fcs.detect import SegHistory, aggregate, evaluate, window_averages
from fcs.models import CarPosition

log = logging.getLogger()
log.setLevel(logging.INFO)
_clients: dict = {}


def clients():
    if not _clients:
        import boto3

        _clients["table"] = boto3.resource("dynamodb").Table(os.environ["STATE_TABLE"])
        _clients["kinesis"] = boto3.client("kinesis")
    return _clients


def _plain(v):
    if isinstance(v, Decimal):
        return float(v)
    if isinstance(v, list):
        return [_plain(x) for x in v]
    if isinstance(v, dict):
        return {k: _plain(x) for k, x in v.items()}
    return v


def _dec(v):
    return json.loads(json.dumps(v), parse_float=Decimal)


def load_history(table, keys: set[str]) -> tuple[dict[str, SegHistory], set[str]]:
    idx = table.get_item(Key={"pk": "SEGS", "sk": "OPEN"}).get("Item") or {}
    open_keys = set(idx.get("keys") or [])
    hist = {}
    for k in keys | open_keys:
        item = table.get_item(Key={"pk": f"SEG#{k}", "sk": "HIST"}).get("Item")
        hist[k] = SegHistory.from_item(_plain(item) if item else None)
    return hist, open_keys


def save_history(table, hist: dict[str, SegHistory], now: float) -> None:
    with table.batch_writer() as bw:
        for k, h in hist.items():
            bw.put_item(Item=_dec({"pk": f"SEG#{k}", "sk": "HIST", **h.to_item(), "expires_at": int(now) + 3600}))
    open_keys = sorted(k for k, h in hist.items() if h.hazard_open)
    table.put_item(Item={"pk": "SEGS", "sk": "OPEN", "keys": open_keys})


def handler(event, context=None):
    positions = []
    for rec in event.get("Records", []):
        try:
            positions.append(CarPosition.from_json(base64.b64decode(rec["kinesis"]["data"])))
        except (KeyError, ValueError, TypeError):
            continue
    state = aggregate(event.get("state") or {}, positions)
    if not event.get("isFinalInvokeForWindow"):
        return {"state": state}

    c = clients()
    now = time.time()
    avgs = window_averages(state)
    hist, _ = load_history(c["table"], set(avgs))
    hazards, new_hist = evaluate(avgs, hist, now, {k: v["vis"] for k, v in state.items()})
    save_history(c["table"], new_hist, now)
    if hazards:
        c["kinesis"].put_records(
            StreamName=os.environ["HAZARD_STREAM"],
            Records=[{"Data": h.to_json().encode(), "PartitionKey": h.hazard_id} for h in hazards],
        )
    try:
        appsync.publish(config.CH_PIPELINE, [{"type": "pipeline", "stage": "detector", "n": len(avgs), "hazards": len(hazards), "ts": now}])
    except appsync.PublishError as e:
        log.warning("pipeline ping failed: %s", e)
    log.info(json.dumps({"segments": len(avgs), "hazards": [h.hazard_id + ":" + h.kind for h in hazards]}))
    return {"state": {}}
