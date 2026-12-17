"""Records that flow between the simulator, the Lambdas and the browser."""
from __future__ import annotations

import json
from dataclasses import asdict, dataclass

KINDS = ("car", "bus", "truck", "driver")


@dataclass
class CarPosition:
    car_id: str
    ts: float
    lng: float
    lat: float
    km: float
    dir: str  # "N" (Agra -> Noida, towards lower km) or "S" (Noida -> Agra, towards higher km)
    speed_kmh: float
    kind: str  # "car" | "bus" | "truck" | "driver"
    visibility_m: int

    def to_dict(self) -> dict:
        return asdict(self)

    def to_json(self) -> str:
        return json.dumps(self.to_dict(), separators=(",", ":"))

    @classmethod
    def from_dict(cls, d: dict) -> "CarPosition":
        return cls(
            car_id=str(d["car_id"]),
            ts=float(d["ts"]),
            lng=float(d["lng"]),
            lat=float(d["lat"]),
            km=float(d["km"]),
            dir=str(d["dir"]),
            speed_kmh=float(d["speed_kmh"]),
            kind=str(d["kind"]),
            visibility_m=int(d["visibility_m"]),
        )

    @classmethod
    def from_json(cls, s: str | bytes) -> "CarPosition":
        return cls.from_dict(json.loads(s))
