# Feasibility Study & Cost Model — Inclusive Mobility (Addis Ababa & Ethiopia-First)

**Companion Spreadsheet:** [docs/feasibility-model.xlsx](./feasibility-model.xlsx) (`Assumptions` + `Scenarios` tabs, recalculated via LibreOffice with `0` formula errors).

---

## 1. Technical Feasibility: What the Prototype Proves vs. Doesn't Prove

### What the Prototype Proves Today (Verified)
- **Offline-First & Low-Connectivity Viability:** `apps/mobile` caches city packs in `AsyncStorage`, queues hazard reports offline, and runs deterministic multilingual intent parsing (`parseTransitIntent`) on-device across 5 core languages (`en`, `am`, `om`, `ti`, `so`) without cloud latency.
- **Screen-Reader & Multimodal Compatibility:** React Native renders native OS views for TalkBack/VoiceOver, checks device TTS voice availability (`Speech.getAvailableVoicesAsync()`), and falls back to enlarged on-screen text + haptics when a local-language voice is absent.
- **Data Provenance & Auditability:** Every stop, route, and ETA carries `dataSource`, `dataQuality`, and per-field `provenance` (`audited: true/false`), preventing simulated data from being labelled `"Live"`.
- **Lightweight Backend & USSD:** `apps/api` runs on minimal Node.js resources with JSON persistence (`data/state.json`), serving both smartphone clients and `POST /v1/ussd` feature-phone menus.

### What the Prototype Does NOT Prove Yet
- **Physical Device Hardware:** TalkBack/VoiceOver focus order, `AudioFocusModule.kt` (`expo prebuild`), and outdoor GPS geofencing have not been tested on a physical Android/iOS phone.
- **Live Municipal Feeds & Telecom Gateways:** No live Anbessa/Sheger GTFS-RT feed, Ethio Telecom USSD short code, or Telebirr merchant API is connected yet.
- **Field Audit Throughput:** The 10-stop morning audit checklist ([field-audit-checklist.md](./field-audit-checklist.md)) has not yet been executed in the field.

---

## 2. Software Operating & Rollout Cost Model

All unit prices, sources, and `ASSUMPTION` ranges (Low / Base / High) are documented in the `Assumptions` tab of [feasibility-model.xlsx](./feasibility-model.xlsx) (converted at `163.92 ETB/USD` from [Inclusive Mobility Market in Ethiopia.pdf](../Inclusive%20Mobility%20Market%20in%20Ethiopia.pdf)).

| Output Metric (Base Assumptions) | 1,000 MAU (Corridor Pilot) | 10,000 MAU (Addis Scale) | 100,000 MAU (National Urban) |
| :--- | ---: | ---: | ---: |
| **Monthly Trips** (`12 trips/rider/mo`) | 12,000 | 120,000 | 1,200,000 |
| **USSD Sessions / Mo** (`30%` riders × `8/mo`) | 2,400 | 24,000 | 240,000 |
| **One-Time Setup Cost** (OPD audits + test devices) | **$1,020.00** | **$7,200.00** | **$33,000.00** |
| **Monthly Recurring Cost (USD / ETB)** | **$536.47** (`87,938 ETB`) | **$2,181.57** (`357,603 ETB`) | **$13,682.57** (`2,242,847 ETB`) |
| **Cost per Rider per Month** | **$0.54** (`87.94 ETB`) | **$0.22** (`35.76 ETB`) | **$0.14** (`22.43 ETB`) |
| **Cost per Trip** | **$0.045** (`7.33 ETB`) | **$0.018** (`2.98 ETB`) | **$0.011** (`1.87 ETB`) |
| **Year-1 Total Cost (One-Time + 12 Mo)** | **$7,457.64** | **$33,378.84** | **$197,190.84** |

