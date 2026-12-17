"""The driver warning step, shared by the driver Lambda and the local simulator.

Given the forecast events for the driver's car (from Location ForecastGeofenceEvents, or the
local stand-in), decide what the driver screen shows, whether to speak, and the speed the
simulated driver car should slow to."""
from __future__ import annotations

from dataclasses import dataclass, field

from fcs.advisory import build_advisory, pick_forecast, should_speak
from fcs.models import CarPosition


@dataclass
class DriverState:
    last_spoken_at: float | None = None
    last_zone_id: str | None = None
    lang: str = "en"
    extra: dict = field(default_factory=dict)

    def to_item(self) -> dict:
        return {"last_spoken_at": self.last_spoken_at, "last_zone_id": self.last_zone_id, "lang": self.lang}

    @classmethod
    def from_item(cls, item: dict | None) -> "DriverState":
        item = item or {}
        ls = item.get("last_spoken_at")
        return cls(None if ls is None else float(ls), item.get("last_zone_id"), item.get("lang") or "en")


def decide(
    events: list[dict],
    driver: CarPosition,
    zone_speeds: dict[str, float],
    state: DriverState,
    now: float,
) -> tuple[dict, DriverState, int | None]:
    """Returns (message for /fcs/driver, new state, advised speed for the car or None)."""
    forecast = pick_forecast(events, driver.dir, driver.km)
    if forecast is None:
        msg = {"type": "clear", "ts": now, "current_kmh": int(round(driver.speed_kmh)), "km": driver.km,
               "visibility_m": driver.visibility_m}
        return msg, DriverState(None, None, state.lang), None
    zone_id = str(forecast.get("GeofenceId"))
    adv = build_advisory(forecast, driver.speed_kmh, zone_speeds.get(zone_id, 0.0), state.lang)
    # Entering the zone counts as a new event, so "You are in a fog crash zone" is said once.
    zone_key = f"{zone_id}#in" if adv.inside else zone_id
    speak = should_speak(state.last_spoken_at, zone_key, state.last_zone_id, driver.speed_kmh, adv.advised_kmh, now)
    new_state = DriverState(now if speak else state.last_spoken_at, zone_key, state.lang)
    msg = {"type": "advisory", "ts": now, "speak": speak, "km": driver.km, "visibility_m": driver.visibility_m,
           **adv.to_dict()}
    return msg, new_state, adv.advised_kmh
