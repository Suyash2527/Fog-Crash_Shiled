"""Run the real Fog Crash Shield Lambdas against a local AWS emulator (Moto), no AWS account.

    moto_server -p 4566                     # the emulator (DynamoDB, Kinesis, S3, Polly, AppSync control plane)
    python -m localaws.stack                # from backend/: creates the resources, then runs the pipeline

What runs where:
  Moto (port 4566)   DynamoDB fcs-state, Kinesis fcs-cars + fcs-hazards, S3 audio bucket, Polly,
                     and the AppSync Events API + fcs namespace (control plane only).
  This process       Plays the parts of AWS that no open-source emulator covers:
    * Lambda + event source mappings: polls the Kinesis streams and invokes the real handlers in
      functions/ exactly as the SAM template wires them (fanout, detector with a 10 s tumbling
      window, hazard, driver filtered to car_id "driver"); the control Lambda starts the simulator
      Lambda in a thread when it calls lambda.invoke.
    * AppSync Events data plane: POST /event (the Lambdas publish here through fcs.appsync, signed
      as usual) fans out to browsers as Server-Sent Events on GET /events.
    * The control Lambda's Function URL: POST /start /pause /resume /reset /fog /lang, GET /state.
    * Amazon Location geofences: fcs.local_location.LocalGeofences (Moto has no Location service).
The browser talks to port 8787 with the same message shapes as AWS, so web/ needs only
VITE_LOCAL_FEED=http://localhost:8787/events.
"""
from __future__ import annotations

import argparse
import base64
import json
import logging
import os
import queue
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ENDPOINT = os.environ.get("FCS_LOCAL_AWS_ENDPOINT", "http://127.0.0.1:4566")
PORT = int(os.environ.get("FCS_LOCAL_PORT", "8787"))
DEMO_TOKEN = "local-demo-token"

# Everything the SAM template would set, pointed at the emulator. boto3 honours AWS_ENDPOINT_URL.
LOCAL_ENV = {
    "AWS_ENDPOINT_URL": ENDPOINT,
    "AWS_ACCESS_KEY_ID": "test",
    "AWS_SECRET_ACCESS_KEY": "test",
    "AWS_REGION": "ap-south-1",
    "AWS_DEFAULT_REGION": "ap-south-1",
    "STATE_TABLE": "fcs-state",
    "CAR_STREAM": "fcs-cars",
    "HAZARD_STREAM": "fcs-hazards",
    "AUDIO_BUCKET": "fcs-audio-local",
    "GEOFENCE_COLLECTION": "fcs-zones",
    "EVENTS_HTTP_DOMAIN": f"127.0.0.1:{PORT}",
    "EVENTS_HTTP_URL": f"http://127.0.0.1:{PORT}/event",
    "DEMO_TOKEN": DEMO_TOKEN,
    "SIMULATOR_FUNCTION": "fcs-simulator",
}


def apply_env() -> None:
    """Point boto3 and the Lambdas at the emulator. Call before creating any client."""
    for k, v in LOCAL_ENV.items():
        os.environ.setdefault(k, v)
    os.environ.pop("AWS_PROFILE", None)  # never pick up a real profile by accident


import boto3  # noqa: E402

from fcs import config  # noqa: E402
from fcs.local_location import LocalGeofences  # noqa: E402
from functions.control import app as control_app  # noqa: E402
from functions.detector import app as detector_app  # noqa: E402
from functions.driver import app as driver_app  # noqa: E402
from functions.fanout import app as fanout_app  # noqa: E402
from functions.hazard import app as hazard_app  # noqa: E402
from functions.simulator import app as simulator_app  # noqa: E402

log = logging.getLogger("localaws")
WINDOW_S = 10  # detector TumblingWindowInSeconds in infra/template.yaml


# ---------------------------------------------------------------- emulator resources
def wait_for_emulator(timeout_s: float = 60) -> None:
    deadline = time.monotonic() + timeout_s
    while True:
        try:
            with urllib.request.urlopen(f"{ENDPOINT}/moto-api/", timeout=2):
                return
        except Exception:  # noqa: BLE001
            if time.monotonic() > deadline:
                raise SystemExit(f"No AWS emulator on {ENDPOINT}. Start it first: moto_server -p 4566")
            time.sleep(1)


