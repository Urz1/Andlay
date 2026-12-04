# GTFS Route-Pattern, Shape, Stop, and Operator Integrity Investigation

**Date:** 2026-12-03  
**Scope:** Read-only engineering investigation of the `AddisMap/AddisMapTransit-gtfs` dataset (`main` branch, pushed `2026-11-29T11:30:27Z`) and its operator-specific archives (`et-addisababa-bus-ab.zip`, `et-addisababa-bus-sh.zip`, `et-addisababa-minibus.zip`), evaluated against the `Inclusive Mobility` codebase (`packages/shared/src/schemas.ts`, `packages/shared/src/transit.ts`).  
**Epistemic boundary:** **Parts 1–5** report **verified measurements** computed directly from the inspected GTFS files and repository code. **Parts 6–7** present **engineering evaluations and recommendations**.

---

## Part 1: Route-Pattern Integrity

Inspected files: `routes.txt` (`464` routes), `trips.txt` (`921` trips), and `stop_times.txt` (`9,389` records).

### Summary Statistics
| Metric | Measured Value |
| :--- | :--- |
| Total routes (`routes.txt`) | **464** |
| Total trips (`trips.txt`) | **921** |
| Routes with **1** `direction_id` | **7** |
| Routes with **2** `direction_id`s (`0` and `1`) | **457** |
| Routes with **> 2** `direction_id`s | **0** |
| Routes with missing `direction_id` | **0** |
| Unique `(route_id, direction_id, stop_sequence)` patterns | **921** (1:1 with `trips.txt`) |
| Routes with multiple patterns in the same direction | **0** |
| Routes with 2 directions whose `stop_id` lists are NOT simple reversals | **457 / 457 (100%)** |
| — Of those, exact `stop_name` reversals | **46 / 457 (10.1%)** |
| — Asymmetric stop counts / non-mirror sequences | **411 / 457 (89.9%)** |
| Trips where `first_stop == last_stop` (closed loop) | **0** |
| Trips with repeated `stop_id` inside a single trip | **0** |
| Short-turn / branch variants within same `direction_id` | **0** |
| Trips with `< 2` stops | **1** (`trip_id = 0`, `route_id = 21105336`, Dire Dawa – Addis Ababa, **0** stop_times) |
| Trips with `2` or `3` stops | **24** (e.g., `TX001` dir 0/1: 2 stops; `TX065` dir 1: 2 stops; `Tx Bole 010`: 2 stops) |

### Key Findings & Examples
1. **Every 2-direction route fails a single-`stopIds`-array reversal check:** Across all `457` two-direction routes, `direction_id = 0` and `direction_id = 1` never share the exact reversed `stop_id` sequence (`457 / 457`). Two distinct causes were observed:
   - **Opposite-side platforms (`3,042` occurrences):** Inbound and outbound trips stop at different `stop_id`s that share the same `stop_name` (e.g., `46` routes are exact `stop_name` reversals, but use different `stop_id`s per direction).
   - **Asymmetric stop sequences (`411` routes):** Inbound and outbound directions serve different numbers of stops or different intermediate streets/terminals — for example:
     - `AB097` (`route_id = 10400029`, *Megenegna Terminal ↔ Legedadi Mission*): `15` stops in one direction vs. `25` stops in the other.
     - `AB101` (`route_id = 10400258`, *Megenagna Terminal ↔ Aba Kiros Roundabout*): `6` stops vs. `10` stops.
     - `AB083` (`route_id = 10406491`, *Ayat Chefe Condominium ↔ 6 Kilo*): `17` stops vs. `13` stops.
2. **Single-direction routes (`7` routes):** `21105336` (intercity Dire Dawa, 0 stops), `15845949` (`Tx Bole 014`, 6 stops), `15858958` (`Tx Lafto 002`, 9 stops), `17065220` (`AB053`, 12 stops), `20406759` (`AB141SS`, 5 stops), `20406757` (`Tx 009`, 7 stops), `20406755` (`Tx 010`, 8 stops). A reverse direction cannot be inferred for these.
3. **Suspiciously short or empty trips:** `trip_id = 0` (`route_id = 21105336`) has `0` stop_times; `24` minibus trips have only `2` or `3` stops (likely incomplete OSM tagging rather than true 2-stop express routes).

