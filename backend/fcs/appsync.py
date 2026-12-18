"""Publish to AWS AppSync Events over HTTP, signed with SigV4 (IAM auth).

AppSync Events takes at most 5 events per request, and each event is a JSON string.
Uses urllib (no requests) so Lambdas stay dependency-free; botocore ships with the runtime.
"""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.request

from fcs import config


class PublishError(RuntimeError):
    pass


def _credentials():
    import boto3

    return boto3.Session().get_credentials()


def _sign(url: str, body: bytes, region: str) -> dict[str, str]:
    from botocore.auth import SigV4Auth
    from botocore.awsrequest import AWSRequest

    req = AWSRequest(method="POST", url=url, data=body, headers={"content-type": "application/json"})
    SigV4Auth(_credentials(), "appsync", region).add_auth(req)
    return dict(req.headers.items())


def publish(channel: str, events: list[dict], domain: str | None = None, region: str | None = None) -> None:
    """POST events to https://{EVENTS_HTTP_DOMAIN}/event in batches of at most 5.

    EVENTS_HTTP_URL, when set, replaces that URL (the local AWS emulator stack points it at
    its own AppSync Events stand-in, e.g. http://127.0.0.1:8787/event)."""
    region = region or os.environ.get("AWS_REGION", config.REGION)
    url = os.environ.get("EVENTS_HTTP_URL") if domain is None else None
    if not url:
        domain = domain or os.environ["EVENTS_HTTP_DOMAIN"]
        url = f"https://{domain}/event"
    size = config.EVENTS_MAX_PER_REQUEST
    for i in range(0, len(events), size):
        batch = events[i : i + size]
        body = json.dumps(
            {"channel": channel, "events": [json.dumps(e, separators=(",", ":")) for e in batch]}
        ).encode()
        request = urllib.request.Request(url, data=body, method="POST", headers=_sign(url, body, region))
        try:
            with urllib.request.urlopen(request, timeout=5) as resp:
                status = resp.status
                text = resp.read().decode(errors="replace")
        except urllib.error.HTTPError as e:
            raise PublishError(f"{channel}: HTTP {e.code} {e.read().decode(errors='replace')[:300]}") from e
        except urllib.error.URLError as e:
            raise PublishError(f"{channel}: {e.reason}") from e
        if not 200 <= status < 300:
            raise PublishError(f"{channel}: HTTP {status} {text[:300]}")
        try:
            failed = json.loads(text).get("failed") or []
        except (ValueError, AttributeError):
            failed = []
        if failed:
            raise PublishError(f"{channel}: {len(failed)} event(s) failed: {failed[:2]}")
