"""Shutdown Lambda: run once by EventBridge Scheduler on the ShutdownAt date (see infra/template.yaml).
Invoke with {"dry_run": true} to check it without deleting anything."""
from __future__ import annotations

import json
import logging
import os

from fcs import shutdown

log = logging.getLogger()
log.setLevel(logging.INFO)


def handler(event, _context):
    import boto3

    clients = {n: boto3.client(n) for n in ("amplify", "kinesis", "s3", "cloudformation")}
    report = shutdown.run(
        clients,
        stack=os.environ["STACK_NAME"],
        bucket=os.environ["AUDIO_BUCKET"],
        dry_run=bool((event or {}).get("dry_run")),
    )
    log.info("shutdown %s", json.dumps(report))
    return report