---

## Part 2: Shape Integrity

Inspected `shapes.txt` (`255,491` points across `921` `shape_id`s) joined to `trips.txt`, `routes.txt`, and `stop_times.txt`.

### Summary Statistics
| Metric | Measured Value |
| :--- | :--- |
| Unique `shape_id`s | **921** (1 per trip / 1 per `(route_id, direction_id, stop_seq)` pattern) |
| Shapes shared by `> 1` trip | **0** |
| Patterns with `> 1` `shape_id` | **0** |
| Shapes per route | `2` shapes for `457` routes; `1` shape for `7` routes |
| Shape points per `shape_id` | Min: **2**, Median: **246**, Max: **4,583** |
| Bad / `(0,0)` / out-of-range shape coordinates | **0 / 255,491** |
| Consecutive exact-duplicate shape points | **0 / 255,491** |
| Consecutive shape jumps `> 1 km` | **43** (Max jump: **3,330.6 m** on `shape_id = 21105336`, Dire Dawa intercity; `0` jumps `> 5 km`) |

### Stop-to-Shape Proximity Mismatches (Critical Finding)
Distance from each of the `9,389` `stop_times` stops to the nearest point on its trip's `shape_id`:
- **Median:** `5.1 m`
- **95th percentile:** `4,442.2 m` (`4.44 km`)
- **Max:** `39,720.7 m` (`39.72 km`)
- **Stops `> 50 m` from shape:** `1,531` (`16.3%`)
- **Stops `> 100 m` from shape:** `1,336` (`14.2%`)
- **Stops `> 500 m` from shape:** `1,226` (`13.1%`), affecting **`133 / 464` routes (`28.7%`)**.

**Root-cause example (`AB060`, `route_id = 16239080`, *Legehar ↔ DebreZeit*):**
- `trip 679` (`dir = 0`, `21` stops from Debre Zeit `8.7420, 38.9919` to Legehar `9.0106, 38.7532`) links to a `314`-point shape starting and ending at `(8.7732, 38.9283)` — leaving Legehar `39.7 km` away from the shape.
- `trip 680` (`dir = 1`, `17` stops) links to a `40`-point shape covering only `(8.7423, 38.9919)` to `(8.7040, 39.0233)`.
- Other heavily affected routes include `Tx Kal 035` (`51` mismatched stops), `AB025` (`49`), `AB081` (`29`), `AB022` (`27`), and `AB110` (`26`).

**Implication:** While `61.3%` of routes (`331 / 464`) have all stops within `500 m` of their shape, **`28.7%` (`133 / 464`) have truncated or partial `OSM2GTFS` shapes** that do not cover the full stop sequence. Shape simplification (e.g., Douglas-Peucker with `~10–15 m` tolerance) is safe for reducing the `8.7 MB` `shapes.txt` payload on intact routes, **provided** stop-to-shape validation flags routes with `> 500 m` gaps so broken polylines are not rendered as complete paths.

---

## Part 3: Stop Identity and Transfer Integrity

Inspected `stops.txt` (`2,312` stops) against `stop_times.txt` and `trips.txt`.

### Summary Statistics
| Metric | Measured Value |
| :--- | :--- |
| Total `stop_id`s | **2,312** (`0` unused stops) |
| Unique `stop_name`s | **867** |
| `stop_name`s shared by `> 1` `stop_id` | **557 names** covering **2,002 `stop_id`s** (e.g., `Mexico`: 39, `Megenagna`: 36, `Piassa Arada`: 26, `Ayer Tena`: 21) |
| Rounded 5-decimal coordinates (`~1.1 m`) shared by `> 1` `stop_id` | **44 coordinate pairs** covering **88 `stop_id`s** |
| `stop_id`s reused across `>= 2` distinct routes | **1,605 / 2,312 (`69.4%`)** |
| Opposite-direction same-`stop_name` pairs using different `stop_id`s on the same route | **3,042 occurrences** |
| Distinct stop pairs within `<= 200 m` | **5,531 pairs** (`<= 50 m`: `1,796`; `<= 100 m`: `3,041`) |
| — Same `stop_name` within `200 m` | **2,962 pairs** |
| — Different `stop_name` within `200 m` | **2,569 pairs** |

