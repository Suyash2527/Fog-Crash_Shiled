# Research: why fog crashes, and why our numbers

Checked 17 December 2026. Sources are linked under each section.

## 1. The problem in numbers

| Year | Crashes in fog or mist | Deaths | Deaths per 100 fog crashes | Deaths per 100 crashes, all weather |
| --- | --- | --- | --- | --- |
| 2023 | 34,266 | 14,617 | 42.7 | 36.0 |
| 2024 | 33,955 | 15,115 | 44.5 | 36.3 |
| 2025 | 37,513 | 17,015 | **45.4** | 36.7 |

- In 2025, fog and mist caused 7.4% of India's road crashes but **9.2% of road deaths** (17,015 of 184,769).
- Fog crashes are about **24% deadlier** than the average crash (45.4 against 36.7 deaths per 100).
- Fog deaths rose 12.6% from 2024 to 2025.

Source: MoRTH, *Road Accidents in India 2025*, Table 3.8 (published December 2026), and the 2024 and 2023 editions of the same report.

## 2. The Yamuna Expressway

- **Fog pile-up on 16 December 2025, near Mathura.** At about 4 am, a pile-up of 11 to 15 vehicles (8 of them buses) at **milestone 127** killed 13 to 17 people and injured 89. Near-zero visibility caused it. **Our demo scenario is set at km 127 for this reason.**
- **Earlier fog crashes.** In November 2024, a truck and a bus collided in fog near Tappal, killing 5.
- **Long-run toll.** From 2012 to 2023 the expressway saw 7,625 crashes, 1,320 deaths and 11,168 injuries (RTI data).
- **What is missing.** Reporting after the 2025 crash found the expressway "lacks variable speed limits, fog sensors, and early-warning systems". The resulting pattern is vehicles "hurtling into stationary traffic before drivers even realise what's ahead". This is exactly the gap Fog Crash Shield fills.
- **The response so far is a blanket speed cut.** From 25 November 2026 to 15 February 2027, the limit is 75 km/h for cars and 60 km/h for heavy vehicles, down from 100 and 80. It applies all day and in every place, whether or not there is fog or a crash ahead.

Sources:
- [Indian Express, 17 Dec 2025](https://indianexpress.com/article/cities/lucknow/17-dead-yamuna-expressway-pileup-up-steps-prevent-repeat-10425286)
- [Open magazine, 17 Dec 2025 (RTI data)](https://openthemagazine.com/india/why-the-yamuna-expressway-keeps-turning-deadly-and-what-the-data-reveals)
- [Hindustan Times, 24 Nov 2026](https://www.hindustantimes.com/cities/lucknow-news/fog-alert-yamuna-e-way-speed-limit-cut-to-75-kmph-101795531055312.html)
- [NDTV, 15 Dec 2026](https://www.ndtv.com/noida-news/speed-limits-reduced-on-noida-expressways-due-to-fog-12464991)

**What makes our approach different:** a fixed limit cannot tell drivers that traffic 2 km ahead has stopped. Fog Crash Shield detects the stopped traffic within 10 seconds. It then warns each approaching driver with the exact distance and a speed they can actually stop from.

## 3. Detection thresholds (backend/fcs/config.py)

| Setting | Value | Why |
| --- | --- | --- |
| Segment length | 500 m | Short enough to place the queue within a few hundred metres. Long enough that one segment usually holds several vehicles. |
| Window | 10 s | Kinesis tumbling window. Fast enough that a driver at 75 km/h covers only about 200 m before the zone appears. |
| Open a zone | Average under 30 km/h **and** more than 40% below the previous 60 s | The first rule ignores slow but moving traffic. The second ignores roads that are always slow. An empty history counts as 80 km/h of free flow, so a sudden stop in a new segment is still caught. |
| Clear a zone | Above 50 km/h for 30 s, or the segment is empty | Hysteresis between 30 and 50 km/h stops zones flickering on and off. |
| Zone extent | 1.5 km upstream of the stop, 200 m past it | The upstream reach covers the queue as it grows. |
| Look-ahead | 3 min at 80 km/h or more (about 4 km) | The warning stays on while the driver slows down. Without it, the forecast reach shrinks with speed and the warning flapped on and off in testing. |

**Measured in the local simulation (seeds 7, 1, 2, 3):**
- The truck stops at t = 180 s. The first zone opens at **t = 190 s**, which is one window later.
- The test driver hears its first warning at **2.5 km**.
- The driver coasts down to the advised 20 km/h before reaching the zone edge.
- Every zone clears again once the truck moves off.

## 4. Safe speed in fog

Formula: `v = μg(−t + √(t² + 2d/(μg)))`. This is the speed from which a driver can stop within the distance `d` they can see.

| Visibility | Our setting (t = 1.5 s, μ = 0.40) | IRC design values (t = 2.5 s, μ = 0.35) |
| --- | --- | --- |
| 20 m | 29 km/h | 21 km/h |
| 40 m | 46 km/h | 36 km/h |
| 50 m (IMD "very dense fog") | 53 km/h | 43 km/h |
| 80 m | 71 km/h | 59 km/h |
| 100 m | 82 km/h | 68 km/h |
| 200 m (IMD "dense fog" limit) | 123 km/h | 106 km/h |

- **IRC values.** IRC:66 and IRC:73-2023 use a 2.5 s perception-reaction time, which covers more than 90% of drivers. They use a friction coefficient of 0.35 to 0.40. These are design values meant to cover drivers who are surprised by a hazard.
- **Why our 1.5 s is defensible.** Our driver has already been warned and told the distance. FHWA gives 0.75 to 1.5 s as the normal range for an alert driver.
- **Either way, the zone rule decides.** In the demo, the advised speed is the lower of the stopping speed and the zone's traffic speed, and never below 20 km/h. Both columns therefore give the same "slow to 20" when the zone holds stopped traffic.
- **Open choice.** For a more conservative product, set `REACTION_S = 2.5` and `FRICTION = 0.35`. Even at 40 m of visibility, both columns sit far below the 75 km/h winter limit. That gap shows how unsafe a fixed limit is in very dense fog.

Sources:
- [IRC:66-1976](https://law.resource.org/pub/in/bis/irc/irc.gov.in.066.1976.pdf)
- [IRC:73-2023, section 5.3](https://law.resource.org/pub/in/bis/irc/irc.gov.in.131.2022.pdf)
- [FHWA Speed Concepts, chapter 4](https://highways.fhwa.dot.gov/safety/speed-management/speed-concepts-informational-guide/chapter-4-engineering-and-technical)
- IMD fog categories as quoted by [Cars24](https://www.cars24.com/article/driving-in-fog-guide/)

## 5. Known limits of the MVP

- **Road line.** It is an offline trace, about 153 km long; the real road is 165 km. Rebuild it from Amazon Location Routes on deploy day with `scripts/build_road.py`.
- **Simulated traffic only.** In a real rollout, positions would come from fleet GPS, FASTag gantries or navigation apps.
- **Driver speed.** The simulated driver cruises at 90 km/h, which is above this winter's 75 km/h limit. It is kept at 90 to show a speeding driver being slowed down.
- **Hindi voice.** Hindi uses Polly Kajal (neural) on AWS. Locally, it depends on the browser having a Hindi voice installed.
