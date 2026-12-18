"""In-memory stand-in for the Amazon Location geofence calls the Lambdas make.

No open-source AWS emulator implements Amazon Location yet (Moto has no `location` service), so the
local AWS stack hands this object to the hazard, driver and control Lambdas in place of
boto3.client("location"). It answers the same calls with the same response shapes:
batch_put_geofence, batch_delete_geofence, list_geofences and forecast_geofence_events.
The forecast projects the device onto the road and measures along it (advisory.forecast_along_road),
which is how the zones are built in the first place.
"""
from __future__ import annotations

import threading

from fcs.advisory import forecast_along_road
from fcs.road import Road
from fcs.zones import zone_range


class LocalGeofences:
    def __init__(self, road: Road | None = None):
        self.road = road or Road.load()
        self.lock = threading.Lock()
        self.collections: dict[str, dict[str, dict]] = {}

    def _col(self, name: str) -> dict[str, dict]:
        return self.collections.setdefault(name, {})

    def batch_put_geofence(self, CollectionName: str, Entries: list[dict]) -> dict:
        with self.lock:
            col = self._col(CollectionName)
            for e in Entries:
                col[e["GeofenceId"]] = {"Geometry": e["Geometry"], "GeofenceProperties": dict(e.get("GeofenceProperties") or {})}
        return {"Successes": [{"GeofenceId": e["GeofenceId"]} for e in Entries], "Errors": []}

    def batch_delete_geofence(self, CollectionName: str, GeofenceIds: list[str]) -> dict:
        with self.lock:
            col = self._col(CollectionName)
            for gid in GeofenceIds:
                col.pop(gid, None)
        return {"Errors": []}

    def list_geofences(self, CollectionName: str, NextToken: str | None = None, **_) -> dict:
        with self.lock:
            entries = [{"GeofenceId": gid, "Status": "ACTIVE", **g} for gid, g in self._col(CollectionName).items()]
        return {"Entries": entries}

    def forecast_geofence_events(self, CollectionName: str, DeviceState: dict, TimeHorizonMinutes: float = 3, **_) -> dict:
        lng, lat = DeviceState["Position"]
        speed = float(DeviceState.get("Speed", 0.0))
        with self.lock:
            fences = dict(self._col(CollectionName))
        zones = {}
        for gid, g in fences.items():
            p = g["GeofenceProperties"]
            lo, hi = zone_range(float(p["km"]), p["dir"])
            zones[gid] = {"dir": p["dir"], "km": float(p["km"]), "km_lo": lo, "km_hi": hi, "vis": int(p["vis"])}
        events = forecast_along_road(zones, self.road.km_near((lng, lat)), speed, horizon_s=float(TimeHorizonMinutes) * 60)
        return {"ForecastedEvents": events, "DistanceUnit": "Kilometers", "SpeedUnit": "KilometersPerHour"}