### Transfer Integrity & Examples
1. **Shared `stop_id` transfers (`1,605` stops):** `69.4%` of stops are directly served by `2+` routes, enabling exact-`stop_id` transfer edges without any spatial guessing.
2. **Same-name opposite-side / bay pairs (`<= 200 m`):**
   - `node/10672522047` (*Holeta*, 2 routes) ↔ `node/11543153095` (*Holeta*, 1 route): **`0.0 m`** apart.
   - `node/11412604057` (*Tabelew*, 1 route) ↔ `node/7041052914` (*Tabelew*, 3 routes): **`0.1 m`** apart.
   - `node/11037676745` (*Aleltu*, 3 routes) ↔ `node/11037676746` (*Aleltu*, 3 routes): **`0.2 m`** apart.
3. **Different-name hub pairs (`<= 200 m`):**
   - `node/11403178494` (*Lamberet*, 4 routes) ↔ `node/7110438110` (*Lamberet (Queens)*, 8 routes): **`15.3 m`** apart.
   - `node/10911242345` (*Mexico Shebelle Hotel*, 7 routes) ↔ `node/7084932747` (*Mexico*, 3 routes): **`15.3 m`** apart.
   - `node/10781844863` (*Megenagna (Marathon Motors)*, 2 routes) ↔ `node/10931850027` (*Megenagna*, 5 routes): **`15.7 m`** apart.
4. **Safety & Accessibility Warning:** `200 m` Euclidean/Haversine proximity **cannot** establish a safe or accessible transfer. `stops.txt` has `0` curb-ramp, crosswalk, median-barrier, elevation, or `pathways.txt` data. A `15 m` distance across a fenced arterial highway (e.g., Addis ring road / LRT corridor) may be impassable for wheelchair users or blind riders without an audited pedestrian crossing. Any proximity-derived transfer **must** be marked `accessible: 'unaudited'`.

---

## Part 4: Operator and Transport-Mode Integrity

Cross-referenced the combined `routes.txt` (`464` routes) against the three separate operator archives from `AddisMap/AddisMapTransit-gtfs`:
- `et-addisababa-bus-ab.zip` (Anbessa): **125** routes (`0` overlap with SH or MB)
- `et-addisababa-bus-sh.zip` (Sheger): **72** routes (`0` overlap with AB or MB)
- `et-addisababa-minibus.zip` (Minibus): **263** routes (`0` overlap with AB or SH)
- Combined routes NOT in those 3 zips: **4** routes:
  1. `5697658` (`E-W`, `route_type = 0`, *Ayat ↔ Tor Hailoch (Light Rail)*) — **Light Rail**
  2. `5697659` (`S-N`, `route_type = 0`, *Menelik II Square ↔ Kality (Light Rail)*) — **Light Rail**
  3. `21105336` (`""`, `route_type = 3`, *Dirree Dhawaa - Finfinnee / Dire Dawa - Addis Ababa*) — **Intercity bus** (0 stops, out-of-bounds shape)
  4. `20406759` (`AB141SS`, `route_type = 3`, *Kality Total ↔ Gelan*) — **Ambiguous / Anbessa-prefixed** route omitted from `et-addisababa-bus-ab.zip`

### Prefix Reliability Measurement
- **Anbessa (`et-addisababa-bus-ab.zip`):** `125 / 125` (`100%`) have `AB*` prefix (`AB001`–`AB141`).
- **Sheger (`et-addisababa-bus-sh.zip`):** **`26 / 72` (`36.1%`) do NOT have an `SH*` prefix** — they use corridor codes like `A10`, `D26`, `A24`, `C15`, `C14`, `A08`, `C31`, `B37`, `B19`, `A09`. **Prefix-based classification (`SH*`) fails on 36% of Sheger routes.**
- **Minibus (`et-addisababa-minibus.zip`):** `259 / 263` (`98.5%`) use `Tx*` / `TX*`, while `4` routes use `La*` (2), `Ko*` (1), `LK*` (1).
- **Recommended classification rule:** Classify operators by **membership in the operator-specific GTFS archives** (`ab`, `sh`, `minibus`) + `route_type = 0` for Light Rail, filter out `21105336` (intercity/0-stop), and mark `20406759` (`AB141SS`) as `Anbessa (inferred from prefix, unverified in AB archive)`.

