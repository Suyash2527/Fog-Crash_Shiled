"""What to tell the driver: pick the relevant forecast, compute the advised speed, word it in
English or Hindi, and decide whether to speak."""
from __future__ import annotations

from dataclasses import asdict, dataclass

from fcs import config
from fcs.safe_speed import advised_speed_kmh

REPEAT_AFTER_S = 10
REPEAT_MARGIN_KMH = 5
HORIZON_S = 180


@dataclass
class Advisory:
    zone_id: str
    distance_m: int
    eta_s: int
    advised_kmh: int
    current_kmh: int
    lang: str
    text: str
    inside: bool

    def to_dict(self) -> dict:
        return asdict(self)


def is_behind(props: dict, driver_dir: str, driver_km: float, slack_km: float = 0.1) -> bool:
    """True when the zone is already behind the driver. N traffic runs towards lower km, S towards
    higher km; the zone reaches 200 m past the stop (see zones.zone_range)."""
    try:
        km = float(props["km"])
    except (KeyError, TypeError, ValueError):
        return False
    if driver_dir == "N":
        return driver_km < km - 0.2 - slack_km
    return driver_km > km + 0.2 + slack_km


def pick_forecast(events: list[dict], driver_dir: str, driver_km: float | None = None) -> dict | None:
    """Keep ENTER events (and IDLE events inside the zone) on the driver's own carriageway and not
    behind the driver; return the nearest. ForecastGeofenceEvents ignores heading, so zones on the
    other carriageway, and zones the driver has already passed, must be dropped here."""
    keep = []
    for e in events or []:
        props = e.get("GeofenceProperties") or {}
        if props.get("dir") != driver_dir:
            continue
        if driver_km is not None and not e.get("IsDeviceInGeofence") and is_behind(props, driver_dir, driver_km):
            continue
        if e.get("EventType") == "ENTER" or (e.get("EventType") == "IDLE" and e.get("IsDeviceInGeofence")):
            keep.append(e)
    return min(keep, key=lambda e: float(e.get("NearestDistance", 0.0)), default=None)


def round_distance(distance_m: float) -> int:
    return int(round(distance_m / 100.0)) * 100


def advisory_text(distance_m: int, advised_kmh: int, lang: str) -> str:
    d = round_distance(distance_m)
    if lang == "hi":
        if d <= 0:
            return f"आप कोहरे में हादसे के क्षेत्र में हैं। रफ़्तार {advised_kmh} करें।"
        return f"आगे {d} मीटर पर कोहरे में हादसा। रफ़्तार {advised_kmh} करें।"
    if d <= 0:
        return f"You are in a fog crash zone. Slow to {advised_kmh}."
    return f"Fog crash ahead in {d} metres. Slow to {advised_kmh}."


def should_speak(
    last_spoken_at: float | None,
    zone_id: str,
    last_zone_id: str | None,
    current_kmh: float,
    advised_kmh: int,
    now: float,
) -> bool:
    """Speak once per new zone; repeat only if 10 s have passed and the driver is still more than
    5 km/h over the advised speed."""
    if last_spoken_at is None or zone_id != last_zone_id:
        return True
    return now - last_spoken_at >= REPEAT_AFTER_S and current_kmh > advised_kmh + REPEAT_MARGIN_KMH


def build_advisory(forecast: dict, current_kmh: float, zone_speed_kmh: float, lang: str) -> Advisory:
    props = forecast.get("GeofenceProperties") or {}
    vis = float(props.get("vis", config.CLEAR_VISIBILITY_M))
    inside = bool(forecast.get("IsDeviceInGeofence")) or forecast.get("EventType") == "IDLE"
    distance_m = 0 if inside else int(float(forecast.get("NearestDistance", 0.0)) * 1000)
    advised = advised_speed_kmh(vis, zone_speed_kmh)
    v_ms = max(current_kmh, 1.0) / 3.6
    return Advisory(
        zone_id=str(forecast.get("GeofenceId")),
        distance_m=distance_m,
        eta_s=int(distance_m / v_ms),
        advised_kmh=advised,
        current_kmh=int(round(current_kmh)),
        lang=lang,
        text=advisory_text(distance_m, advised, lang),
        inside=inside,
    )


def forecast_along_road(zones: dict[str, dict], driver_km: float, speed_kmh: float, horizon_s: float = HORIZON_S) -> list[dict]:
    """Local stand-in for Location ForecastGeofenceEvents, in the same response shape.

    `zones` maps zone id -> {"dir", "km_lo", "km_hi", "km", "vis"}. Like the real API it ignores
    heading, so zones on the other carriageway are forecast too (pick_forecast drops them).
    Distance is measured along the road from the driver's km to the nearest zone edge."""
    reach_km = max(speed_kmh, config.LOOKAHEAD_KMH) / 3.6 * horizon_s / 1000
    out = []
    for zid, z in zones.items():
        lo, hi = float(z["km_lo"]), float(z["km_hi"])
        props = {"dir": z["dir"], "km": f"{float(z['km']):.1f}", "vis": str(int(z["vis"]))}
        if lo <= driver_km <= hi:
            out.append({"GeofenceId": zid, "EventType": "IDLE", "IsDeviceInGeofence": True, "NearestDistance": 0.0, "GeofenceProperties": props})
            continue
        dist_km = lo - driver_km if driver_km < lo else driver_km - hi
        if dist_km <= reach_km:
            out.append({
                "GeofenceId": zid, "EventType": "ENTER", "IsDeviceInGeofence": False,
                "NearestDistance": round(dist_km, 4), "GeofenceProperties": props,
                "ForecastedBreachTime": None,
            })
    return out
