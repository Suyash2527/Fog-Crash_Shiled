"""Local live feed and control API (no AWS) for demos and UI work.

Runs the scenario at 1 Hz and streams Server-Sent Events in the same shapes the Lambdas publish:
  {"type": "cars", ...}      like /fcs/cars
  {"type": "pipeline", ...}  like /fcs/pipeline
  {"type": "state", ...}     scenario status, clock and fog (the control panel reads it)
  {"type": "zone_open"|"zone_clear", ...}  like /fcs/hazards (detector + hazard Lambdas, run locally)
  {"type": "advisory"|"clear", ...}        like /fcs/driver (driver Lambda; the browser speaks it)
  {"type": "reset"}

The whole pipeline runs in-process: 10 s detection windows, danger zones with polygons, a
along-the-road stand-in for ForecastGeofenceEvents every 2 s, and the driver car obeys the advice.

    python -m functions.simulator.serve --port 8787     # from backend/
    then in web/.env.local:  VITE_LOCAL_FEED=http://localhost:8787/events

Control (stand-in for the Phase 4 control Lambda): POST /start /pause /resume /reset,
POST /fog {"km_from","km_to","visibility_m"}, POST /speed {"x": 1|2|5|10}, POST /lang {"lang": "en"|"hi"}.
Standard library only.
"""
from __future__ import annotations

import argparse
import json
import queue
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from fcs import config
from fcs.advisory import forecast_along_road
from fcs.detect import StreamDetector
from fcs.driver_logic import DriverState, decide
from fcs.safe_speed import comply_speed_kmh
from fcs.sim.scenario import Scenario
from fcs.zones import zone_polygon
from functions.hazard.app import zone_message

DRIVER_EVERY_S = 2.0

SPEEDS = (1, 2, 5, 10)


class ControlError(ValueError):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