---

## Part 5: GTFS Validation

No standalone `gtfs-validator` binary was installed on `PATH`; equivalent structural checks were executed against `AddisMapTransit-gtfs/main`:

### Formal GTFS Structural Checks
| Check | Result |
| :--- | :--- |
| Duplicate primary keys (`route_id`, `stop_id`, `trip_id`, `service_id`, `(trip_id, stop_sequence)`, `(shape_id, shape_pt_sequence)`) | **0 errors** |
| Invalid foreign keys (`trip->route`, `trip->service`, `stop_time->trip`, `stop_time->stop`, `freq->trip`) | **0 errors** |
| Non-positive or non-increasing `stop_sequence` | **0 errors** |
| Invalid coordinates (`lat`/`lon` out of WGS-84 range or `(0,0)`) | **0 errors** |
| Invalid `route_type` (outside GTFS spec `0..7, 11, 12`) | **0 errors** (`462` type `3`, `2` type `0`) |
| Invalid time format or non-monotonic `arrival_time` / `departure_time` | **0 errors** |
| Missing required `routes.txt` names (`short` and `long` both empty) | **0 errors** |
| Unused `shape_id`s in `shapes.txt` | **0** |

### Quality Concerns Undetected by Formal Key/Schema Checks
1. **1 empty trip (`< 2` stops):** `trip_id = 0` (`route_id = 21105336`, Dire Dawa intercity) has `0` `stop_times`.
2. **133 routes (`28.7%`) with stop-to-shape gaps `> 500 m`** (up to `39.7 km` on `AB060`).
3. **33 out-of-bounds stops** outside Addis Ababa (`lat 8.7–9.3`, `lon 38.5–39.1`), plus intercity Dire Dawa shape points (`lon 40.31`).
4. **Synthetic schedules:** `920 / 921` trips start at `06:00:00`; `914 / 921` frequency entries use `1200 s` (`20 min`) or `3000 s` (`50 min`) defaults (`exact_times = 0`).
5. **Single `calendar.txt` rule** (`20191201`–`20991231`, all 7 days) and single `agency_id = AA`.

---

## Part 6: Internal Data Representation Comparison

In [packages/shared/src/schemas.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/schemas.ts), `TransitRouteSchema` currently stores one `stopIds: string[]` per route, and [packages/shared/src/transit.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/transit.ts) matches trips along that single array.

| Criterion | A. One `stopIds[]` per route (Current) | B. Route with `patterns[]` (direction + ordered `stopIds[]` + optional `polyline`) *(Recommended)* | C. Normalized GTFS-like (`routes`, `trips`, `stop_times`, `shapes` separate) |
| :--- | :--- | :--- | :--- |
| **Correctness** | **Broken** for all `457` 2-dir routes (`stop_id`s differ by direction; `411` have asymmetric stop counts). | **Correct** for all `921` GTFS patterns (`1:1` with `trips.txt`). | **Correct**, but carries unused synthetic `stop_times` timestamps and `calendar`. |
| **Complexity** | Low, but wrong topology. | **Low–Medium** — small additive extension to `TransitRouteSchema`. | **High** — requires multi-table joins in `transit.ts`, API, Mobile, and Admin. |
| **Offline performance** | Fast. | **Fast** — single JSON `CityPack` in `AsyncStorage`, `O(patterns)` lookup. | Slower — requires rebuilding join indexes on mobile startup. |
| **Storage size** | Smallest. | **Compact** (~1–2 MB with simplified polylines; ~0.5 MB without polylines). | Large if raw `stop_times` + `shapes` are kept. |
| **Accessibility integration** | Native (`StopAccessibilitySchema` + `provenance`). | **Native** — stop-level audits & `unaudited` markers remain unchanged. | Requires joining accessibility overlay across normalized tables. |
| **Screen/API compatibility** | Current baseline. | **Backward-compatible** if `route.stopIds` remains as primary/direction-0 fallback or `patterns` is optional. | **Breaking** across `RoutesScreen`, `VoiceAssistantScreen`, `OnboardTrackerScreen`, `api`. |
| **9-day hackathon fit** | Fails topology accuracy. | **Optimal** — ~1 day to implement without breaking existing flows. | Too invasive for a 9-day deadline. |