def bootstrap() -> dict:
    """Create the template's resources in the emulator (idempotent)."""
    made = []
    ddb = boto3.client("dynamodb")
    if os.environ["STATE_TABLE"] not in ddb.list_tables()["TableNames"]:
        ddb.create_table(
            TableName=os.environ["STATE_TABLE"],
            BillingMode="PAY_PER_REQUEST",
            AttributeDefinitions=[{"AttributeName": "pk", "AttributeType": "S"}, {"AttributeName": "sk", "AttributeType": "S"}],
            KeySchema=[{"AttributeName": "pk", "KeyType": "HASH"}, {"AttributeName": "sk", "KeyType": "RANGE"}],
        )
        ddb.update_time_to_live(TableName=os.environ["STATE_TABLE"], TimeToLiveSpecification={"AttributeName": "expires_at", "Enabled": True})
        made.append("dynamodb:" + os.environ["STATE_TABLE"])
    kin = boto3.client("kinesis")
    have = kin.list_streams()["StreamNames"]
    for name in (os.environ["CAR_STREAM"], os.environ["HAZARD_STREAM"]):
        if name not in have:
            kin.create_stream(StreamName=name, ShardCount=1)
            made.append("kinesis:" + name)
    for name in (os.environ["CAR_STREAM"], os.environ["HAZARD_STREAM"]):
        kin.get_waiter("stream_exists").wait(StreamName=name, WaiterConfig={"Delay": 1, "MaxAttempts": 30})
    s3 = boto3.client("s3")
    if os.environ["AUDIO_BUCKET"] not in [b["Name"] for b in s3.list_buckets().get("Buckets", [])]:
        s3.create_bucket(Bucket=os.environ["AUDIO_BUCKET"], CreateBucketConfiguration={"LocationConstraint": "ap-south-1"})
        made.append("s3:" + os.environ["AUDIO_BUCKET"])
    try:
        appsync = boto3.client("appsync")
        if not any(a.get("name") == "fcs-events" for a in appsync.list_apis().get("apis", [])):
            api = appsync.create_api(name="fcs-events", eventConfig={
                "authProviders": [{"authType": "API_KEY"}, {"authType": "AWS_IAM"}],
                "connectionAuthModes": [{"authType": "API_KEY"}],
                "defaultSubscribeAuthModes": [{"authType": "API_KEY"}],
                "defaultPublishAuthModes": [{"authType": "AWS_IAM"}],
            })["api"]
            appsync.create_channel_namespace(apiId=api["apiId"], name=config.EVENTS_NAMESPACE)
            made.append("appsync:fcs-events")
    except Exception as e:  # noqa: BLE001 - control plane only; the data plane is served below
        log.warning("AppSync Events API not created in the emulator: %s", e)
    return {"created": made}


# ---------------------------------------------------------------- AppSync Events stand-in (SSE hub)
class Hub:
    """Receives what the Lambdas publish and streams it to browsers. Keeps what a late joiner needs."""

    def __init__(self):
        self.clients: set[queue.Queue] = set()
        self.lock = threading.Lock()
        self.zones: dict[str, dict] = {}
        self.last_driver: dict | None = None
        self.first_ts: float | None = None
        self.last_ts: float | None = None

    def add(self) -> queue.Queue:
        q: queue.Queue = queue.Queue(maxsize=50)
        with self.lock:
            self.clients.add(q)
        return q

    def remove(self, q: queue.Queue) -> None:
        with self.lock:
            self.clients.discard(q)

    def clear_run(self) -> None:
        with self.lock:
            self.zones.clear()
            self.last_driver = None
            self.first_ts = self.last_ts = None

    def publish(self, ev: dict) -> None:
        t = ev.get("type")
        with self.lock:
            if t == "zone_open":
                self.zones[ev["zone_id"]] = ev
            elif t == "zone_clear":
                self.zones.pop(ev.get("zone_id"), None)
            elif t in ("advisory", "clear"):
                self.last_driver = ev
            elif t == "reset":
                self.zones.clear()
                self.last_driver = None
            elif t == "cars":
                ts = float(ev.get("ts", 0))
                if self.first_ts is None:
                    self.first_ts = ts - 1
                self.last_ts = ts
            payload = json.dumps(ev, separators=(",", ":"))
            for q in list(self.clients):
                try:
                    q.put_nowait(payload)
                except queue.Full:
                    pass

    def elapsed_s(self) -> float:
        with self.lock:
            return 0.0 if self.first_ts is None or self.last_ts is None else round(self.last_ts - self.first_ts, 1)


# ---------------------------------------------------------------- Lambda stand-ins
class LocalLambda:
    """What control_app calls as boto3.client("lambda"): async invoke runs the simulator in a thread."""

    def __init__(self):
        self.thread: threading.Thread | None = None

    def invoke(self, FunctionName: str, InvocationType: str = "Event", Payload: bytes = b"{}") -> dict:
        if FunctionName != os.environ["SIMULATOR_FUNCTION"]:
            raise ValueError(f"unknown function {FunctionName}")
        if self.thread and self.thread.is_alive():
            self.thread.join(timeout=5)  # a reset run is still reading STOPPED; let it finish
        event = json.loads(Payload or b"{}")
        self.thread = threading.Thread(target=self._run, args=(event,), name="fcs-simulator", daemon=True)
        self.thread.start()
        return {"StatusCode": 202}

    @staticmethod
    def _run(event: dict) -> None:
        try:
            simulator_app.handler(event)
        except Exception:  # noqa: BLE001
            log.exception("simulator failed")

    def running(self) -> bool:
        return bool(self.thread and self.thread.is_alive())