class LocalController:
    """Pure state machine for the local scenario: IDLE -> RUNNING <-> PAUSED -> (reset) IDLE."""

    def __init__(self, seed: int = 7, autostart: bool = True, loop: bool = True):
        self.seed = seed
        self.loop = loop
        self.lock = threading.RLock()
        self.speed = 1
        self.lang = "en"
        self.fog = (config.FOG_KM[0], config.FOG_KM[1], config.FOG_VISIBILITY_M)
        self._new_scenario()
        self.status = "RUNNING" if autostart else "IDLE"

    def _new_scenario(self) -> None:
        self.scenario = Scenario.default(seed=self.seed)
        self.scenario.set_fog(*self.fog)
        self.detector = StreamDetector()
        self.zones: dict[str, dict] = {}  # zone id -> zone_open message
        self.driver_state = DriverState(None, None, getattr(self, "lang", "en"))
        self.last_driver_run: float | None = None
        self.last_driver_msg: dict | None = None

    def snapshot(self) -> list[dict]:
        """Events a client that connects mid-run needs: state, open zones, last driver message."""
        with self.lock:
            out = [{"type": "state", **self.state()}, *self.zones.values()]
            if self.last_driver_msg:
                out.append(self.last_driver_msg)
            return out

    def _pipeline(self, pos, ts: float) -> list[dict]:
        """Detector -> hazard -> driver, exactly as the Lambdas chain them on AWS."""
        events: list[dict] = []
        for h in self.detector.add(pos, ts):
            if h.kind == "open":
                msg = zone_message(h, zone_polygon(self.scenario.road, h.km, h.dir))
                self.zones[h.hazard_id] = msg
            else:
                self.zones.pop(h.hazard_id, None)
                msg = zone_message(h, None)
            events += [msg, {"type": "pipeline", "stage": "detector", "n": 1, "ts": ts},
                       {"type": "pipeline", "stage": "geofence", "n": len(self.zones), "ts": ts}]
        driver = next((p for p in pos if p.car_id == "driver"), None)
        if driver and (self.last_driver_run is None or ts - self.last_driver_run >= DRIVER_EVERY_S - 1e-6):
            self.last_driver_run = ts
            zones = {zid: {"dir": z["dir"], "km_lo": z["km_lo"], "km_hi": z["km_hi"], "km": z["km"], "vis": z["visibility_m"]}
                     for zid, z in self.zones.items()}
            fc = forecast_along_road(zones, driver.km, driver.speed_kmh)
            speeds = {zid: float(z["speed_kmh"]) for zid, z in self.zones.items()}
            msg, self.driver_state, advised = decide(fc, driver, speeds, self.driver_state, ts)
            self.scenario.set_driver_advisory(None if advised is None else comply_speed_kmh(advised, msg.get("distance_m", 0)))
            if msg["type"] == "advisory" or (self.last_driver_msg or {}).get("type") != "clear":
                events.append(msg)
            self.last_driver_msg = msg
            events.append({"type": "pipeline", "stage": "forecast", "n": len(fc), "ts": ts})
        return events

    # ---- commands (return the new state, raise ControlError on bad input) ----
    def start(self) -> dict:
        with self.lock:
            if self.status == "RUNNING":
                raise ControlError(409, "already running")
            if self.status == "FINISHED":
                self._new_scenario()
            self.status = "RUNNING"
            return self.state()

    def pause(self) -> dict:
        with self.lock:
            if self.status != "RUNNING":
                raise ControlError(409, f"cannot pause while {self.status}")
            self.status = "PAUSED"
            return self.state()

    def resume(self) -> dict:
        with self.lock:
            if self.status != "PAUSED":
                raise ControlError(409, f"cannot resume while {self.status}")
            self.status = "RUNNING"
            return self.state()

    def set_lang(self, lang) -> dict:
        if lang not in ("en", "hi"):
            raise ControlError(400, "lang must be en or hi")
        with self.lock:
            self.lang = lang
            self.driver_state = DriverState(None, self.driver_state.last_zone_id, lang)  # speak again in the new language
            return self.state()

    def reset(self) -> dict:
        with self.lock:
            self.fog = (config.FOG_KM[0], config.FOG_KM[1], config.FOG_VISIBILITY_M)
            self._new_scenario()
            self.status = "IDLE"
            return self.state()

    def set_fog(self, km_from: float, km_to: float, visibility_m: int) -> dict:
        try:
            km_from, km_to, visibility_m = float(km_from), float(km_to), int(visibility_m)
        except (TypeError, ValueError) as e:
            raise ControlError(400, "km_from, km_to and visibility_m must be numbers") from e
        if km_from >= km_to:
            raise ControlError(400, "km_from must be below km_to")
        if not 20 <= visibility_m <= 1000:
            raise ControlError(400, "visibility_m must be between 20 and 1000")
        with self.lock:
            self.fog = (km_from, km_to, visibility_m)
            self.scenario.set_fog(*self.fog)
            return self.state()

    def set_speed(self, x) -> dict:
        try:
            x = int(x)
        except (TypeError, ValueError) as e:
            raise ControlError(400, "x must be a number") from e
        if x not in SPEEDS:
            raise ControlError(400, f"x must be one of {SPEEDS}")
        with self.lock:
            self.speed = x
            return self.state()

    # ---- clock ----
    def tick(self) -> list[dict] | None:
        """Advance one simulated second if running. Returns the events to broadcast."""
        with self.lock:
            if self.status != "RUNNING":
                return [{"type": "state", **self.state()}]
            pos = self.scenario.step(1.0)
            cars = [p.to_dict() for p in pos]
            ts = cars[0]["ts"] if cars else time.time()
            out = [
                {"type": "cars", "ts": ts, "cars": cars},
                {"type": "pipeline", "stage": "simulator", "n": len(cars), "ts": ts},
                {"type": "pipeline", "stage": "kinesis", "n": len(cars), "ts": ts},
                *self._pipeline(pos, ts),
            ]
            if self.scenario.elapsed_s >= config.SIM_MAX_SIM_S:
                if self.loop:
                    self._new_scenario()
                    out.append({"type": "reset"})
                else:
                    self.status = "FINISHED"
            out.append({"type": "state", **self.state()})
            return out

    def state(self) -> dict:
        return {
            "status": self.status,
            "elapsed_s": self.scenario.elapsed_s,
            "duration_s": config.SIM_MAX_SIM_S,
            "trigger_at_s": config.TRIGGER_AT_S,
            "trigger_stop_s": config.TRIGGER_STOP_S,
            "speed": self.speed,
            "lang": self.lang,
            "zones_open": len(self.zones),
            "fog": {"km_from": self.fog[0], "km_to": self.fog[1], "visibility_m": self.fog[2]},
        }