**Recommendation:** **Option B (Route with `patterns[]`)**. Because every trip in `AddisMapTransit-gtfs` is already 1:1 with a unique `(route_id, direction_id, stop_sequence)` pattern (`921` trips = `921` patterns, `0` multi-pattern-per-direction variants), a `RoutePattern` array (`directionId`, `headsign`, `stopIds`, optional simplified `polyline`, `shapeQualityWarning?`) captures **100% of the real network topology** without the overhead of Option C.

---

## Part 7: Final Engineering Decision

1. **Suitable for route visualization?** **Partially.** `331 / 464` routes (`71.3%`) have shapes within `500 m` of all their stops; **`133 / 464` (`28.7%`) have broken/truncated shapes** (`> 500 m` gaps, up to `39.7 km`) and must either fall back to stop-to-stop straight segments or carry a shape-incomplete warning.
2. **Suitable for basic route topology?** **Yes** (after excluding `route_id = 21105336` with `0` stops and `33` out-of-bounds stops). All `463` Addis routes have valid `stop_sequence`s and `0` orphan stop references.
3. **Supports reliable transfer discovery?** **Partially.** `1,605 / 2,312` stops (`69.4%`) are shared directly across multiple routes (reliable topological transfers). The `5,531` proximity pairs within `200 m` are **candidate** transfers only—because `stops.txt` lacks pedestrian crossing, barrier, and accessibility data, proximity transfers must be explicitly marked `accessible: 'unaudited'`.
4. **Is the current `stopIds` representation sufficient?** **No.** All `457` two-direction routes use distinct `stop_id`s per direction (`3,042` opposite-side same-name pairs) and `411` have asymmetric stop counts. A single `stopIds[]` drops or corrupts reverse-direction routing.
5. **Minimum additional data structures required:**
   - `RoutePatternSchema` (`directionId: '0' | '1'`, `headsign?`, `stopIds: string[]`, optional simplified `polyline?: [number, number][]`, `shapeVerified?: boolean`).
   - Optional `TransferEdgeSchema` (`fromStopId`, `toStopId`, `distanceMeters`, `type: 'shared_stop' | 'proximity_unaudited'`, `accessible: boolean | 'unaudited'`).
   - `operator` classification derived from the 3 operator GTFS archives (`Anbessa`, `Sheger`, `Minibus`) + `LRT` (`route_type = 0`), not prefix heuristics.
6. **Highest-risk data-quality problems:**
   - `133 / 464` routes (`28.7%`) with stop-to-shape mismatches `> 500 m` (max `39.7 km` on `AB060`).
   - `0 / 2,312` stops with accessibility metadata (`wheelchair_boarding` absent).
   - Synthetic timetables (`06:00:00` starts) and default headways (`20`/`50` min) that must never be presented as real schedules.
   - `26 / 72` (`36.1%`) Sheger routes lacking `SH*` prefixes.
   - Intercity route `21105336` (0 stops) and `33` out-of-bounds stops leaking into the combined Addis feed.
7. **Smallest implementation to demonstrate a real route network honestly:**
   - Compile a cleaned Addis Ababa `CityPack` (excluding `21105336` and out-of-bounds stops, classifying operators via the 3 operator zips + LRT, simplifying valid shapes, and merging `data/addis-corridor-template.csv` audits non-destructively).
   - Add `patterns[]` on `TransitRouteSchema` and `findNearbyStops` + 1-transfer `planAccessibleTrip` in [packages/shared/src/transit.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/transit.ts).
   - Label all GTFS-derived ETAs as `scheduled_estimate` / `simulated` and all un-audited stops and proximity transfers as `unaudited` in Mobile and Admin.
