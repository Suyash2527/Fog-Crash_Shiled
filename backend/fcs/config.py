"""Every tunable number for Fog Crash Shield lives here (see docs/PLAN.md, Global constraints)."""

REGION = "ap-south-1"

# Road geometry
CARRIAGEWAY_OFFSET_M = 8.0  # each carriageway sits 8 m to its own left of the centre line
LANES_PER_DIRECTION = 3

# Scenario (from the design doc)
N_CARS = 50
N_NORTH = 35  # Agra -> Noida, dir "N", drives towards lower km
N_SOUTH = 15  # Noida -> Agra, dir "S", drives towards higher km
CAR_SPEED_KMH = (80.0, 100.0)
HEAVY_SPEED_KMH = (60.0, 80.0)  # buses and trucks
FOG_KM = (120.0, 135.0)
FOG_VISIBILITY_M = 40
CLEAR_VISIBILITY_M = 1000
TRIGGER_KM = 127.0
TRIGGER_DIR = "N"
TRIGGER_AT_S = 180.0
TRIGGER_STOP_S = 240.0
TRIGGER_BRAKE_MS2 = 8.0
DRIVER_SPEED_KMH = 90.0
DRIVER_ACCEL_MS2 = 3.0
DRIVER_START_BEHIND_KM = 5.0  # driver starts this far upstream of the trigger truck

# Car following
FOLLOW_GAP_S = 2.0
MIN_GAP_M = 7.0
MAX_BRAKE_MS2 = 6.0
MAX_ACCEL_MS2 = 1.5

# Simulator runtime
SIM_MAX_SIM_S = 600
SIM_MAX_WALL_S = 840

# Detection rule (Phase 2)
SEGMENT_KM = 0.5
WINDOW_S = 10
HAZARD_MAX_KMH = 30.0
HAZARD_DROP_FRACTION = 0.40
HISTORY_S = 60
FREE_FLOW_KMH = 80.0  # assumed previous average for a segment with no recent traffic (an empty road flows freely)
CLEAR_MIN_KMH = 50.0
CLEAR_HOLD_S = 30

# Safe speed (Phase 3)
REACTION_S = 1.5
FRICTION = 0.4
G = 9.81
MIN_ADVISED_KMH = 20

# AppSync Events
EVENTS_NAMESPACE = "fcs"
EVENTS_MAX_PER_REQUEST = 5
CH_CARS = "/fcs/cars"
CH_HAZARDS = "/fcs/hazards"
CH_DRIVER = "/fcs/driver"
CH_PIPELINE = "/fcs/pipeline"

# Look-ahead: forecast as if driving at this speed, so a warning does not vanish while the driver
# slows down (80 km/h x 3 min = 4 km ahead).
LOOKAHEAD_KMH = 80.0
# How the simulated driver follows advice: a gentle coast-down that reaches the advised speed at
# the zone edge (0.5 m/s^2 starts about 1 km out from 90 km/h).
DRIVER_COMPLY_DECEL_MS2 = 0.5
