# UX review: control room, driver screen, story page

18 Dec 2026. What the research says, what was wrong in our UI, and what we changed.

## Sources

- FHWA, *Freeway Management and Operations Handbook*, ch. 14 (TMC displays): https://ops.fhwa.dot.gov/freewaymgmt/publications/frwy_mgmt_handbook/chapter14_02.htm
- FHWA, *Preliminary Human Factors Guidelines for Traffic Management Centers*: https://rosap.ntl.bts.gov/view/dot/2661/dot_2661_DS1.pdf
- FHWA, *TMC Performance Dashboards* (2021): https://ops.fhwa.dot.gov/publications/fhwahop20032/fhwa20032.pdf
- EEMUA 201, control room design (summary paper): https://www.icheme.org/media/19390/hazards-29-paper-10.pdf
- ABB, *Operator workplace and process graphics, best practice*: library.e.abb.com (3BSE068129)
- UK HSE, control room design: https://www.hse.gov.uk/comah/sragtech/techmeascontrol.htm
- Cross-domain guidelines for control-room visualisation (Univ. Siegen, 2025): https://ubi29.informatik.uni-siegen.de/usi/pdf/ubi_muc25b.pdf
- Esri, *Effective dashboards*: https://doc.arcgis.com/en/dashboards/12.2/reference/author-effective-dashboards.htm

## What the research agrees on

1. **Fixed zones, no overlap.** Keep a main area for the map and a separate, safe area for alarms that nothing covers (ABB, EEMUA).
2. **Critical information top-left**, where the eye starts its scan (ABB).
3. **Three to five decision numbers**, each shown against a threshold or a trend, not bare (EEMUA, Siegen #7–8).
4. **Neutral dark map, colour reserved for meaning.** Red only for danger, few colours overall, no decoration (FHWA, EEMUA, Siegen #1).
5. **Alarms are not colour alone.** Add a word and a shape, so colour-blind operators still see them (HSE).
6. **Every alarm says what, where, how bad and what to do next**, with one click to act (HSE, Interface Lab, Augur).
7. **One slow attention cue** for a new critical alarm, under 2 Hz, used sparingly (FHWA).
8. **An event log with times**, for diagnosis (HSE).
9. **Phones are alert-first**: status, key numbers, then the list; don't shrink the desktop (Interface Lab).
10. **Simple is best**: show only what the task needs (FHWA dashboards).

## What was wrong

| Where | Problem | Rule |
|---|---|---|
| Control room | Every panel floated over the map, so the map was half hidden and panels covered each other on small screens | 1 |
| Control room | The danger zone showed up as a banner over the map, separate from the zone list and the log | 1, 6 |
| Control room | Numbers stood alone: no thresholds, no trend | 3 |
| Control room | Map colours had no legend | 4, 5 |
| Control room | Demo controls sat above the alerts, although they are for the presenter, not the operator | 2, 10 |
| Control room | Events had no times | 8 |
| Driver screen | No sign of whether the screen is connected, so a quiet screen could mean "clear" or "broken" | 6 |
| Driver screen | The advised speed was shown without the driver's own speed beside it | 3 |
| All pages | Each page had its own nav with different links and no "you are here" | consistency |
| Story | The only way to the explanation was five screens of pinned scrolling | 10 |

## What changed

**Control room**, now in fixed zones that never overlap:

1. **Header**: name, live status, scenario clock and the shared page nav.
2. **Status band** with four numbers: danger zones (word, icon and colour), visibility with a bar and the 50 m dense-fog mark, cars stopped with the queue position, and mean speed to Noida with a two-minute trend against the 30 km/h danger line.
3. **Map** with nothing on top except a legend and two buttons: *Whole road* and *Follow test driver*.
4. **Alert rail**: alerts first, worst first, at most five. Each says DANGER in words, the stretch, the speed, the visibility and its time, and has *Show on map*. The newest alert gets a red edge and two slow pulses (none under reduced motion). Then what the test driver hears (the quote plus advised speed, actual speed, distance and km), then a timestamped event log.
5. **Bottom bar**: demo controls (start, pause, reset, fog, speed, voice) and the AWS pipeline lighting up stage by stage.

On phones and tablets it becomes one scrolling column: header, numbers, map, alerts and the rest.

**Driver screen**: a live or not-connected indicator, the driver's own speed beside the advised speed, bigger language buttons, and the shared nav before the drive starts. Once the drive starts the nav goes away, so nothing distracts the driver.

**Story page**: the shared nav, and a *Skip the drive* link from the hero to the explanation.

The feed, map layers and control API are unchanged. This is a visual layer only.