**Key Unit-Cost Drivers & Sources:**
- **Cloud & Database:** Managed PostgreSQL begins at **$15/mo** (1 GB single-node) to **$30–$60/mo** HA ([DigitalOcean](https://www.digitalocean.com/pricing/managed-databases) / [AWS Lightsail](https://aws.amazon.com/lightsail/pricing/)).
- **USSD & SMS (Largest Variable Cost at Scale):** Ethio Telecom enterprise short-code rental starts around **2,880 ETB/mo** (~$17.57/mo); domestic SMS aggregators quote ~0.35–11+ ETB/SMS vs. ~$0.298/SMS international (+15% VAT), while USSD per-session fees are an **`ASSUMPTION`** (`$0.015/session` base) requiring direct Ethio Telecom negotiation.
- **Local Labour:** Ethiopia mid-level developer compensation ranges **25,000–70,000 ETB/mo** (~$153–$427/mo) and field/internal auditors **7,000–35,000 ETB/mo** (~$43–$214/mo).

---

## 3. Maintenance, Phased Rollout & Funding Paths

### Phased Rollout
1. **Phase 1 — One Corridor (1,000 MAU, Months 1–3):** Complete field audit of 10–30 stops along Sheger *Piassa–Yeka Abado* & *Piassa–Jemo* (`addis-piassa-corridor`), validate TalkBack/VoiceOver on budget Android devices, and test with local OPD partners.
2. **Phase 2 — Addis Ababa Scale (10,000 MAU, Months 4–9):** Integrate Anbessa/Sheger/EV bus schedules or GPS feeds (with conductor crowd beacons for legacy buses), launch Ethio Telecom USSD short code, and migrate JSON store to PostgreSQL/PostGIS.
3. **Phase 3 — Regional Corridor Cities (100,000 MAU, Months 10–18):** Onboard Hawassa, Bahir Dar, Dire Dawa, and Mekelle via `CityPack` CSV imports (including accessible *E-Bajaj* tiers).

### Funding Paths *(Options, Not Promises)*
- **Option A — Transit Agency / Municipal Licence:** Annual SaaS/data-portal fee to Addis Ababa Transport Bureau covering OPD stop-audit tooling and SDG 9/11 reporting (~$2,200/mo at 10k MAU).
- **Option B — Ride-Hailing Partnership:** Per-dispatch or monthly tier fee from ride-hailing platforms (*Assist* / *WAV-EV* tiers) integrated via multimodal fallback.
- **Option C — Donor / NGO / OPD Grants:** Pilot grant (~$7.5k Year-1 at 1,000 MAU) to fund initial OPD stop audits, test devices, and student/PWD voucher pilots.

---

## 4. Risk Register

| Risk | Likelihood | Impact | Mitigation |
| :--- | :--- | :--- | :--- |
| **USSD requires Ethio Telecom partnership & INSA/ECA compliance** | High | High | Start Phase 1 smartphone/web-first; apply early for corporate short code or partner with a licensed local VAS aggregator. |
| **Transit agencies lack live GTFS-RT GPS feeds** | High | Medium | 3-tier ETA engine never fakes `"Live"`; falls back to `scheduled_estimate` and opt-in conductor `crowd_beacon`. |
| **Audit data goes stale / audit sustainability** | Medium | High | Per-field `audited` & `date` provenance flags stale stops; crowdsourced hazard reports trigger targeted OPD re-audits. |
| **Low-end Android phones (2–4 GB RAM) & battery killers** | High | Medium | Lightweight RN UI, offline SQLite/`AsyncStorage` cache, and native foreground service testing on budget devices. |
| **Intermittent 2G/3G connectivity** | High | Medium | Offline city packs + queued hazard sync (`flushQueuedHazards`) + USSD text fallback. |

---

## 5. Macroeconomic Benchmark Re-Check (Not Projections)

The figures below from [Inclusive Mobility Market in Ethiopia.pdf](../Inclusive%20Mobility%20Market%20in%20Ethiopia.pdf) are **macroeconomic benchmark estimates**, *not* revenue projections for this software app:

1. **Direct Ride-Hailing GMV Benchmark (Addis Ababa):**
   - *Calculation:* Modeled 2026 fare = `375.92 ETB` (mean of 19 verified 2025 RIDE/Feres receipts) × `1.12` = **421 ETB ($2.57 USD)**. Base case = `512,120` metro target population × `25%` adoption (`128,030` riders) × `12` trips/mo × `12` mo = `18.44M` trips/yr × `421 ETB` = **7.76B ETB ($47.4M/yr)** (range: **$10.8M** conservative to **$130.9M** full inclusion).
   - *Caveat:* Represents gross ride-hailing bookings if accessible fleets exist—not app software revenue—and relies on modeled adoption rates without audited platform booking data.
2. **Macroeconomic GDP Unlock Benchmark (Ethiopia):**
   - *Calculation:* ILO African disability labor-exclusion range (`3.1%–7.0%` of GDP, midpoint `5.0%`) applied to conservative 2026 GDP (`$138.0B`) = **$4.28B–$9.66B/yr** total loss (`$6.90B` midpoint). Attributing `20%` (`15%–25%` band) to transport inclusion = **$1.38B/yr** direct GDP (`$1.03B–$1.73B`), or **$1.68B/yr** with a `+22%` caregiver dividend (**$404M** illustrative Addis share at `24%` GDP share).
   - *Caveat:* Derived from cross-country ILO (2009) and CBM (2015) benchmarks rather than Ethiopia-specific longitudinal RCTs; transport alone cannot unlock employment without parallel education, workplace accommodation, and assistive-tech access.
