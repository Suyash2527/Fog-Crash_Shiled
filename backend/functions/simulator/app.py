"""Simulator: runs the 50-car scenario at 1 Hz and puts every position on Kinesis fcs-cars.

Lambda: invoked asynchronously (later by the control Lambda). Each tick it reads
pk="SCENARIO", sk="STATE" from fcs-state so it can pause or stop, and it stops itself at
SIM_MAX_WALL_S of wall time so it never hits the 900 s Lambda timeout.

Local (from backend/):
    python -m functions.simulator.app --local --seconds 30            # print a summary line a second
    python -m functions.simulator.app --local --kinesis --seconds 60  # also send to the real stream
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import time

from fcs import config
from fcs.models import CarPosition
from fcs.safe_speed import comply_speed_kmh
from fcs.sim.scenario import Scenario

log = logging.getLogger()
log.setLevel(logging.INFO)


def put_positions(kinesis, stream: str, positions: list[CarPosition]) -> int:
    """One PutRecords call with every position (partition key car_id). Returns failed count."""
    resp = kinesis.put_records(
        StreamName=stream,
        Records=[{"Data": p.to_json().encode(), "PartitionKey": p.car_id} for p in positions],
    )
    return int(resp.get("FailedRecordCount", 0))


def read_state(table) -> dict:
    if table is None:
        return {"status": "RUNNING"}
    item = table.get_item(Key={"pk": "SCENARIO", "sk": "STATE"}).get("Item") or {}
    out = {k: (float(v) if hasattr(v, "as_tuple") else v) for k, v in item.items()}
    # The driver Lambda writes the advised speed here; the simulated driver obeys it.
    adv = table.get_item(Key={"pk": "DRIVER", "sk": "ADVISORY"}).get("Item")
    out["driver_advisory_kmh"] = (
        comply_speed_kmh(float(adv["advised_kmh"]), float(adv.get("distance_m", 0))) if adv else None
    )
    return out


def summary(pos: list[CarPosition], elapsed: float) -> str:
    speeds = [p.speed_kmh for p in pos]
    near = [p.speed_kmh for p in pos if p.dir == "N" and 126.5 <= p.km <= 129.5]
    driver = next((p for p in pos if p.car_id == "driver"), None)
    line = (
        f"t={elapsed:5.0f}s cars={len(pos)} mean={sum(speeds) / len(speeds):5.1f} km/h "
        f"min_near_km127={min(near) if near else float('nan'):5.1f} km/h"
    )
    if driver:
        line += f" driver=km {driver.km:7.3f} @ {driver.speed_kmh:5.1f} km/h"
    return line


def run(
    seconds: float,
    kinesis=None,
    stream: str | None = None,
    table=None,
    realtime: bool = True,
    seed: int = 7,
    printer=None,
) -> dict:
    scenario = Scenario.default(seed=seed)
    wall_start = time.monotonic()
    ticks = failed = 0
    last_fog = None
    while scenario.elapsed_s < seconds:
        if time.monotonic() - wall_start > config.SIM_MAX_WALL_S:
            log.info("wall-time limit reached, stopping")
            break
        state = read_state(table) if table is not None else {"status": "RUNNING"}
        status = state.get("status", "RUNNING")
        if status == "STOPPED":
            log.info("scenario stopped")
            break
        fog = (state.get("fog_from"), state.get("fog_to"), state.get("fog_vis"))
        if all(v is not None for v in fog) and fog != last_fog:
            scenario.set_fog(float(fog[0]), float(fog[1]), int(fog[2]))
            last_fog = fog
        if "driver_advisory_kmh" in state:
            adv = state["driver_advisory_kmh"]
            scenario.set_driver_advisory(None if adv in (None, "", 0) else float(adv))

        tick_start = time.monotonic()
        if status != "PAUSED":
            pos = scenario.step(1.0)
            if kinesis is not None:
                failed += put_positions(kinesis, stream, pos)
            if printer:
                printer(summary(pos, scenario.elapsed_s))
            ticks += 1
        if realtime:
            time.sleep(max(0.0, 1.0 - (time.monotonic() - tick_start)))
    return {"ticks": ticks, "failed_records": failed, "elapsed_s": scenario.elapsed_s}


def handler(event, context=None):
    import boto3

    event = event or {}
    seconds = float(event.get("seconds", config.SIM_MAX_SIM_S))
    kinesis = boto3.client("kinesis")
    table = boto3.resource("dynamodb").Table(os.environ["STATE_TABLE"])
    try:
        result = run(seconds, kinesis=kinesis, stream=os.environ["CAR_STREAM"], table=table, seed=int(event.get("seed", 7)))
    finally:
        mark_idle(table)
    log.info(json.dumps(result))
    return result


def mark_idle(table) -> None:
    """When the run ends, flip RUNNING/PAUSED to IDLE so the next start isn't refused."""
    try:
        table.update_item(
            Key={"pk": "SCENARIO", "sk": "STATE"},
            UpdateExpression="SET #s = :idle",
            ConditionExpression="#s IN (:running, :paused)",
            ExpressionAttributeNames={"#s": "status"},
            ExpressionAttributeValues={":idle": "IDLE", ":running": "RUNNING", ":paused": "PAUSED"},
        )
    except Exception as e:  # ConditionalCheckFailed when someone already stopped it
        log.info("state not changed: %s", type(e).__name__)


def main() -> None:
    ap = argparse.ArgumentParser(description="Fog Crash Shield traffic simulator")
    ap.add_argument("--local", action="store_true", help="run on this machine (required)")
    ap.add_argument("--seconds", type=float, default=30)
    ap.add_argument("--kinesis", action="store_true", help="also PutRecords to the real stream")
    ap.add_argument("--stream", default=os.environ.get("CAR_STREAM", "fcs-cars"))
    ap.add_argument("--region", default=os.environ.get("AWS_REGION", config.REGION))
    ap.add_argument("--fast", action="store_true", help="don't wait a real second between ticks")
    ap.add_argument("--seed", type=int, default=7)
    args = ap.parse_args()
    if not args.local:
        ap.error("use --local to run outside Lambda")
    kinesis = None
    if args.kinesis:
        import boto3

        kinesis = boto3.client("kinesis", region_name=args.region)
    result = run(
        args.seconds,
        kinesis=kinesis,
        stream=args.stream,
        realtime=not args.fast,
        seed=args.seed,
        printer=lambda line: print(line, flush=True),
    )
    print(json.dumps(result))


if __name__ == "__main__":
    main()