def kinesis_event(records: list[dict]) -> list[dict]:
    """Moto GetRecords output -> the Records shape a Kinesis-triggered Lambda receives."""
    return [{"kinesis": {"data": base64.b64encode(r["Data"]).decode(), "partitionKey": r["PartitionKey"],
                         "sequenceNumber": r["SequenceNumber"]}, "eventSource": "aws:kinesis"} for r in records]


def is_driver(rec: dict) -> bool:
    """FilterCriteria {"data": {"car_id": ["driver"]}} from the template."""
    try:
        return json.loads(base64.b64decode(rec["kinesis"]["data"])).get("car_id") == "driver"
    except ValueError:
        return False


class TumblingWindow:
    """Lambda's TumblingWindowInSeconds: carry `state` between invocations, flag the last one."""

    def __init__(self, handler, seconds: float):
        self.handler, self.seconds = handler, seconds
        self.state: dict = {}
        self.window_end = time.time() + seconds

    def feed(self, records: list[dict], now: float | None = None) -> None:
        now = time.time() if now is None else now
        if records:
            self.state = self.handler({"Records": records, "state": self.state, "isFinalInvokeForWindow": False}).get("state") or {}
        if now >= self.window_end:
            self.handler({"Records": [], "state": self.state, "isFinalInvokeForWindow": True})
            self.state = {}
            self.window_end = now + self.seconds


def poll_stream(stream: str, targets: list, stop: threading.Event, every_s: float = 0.5) -> None:
    """One event source mapping per stream (StartingPosition LATEST): get_records -> each target."""
    kin = boto3.client("kinesis")
    shard = kin.list_shards(StreamName=stream)["Shards"][0]["ShardId"]
    it = kin.get_shard_iterator(StreamName=stream, ShardId=shard, ShardIteratorType="LATEST")["ShardIterator"]
    while not stop.is_set():
        try:
            resp = kin.get_records(ShardIterator=it, Limit=1000)
            it = resp["NextShardIterator"]
            records = kinesis_event(resp.get("Records", []))
        except Exception as e:  # noqa: BLE001
            log.warning("%s: get_records failed: %s", stream, e)
            records = []
        for target in targets:
            try:
                target(records)
            except Exception:  # noqa: BLE001 - like Lambda: log the failure, keep the mapping alive
                log.exception("%s: handler failed", stream)
        stop.wait(every_s)


def wire_clients(geofences: LocalGeofences, lam: LocalLambda) -> None:
    """Give each Lambda module its clients up front: emulator for everything Moto has, local
    stand-ins for Location and Lambda invoke."""
    table = boto3.resource("dynamodb").Table(os.environ["STATE_TABLE"])
    hazard_app._clients.update(location=geofences, table=table)
    driver_app._clients.update(location=geofences, polly=boto3.client("polly"), s3=boto3.client("s3"), table=table)
    control_app._clients.update(ddb=boto3.client("dynamodb"), **{"lambda": lam}, location=geofences)


# ---------------------------------------------------------------- scenario state for the control panel
def scenario_state(hub: Hub) -> dict:
    ddb = boto3.resource("dynamodb").Table(os.environ["STATE_TABLE"])
    item = ddb.get_item(Key={"pk": "SCENARIO", "sk": "STATE"}).get("Item") or {}
    drv = ddb.get_item(Key={"pk": "DRIVER", "sk": "STATE"}).get("Item") or {}
    status = item.get("status", "IDLE")
    return {
        "backend": "local-aws",
        "status": "IDLE" if status == "STOPPED" else status,
        "elapsed_s": hub.elapsed_s(),
        "duration_s": config.SIM_MAX_SIM_S,
        "trigger_at_s": config.TRIGGER_AT_S,
        "trigger_stop_s": config.TRIGGER_STOP_S,
        "speed": 1,
        "lang": drv.get("lang", "en"),
        "zones_open": len(hub.zones),
        "fog": {
            "km_from": float(item.get("fog_from", config.FOG_KM[0])),
            "km_to": float(item.get("fog_to", config.FOG_KM[1])),
            "visibility_m": int(item.get("fog_vis", config.FOG_VISIBILITY_M)),
        },
    }


def call_control(verb: str, method: str, body: dict) -> tuple[int, dict]:
    """Invoke the control Lambda with a Function URL event, as AWS would."""
    out = control_app.handler({
        "rawPath": f"/{verb}",
        "requestContext": {"http": {"method": method}},
        "headers": {"x-demo-token": os.environ["DEMO_TOKEN"], "content-type": "application/json"},
        "body": json.dumps(body),
        "isBase64Encoded": False,
    })
    return out["statusCode"], json.loads(out.get("body") or "{}")