class Hub:
    def __init__(self):
        self.clients: set[queue.Queue] = set()
        self.lock = threading.Lock()

    def add(self) -> queue.Queue:
        q: queue.Queue = queue.Queue(maxsize=20)
        with self.lock:
            self.clients.add(q)
        return q

    def remove(self, q: queue.Queue) -> None:
        with self.lock:
            self.clients.discard(q)

    def broadcast(self, payload: str) -> None:
        with self.lock:
            for q in list(self.clients):
                try:
                    q.put_nowait(payload)
                except queue.Full:
                    pass  # slow client: it catches up on the next tick


def run_clock(ctrl: LocalController, hub: Hub, stop: threading.Event) -> None:
    while not stop.is_set():
        started = time.monotonic()
        for ev in ctrl.tick() or []:
            hub.broadcast(json.dumps(ev, separators=(",", ":")))
        stop.wait(max(0.0, 1.0 / ctrl.speed - (time.monotonic() - started)))


def make_handler(ctrl: LocalController, hub: Hub):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):  # keep the terminal quiet
            pass

        def _cors(self):
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "content-type")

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
            self.end_headers()

        def do_GET(self):
            path = self.path.split("?")[0]
            if path == "/state":
                return self._json(200, ctrl.state())
            if path != "/events":
                return self._json(404, {"error": "not found"})
            self.send_response(200)
            self._cors()
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            q = hub.add()
            try:
                for ev in ctrl.snapshot():
                    self.wfile.write(f"data: {json.dumps(ev)}\n\n".encode())
                self.wfile.flush()
                while True:
                    try:
                        msg = q.get(timeout=15)
                    except queue.Empty:
                        msg = None
                    self.wfile.write(f"data: {msg}\n\n".encode() if msg else b": keep-alive\n\n")
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError):
                pass
            finally:
                hub.remove(q)

        def do_POST(self):
            path = self.path.split("?")[0].strip("/")
            length = int(self.headers.get("Content-Length") or 0)
            try:
                body = json.loads(self.rfile.read(length) or b"{}") if length else {}
            except ValueError:
                return self._json(400, {"error": "body must be JSON"})
            actions = {
                "start": ctrl.start,
                "pause": ctrl.pause,
                "resume": ctrl.resume,
                "reset": ctrl.reset,
                "fog": lambda: ctrl.set_fog(body.get("km_from"), body.get("km_to"), body.get("visibility_m")),
                "speed": lambda: ctrl.set_speed(body.get("x")),
                "lang": lambda: ctrl.set_lang(body.get("lang")),
            }
            if path not in actions:
                return self._json(404, {"error": "not found"})
            try:
                state = actions[path]()
            except ControlError as e:
                return self._json(e.status, {"error": str(e), **ctrl.state()})
            hub.broadcast(json.dumps({"type": "state", **state}))
            if path == "reset":
                hub.broadcast(json.dumps({"type": "reset"}))
            return self._json(200, state)

    return Handler


def main() -> None:
    ap = argparse.ArgumentParser(description="Local SSE feed and controls for the Fog Crash Shield scenario")
    ap.add_argument("--port", type=int, default=8787)
    ap.add_argument("--speedup", type=int, default=1, choices=SPEEDS, help="start at 2, 5 or 10 x real time")
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--paused", action="store_true", help="wait for Start in the control panel")
    args = ap.parse_args()
    ctrl = LocalController(seed=args.seed, autostart=not args.paused)
    ctrl.set_speed(args.speedup)
    hub = Hub()
    stop = threading.Event()
    threading.Thread(target=run_clock, args=(ctrl, hub, stop), daemon=True).start()
    print(f"Streaming the scenario on http://localhost:{args.port}/events (Ctrl+C to stop)")
    try:
        ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(ctrl, hub)).serve_forever()
    except KeyboardInterrupt:
        stop.set()


if __name__ == "__main__":
    main()
