#!/usr/bin/env bash
# Proves every risky service works in ap-south-1 and cleans up after itself. Prints PASS/FAIL per line.
# Usage (repo root): bash scripts/smoke.sh
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/win-env.sh"
REGION="${AWS_REGION:-ap-south-1}"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"; aws location delete-geofence-collection --collection-name fcs-smoke --region "$REGION" >/dev/null 2>&1' EXIT
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1  ($2)"; FAILED=1; }
FAILED=0

# 1. Geofence + ForecastGeofenceEvents: a 200 m circle, a device 1 km away at 60 km/h, 3-minute horizon.
if aws location create-geofence-collection --collection-name fcs-smoke --region "$REGION" >/dev/null 2>"$TMP/e" \
  && aws location put-geofence --collection-name fcs-smoke --geofence-id zone --region "$REGION" \
       --geometry '{"Circle":{"Center":[77.95,27.35],"Radius":200}}' >/dev/null 2>"$TMP/e"; then
  N="$(aws location forecast-geofence-events --collection-name fcs-smoke --region "$REGION" \
        --device-state '{"Position":[77.95,27.359],"Speed":60}' --time-horizon-minutes 3 --speed-unit KilometersPerHour \
        --query "length(ForecastedEvents[?EventType=='ENTER'])" --output text 2>"$TMP/e")"
  [[ "$N" == "1" ]] && pass "Location geofence + ForecastGeofenceEvents" || fail "Location geofence + ForecastGeofenceEvents" "got '${N}' ENTER events: $(head -c 200 "$TMP/e")"
else
  fail "Location geofence collection" "$(head -c 200 "$TMP/e")"
fi
aws location delete-geofence-collection --collection-name fcs-smoke --region "$REGION" >/dev/null 2>&1

# 2. Routes v2: Greater Noida to Agra by car.
R="$(aws geo-routes calculate-routes --origin 77.5263 28.4573 --destination 78.1030 27.2230 --travel-mode Car \
      --region "$REGION" --query 'length(Routes)' --output text 2>"$TMP/e")"
[[ "$R" =~ ^[1-9] ]] && pass "Location Routes v2" || fail "Location Routes v2" "$(head -c 200 "$TMP/e")"

# 3. Polly neural Kajal, Hindi.
if aws polly synthesize-speech --engine neural --voice-id Kajal --language-code hi-IN --output-format mp3 \
     --text "कोहरे में आगे दुर्घटना" --region "$REGION" "$TMP/k.mp3" >/dev/null 2>"$TMP/e" \
   && [[ "$(wc -c < "$TMP/k.mp3")" -gt 1024 ]]; then pass "Polly neural Kajal hi-IN"; else fail "Polly neural Kajal hi-IN" "$(head -c 200 "$TMP/e")"; fi

# 4. AppSync Events (list-apis lists Event APIs; GraphQL APIs are list-graphql-apis).
aws appsync list-apis --region "$REGION" >/dev/null 2>"$TMP/e" && pass "AppSync Events" || fail "AppSync Events" "$(head -c 200 "$TMP/e")"

# 5. Managed Flink (stretch goal only).
aws kinesisanalyticsv2 list-applications --region "$REGION" >/dev/null 2>"$TMP/e" && pass "Managed Flink API" || fail "Managed Flink API" "$(head -c 200 "$TMP/e")"

exit "$FAILED"
