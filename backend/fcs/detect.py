"""Slowdown detection per 500 m segment and direction, on 10-second tumbling windows.

Open a hazard when a segment's 10-second average speed is under HAZARD_MAX_KMH and more than
HAZARD_DROP_FRACTION below its previous 60-second average (FREE_FLOW_KMH if the segment had no
traffic in that minute). Clear it once the segment's average
stays over CLEAR_MIN_KMH (or the segment empties) for CLEAR_HOLD_S.
"""
from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field
from typing import Literal

from fcs import config
from fcs.models import CarPosition

HISTORY_WINDOWS = config.HISTORY_S // config.WINDOW_S  # six 10-second averages


@dataclass
class Hazard:
    hazard_id: str
    kind: Literal["open", "clear"]
    dir: str
    seg: int
    km: float
    speed_kmh: float
    visibility_m: int
    ts: float

    def to_json(self) -> str:
        return json.dumps(asdict(self), separators=(",", ":"))

    @classmethod
    def from_json(cls, s: str | bytes) -> "Hazard":
        return cls(**json.loads(s))


@dataclass
class SegHistory:
    avgs: list[float] = field(default_factory=list)  # last six 10-second averages, oldest first
    hazard_open: bool = False
    recovered_since: float | None = None

    def to_item(self) -> dict:
        return {"avgs": [round(a, 2) for a in self.avgs], "hazard_open": self.hazard_open, "recovered_since": self.recovered_since}

    @classmethod
    def from_item(cls, item: dict | None) -> "SegHistory":
        if not item:
            return cls()
        rs = item.get("recovered_since")
        return cls([float(a) for a in item.get("avgs", [])], bool(item.get("hazard_open", False)), None if rs is None else float(rs))


def segment_of(km: float) -> int:
    return int(km // config.SEGMENT_KM)


def segment_km(seg: int) -> float:
    """Midpoint of a segment."""
    return round(seg * config.SEGMENT_KM + config.SEGMENT_KM / 2, 3)


def key(dir: str, seg: int) -> str:
    return f"{dir}#{seg}"


def parse_key(k: str) -> tuple[str, int]:
    d, s = k.split("#")
    return d, int(s)


def aggregate(state: dict, positions: list[CarPosition]) -> dict:
    """Add positions to running sums per "<dir>#<seg>" (the driver car is ignored). JSON-safe."""
    state = dict(state or {})
    for p in positions:
        if p.car_id in ("driver", "ghost") or p.kind == "driver":
            continue
        k = key(p.dir, segment_of(p.km))
        cur = dict(state.get(k) or {"sum": 0.0, "n": 0, "vis": p.visibility_m})
        cur["sum"] += p.speed_kmh
        cur["n"] += 1
        cur["vis"] = min(cur["vis"], p.visibility_m)
        state[k] = cur
    return state


def window_averages(state: dict) -> dict[str, float]:
    return {k: v["sum"] / v["n"] for k, v in state.items() if v.get("n")}


def evaluate(
    window_avgs: dict[str, float],
    history: dict[str, SegHistory],
    now: float,
    visibility: dict[str, int] | None = None,
) -> tuple[list[Hazard], dict[str, SegHistory]]:
    """Apply the rule to one closed window. `history` must hold every segment seen in this window
    plus every segment with an open hazard. Returns new hazards and the updated history."""
    visibility = visibility or {}
    out: list[Hazard] = []
    new_hist: dict[str, SegHistory] = {}
    for k in sorted(set(window_avgs) | {k for k, h in history.items() if h.hazard_open}):
        h = history.get(k) or SegHistory()
        h = SegHistory(list(h.avgs), h.hazard_open, h.recovered_since)
        d, seg = parse_key(k)
        avg = window_avgs.get(k)
        vis = int(visibility.get(k, config.CLEAR_VISIBILITY_M))

        def hazard(kind):
            return Hazard(f"{d}-{seg}", kind, d, seg, segment_km(seg), round(avg if avg is not None else 0.0, 1), vis, now)

        if not h.hazard_open:
            if avg is not None:
                prev = sum(h.avgs) / len(h.avgs) if h.avgs else config.FREE_FLOW_KMH
                if avg < config.HAZARD_MAX_KMH and avg < prev * (1 - config.HAZARD_DROP_FRACTION):
                    h.hazard_open, h.recovered_since = True, None
                    out.append(hazard("open"))
        else:
            recovered = avg is None or avg > config.CLEAR_MIN_KMH
            if not recovered:
                h.recovered_since = None
            else:
                if h.recovered_since is None:
                    h.recovered_since = now - config.WINDOW_S  # the whole window was clear
                if now - h.recovered_since >= config.CLEAR_HOLD_S - 1e-6:
                    h.hazard_open, h.recovered_since = False, None
                    out.append(hazard("clear"))
        if avg is not None:
            h.avgs = (h.avgs + [avg])[-HISTORY_WINDOWS:]
        new_hist[k] = h
    return out, new_hist


class StreamDetector:
    """Feeds positions through 10-second windows (used by the local simulator and tests)."""

    def __init__(self):
        self.history: dict[str, SegHistory] = {}
        self.state: dict = {}
        self.window_start: float | None = None

    def add(self, positions: list[CarPosition], now: float) -> list[Hazard]:
        if self.window_start is None:
            self.window_start = now - 1
        self.state = aggregate(self.state, positions)
        if now - self.window_start < config.WINDOW_S - 1e-6:
            return []
        avgs = window_averages(self.state)
        vis = {k: v["vis"] for k, v in self.state.items()}
        hazards, self.history = evaluate(avgs, self.history, now, vis)
        self.state, self.window_start = {}, now
        return hazards

    def open_ids(self) -> list[str]:
        return [f"{k.replace('#', '-')}" for k, h in self.history.items() if h.hazard_open]
