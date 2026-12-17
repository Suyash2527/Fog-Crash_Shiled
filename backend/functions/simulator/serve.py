"""Local live feed (no AWS): runs the scenario at 1 Hz and streams each cars batch as
Server-Sent Events, in the same shape the fan-out Lambda publishes to /fcs/cars.

    python -m functions.simulator.serve --port 8787            # from backend/
    then in web/.env.local:  VITE_LOCAL_FEED=http://localhost:8787/events

Standard library only. Loops the 10-minute scenario forever so a demo never runs dry.
"""
from __future__ import annotations

import argparse
import json
import queue
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from fcs import config
from fcs.sim.scenario import Scenario

clients: set[queue.Queue] = set()
lock = threading.Lock()


def broadcast(payload: str) -> None:
    with lock:
        for q in list(clients):
            try:
                q.put_nowait(payload)
            except queue.Full:
                pass  # slow client: drop this tick, it gets the next one


def loop(speedup: float, seed: int) -> None:
    while True:
        scenario = Scenario.default(seed=seed)
        while scenario.elapsed_s < config.SIM_MAX_SIM_S:
            started = time.monotonic()
            cars = [p.to_dict() for p in scenario.step(1.0)]
            ts = cars[0]["ts"] if cars else time.time()
            broadcast(json.dumps({"type": "cars", "ts": ts, "elapsed_s": scenario.elapsed_s, "cars": cars}))
            time.sleep(max(0.0, 1.0 / speedup - (time.monotonic() - started)))


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):  # keep the terminal quiet
        pass

    def do_GET(self):
        if self.path.split("?")[0] != "/events":
            self.send_response(404)
            self.end_headers()
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        q: queue.Queue = queue.Queue(maxsize=5)
        with lock:
            clients.add(q)
        try:
            while True:
                self.wfile.write(f"data: {q.get()}\n\n".encode())
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            with lock:
                clients.discard(q)


def main() -> None:
    ap = argparse.ArgumentParser(description="Local SSE feed of the Fog Crash Shield scenario")
    ap.add_argument("--port", type=int, default=8787)
    ap.add_argument("--speedup", type=float, default=1.0, help="2 = twice real time")
    ap.add_argument("--seed", type=int, default=7)
    args = ap.parse_args()
    threading.Thread(target=loop, args=(args.speedup, args.seed), daemon=True).start()
    print(f"Streaming the scenario on http://localhost:{args.port}/events (Ctrl+C to stop)")
    ThreadingHTTPServer(("127.0.0.1", args.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