def make_handler(hub: Hub):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *args):
            pass

        def _cors(self):
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "content-type, x-demo-token")

        def _json(self, status: int, body: dict):
            data = json.dumps(body).encode()
            self.send_response(status)
            self._cors()
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_OPTIONS(self):
            self.send_response(204)
            self._cors()
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self):
            path = self.path.split("?")[0]
            if path == "/state":
                return self._json(200, scenario_state(hub))
            if path != "/events":
                return self._json(404, {"error": "not found"})
            self.send_response(200)
            self._cors()
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "close")
            self.end_headers()
            self.close_connection = True
            q = hub.add()
            try:
                with hub.lock:
                    snapshot = [*hub.zones.values(), *([hub.last_driver] if hub.last_driver else [])]
                for ev in [{"type": "state", **scenario_state(hub)}, *snapshot]:
                    self.wfile.write(f"data: {json.dumps(ev)}\n\n".encode())
                self.wfile.flush()
                while True:
                    try:
                        msg = q.get(timeout=15)
                    except queue.Empty:
                        msg = None
                    self.wfile.write(f"data: {msg}\n\n".encode() if msg else b": keep-alive\n\n")
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass
            finally:
                hub.remove(q)

        def do_POST(self):
            path = self.path.split("?")[0].strip("/")
            length = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(length) if length else b""
            try:
                body = json.loads(raw or b"{}")
            except ValueError:
                return self._json(400, {"error": "body must be JSON"})
            if path == "event":  # AppSync Events HTTP publish
                events = [json.loads(e) for e in body.get("events", [])]
                for ev in events:
                    hub.publish(ev)
                return self._json(200, {"successful": [{"index": i} for i in range(len(events))], "failed": []})
            if path == "speed":
                if int(body.get("x", 1)) != 1:
                    return self._json(400, {"error": "the AWS pipeline runs in real time (1x)", **scenario_state(hub)})
                return self._json(200, scenario_state(hub))
            if path not in ("start", "pause", "resume", "reset", "fog", "lang"):
                return self._json(404, {"error": "not found"})
            try:
                status, out = call_control(path, "POST", body)
            except Exception as e:  # noqa: BLE001 - surface Lambda errors like a Function URL 502
                log.exception("control %s failed", path)
                return self._json(502, {"error": f"{type(e).__name__}: {e}", **scenario_state(hub)})
            if status < 300 and path in ("start", "reset"):
                hub.clear_run()
            if status < 300 and path == "reset":
                hub.publish({"type": "reset"})
            state = scenario_state(hub)
            hub.publish({"type": "state", **state})
            if status >= 300:
                return self._json(status, {"error": out.get("error", f"HTTP {status}"), **state})
            return self._json(200, state)

    return Handler


def state_ticker(hub: Hub, stop: threading.Event) -> None:
    """The control panel's clock: one state message a second (the local SSE server does the same)."""
    while not stop.wait(1.0):
        try:
            hub.publish({"type": "state", **scenario_state(hub)})
        except Exception as e:  # noqa: BLE001
            log.warning("state tick failed: %s", e)


def main() -> None:
    ap = argparse.ArgumentParser(description="Fog Crash Shield Lambdas on a local AWS emulator")
    ap.add_argument("--port", type=int, default=PORT)
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s", datefmt="%H:%M:%S")
    for name in ("botocore", "boto3", "urllib3"):
        logging.getLogger(name).setLevel(logging.WARNING)

    apply_env()
    wait_for_emulator()
    print(json.dumps(bootstrap()))
    hub, lam, geofences = Hub(), LocalLambda(), LocalGeofences()
    wire_clients(geofences, lam)
    stop = threading.Event()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(hub))
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    call_control("reset", "POST", {})  # clear any state a previous run left in the emulator

    detector = TumblingWindow(detector_app.handler, WINDOW_S)

    def fanout(records):
        if records:
            fanout_app.handler({"Records": records})

    def driver(records):
        mine = [r for r in records if is_driver(r)]
        if mine:
            driver_app.handler({"Records": mine})

    def hazard(records):
        if records:
            hazard_app.handler({"Records": records})

    threading.Thread(target=poll_stream, args=(os.environ["CAR_STREAM"], [fanout, detector.feed, driver], stop), daemon=True).start()
    threading.Thread(target=poll_stream, args=(os.environ["HAZARD_STREAM"], [hazard], stop), daemon=True).start()
    threading.Thread(target=state_ticker, args=(hub, stop), daemon=True).start()
    print(f"Local AWS pipeline ready: emulator {ENDPOINT}, events + controls on http://localhost:{args.port} (Ctrl+C to stop)", flush=True)
    try:
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        stop.set()
        server.shutdown()


if __name__ == "__main__":
    main()
