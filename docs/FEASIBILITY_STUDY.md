# Feasibility Study — Inclusive Mobility Platform (Addis Ababa & Ethiopia-First)

All empirical market, demographic, and macroeconomic figures below are sourced from [Inclusive Mobility Market in Ethiopia.pdf](../Inclusive%20Mobility%20Market%20in%20Ethiopia.pdf) and its cited primary reports. All software operating, USSD, and rollout estimates are explicitly labeled **`[ASSUMPTION]`** and must be validated with local hosting/telecom quotes prior to commercial deployment.

---

## 1. Demand & Market Baseline (Sourced)

| Indicator | Value | Source |
| :--- | :--- | :--- |
| Ethiopia moderate-to-severe disability prevalence (WG threshold) | **5.78%** (~6.3M survey frame; ~7.86M on 135.9M pop.) | [UNICEF / PSI 2024/25 National Survey Key Findings](https://www.unicef.org/ethiopia/media/14461/file/Key%20Findings.pdf.pdf) |
| Broad functional difficulty prevalence ("some difficulty") | **20.0%** (~27.18M) | [UNICEF / PSI 2024/25 National Survey](https://www.unicef.org/ethiopia/media/14461/file/Key%20Findings.pdf.pdf) |
| Households with ≥1 person with a disability | **20.0%** nationally; **17.7%** in Addis Ababa (~274,800 HHs) | [PSI National Survey Blog](https://mail.psi.org.et/index.php/blog/522-national-survey-on-persons-with-disabilities-in-ethiopia-2) |
| PWDs reporting accessible transport is *always* a problem | **24%** | [UNICEF / PSI 2024/25 National Survey](https://www.unicef.org/ethiopia/media/14461/file/Key%20Findings.pdf.pdf) |
| PWDs reporting *always* struggling to access trip information | **25%** (vs. 16% non-disabled) | [UNICEF / PSI 2024/25 National Survey](https://www.unicef.org/ethiopia/media/14461/file/Key%20Findings.pdf.pdf) |
| Sheger bus stops rated poor in GIS audit (77 stops) | **71.8%** | [Sheger Bus Stops GIS Audit (2023)](https://www.researchgate.net/publication/379033034_GIS_Based_Spatial_Optimization_of_Sheger_Bus_Stops_Accessibility_in_Addis_Ababa_the_Case_of_Piassa_-_Yeka_Abado_and_Piassa_-_Jemo_Bus_Routes) |
| Adult smartphone penetration (Ethiopia) | **35%–46%** | [DreamTech / National Digital Payments context](https://dreamtech.et/blog/ethiopia-ai-question-digital-sovereignty) |
| Modeled 2026 urban ride-hailing fare (Addis Ababa) | **421 ETB ($2.57 USD)** (from 19 2025 receipts, +12% adjustment) | [Inclusive Mobility Market in Ethiopia.pdf](../Inclusive%20Mobility%20Market%20in%20Ethiopia.pdf) |
| Addis Ababa inclusive ride-hailing GMV (Conservative / Base / Full) | **$10.8M / $47.4M / $130.9M** per year | [Inclusive Mobility Market in Ethiopia.pdf](../Inclusive%20Mobility%20Market%20in%20Ethiopia.pdf) |
| National urban inclusive mobility GMV (Addis + 75 corridor cities) | **$86.3M** per year | [Inclusive Mobility Market in Ethiopia.pdf](../Inclusive%20Mobility%20Market%20in%20Ethiopia.pdf) |
| Ethiopia macroeconomic GDP unlock (15%–25% of ILO exclusion gap) | **$1.03B–$1.73B/yr** direct (**$1.38B** base; **$404M** Addis base) | [ILO Buckup (2009)](https://www.ilo.org/media/336681/download) & [World Bank Ethiopia](https://www.worldbank.org/ext/en/country/ethiopia) |
| CKD-assembled WAV-EV minivan CapEx & payback (hybrid dispatch) | **$25,000 CapEx**; **4.2-year** commercial payback (vs. 15.5-yr ICE) | [Inclusive Mobility Market in Ethiopia.pdf](../Inclusive%20Mobility%20Market%20in%20Ethiopia.pdf) |

---

## 2. Software Platform Operating & Maintenance Cost Model (`[ASSUMPTION]`)

Because the software platform is a lightweight TypeScript API + offline-first mobile app (with no heavy map-tile licensing required for blind/voice-first riders), infrastructure costs remain low during pilot and scale-up:

| Cost Item | Pilot (1–2 Addis Corridors, ~1,000 MAU) | City-Wide Scale (~50,000 MAU) | Basis / Label |
| :--- | :--- | :--- | :--- |
| Cloud API + PostgreSQL/PostGIS hosting | **$25–$60 / month** | **$200–$450 / month** | `[ASSUMPTION]` Managed VPS + DB |
| USSD / SMS gateway (feature-phone fallback) | **$50–$120 / month** | **$400–$900 / month** | `[ASSUMPTION]` Ethio Telecom / aggregator session fees |
| Offline speech & localization maintenance | **$0** (on-device OS TTS + deterministic parser) | **$150–$300 / month** (optional cloud NLU fallback) | `[ASSUMPTION]` Hybrid offline-first design |
| OPD stop-audit stipends & community verification | **$300–$600 / corridor** (one-time) | **$1,500–$3,000 / quarter** | `[ASSUMPTION]` Partner OPD field auditors |
| Engineering maintenance & releases | **Part of core team / NGO grant** | **1–2 FTEs** | `[ASSUMPTION]` Open-standards GTFS model |

---

## 3. Affordability & Financial Sustainability Mechanism

1. **Zero-Cost Core App for Riders:** Public transit route discovery, voice Q&A, on-board next-stop alerts, and barrier reporting are free to riders, funded via B2B/institutional contracts and municipal/donor partnerships.
2. **Feature-Phone Inclusion (35%–46% Smartphone Reality):** The `POST /v1/ussd` endpoint enables non-smartphone riders to query routes and headways without mobile data.
3. **Blended Financing Hooks (Planned Phase 3):**
   - **School & NGO Vouchers (SDG 4):** Digital transit vouchers (via Telebirr/E-Birr + Fayda Digital ID) to address the **14.0%** physical-access barrier and **34.2%** primary/middle SEN GER in Addis Ababa.
   - **Platform & Fleet Cross-Subsidy:** Ride-hailing partners (e.g., *Assist* and *WAV-EV* tiers) pay a small per-dispatch SaaS fee (`[ASSUMPTION]`: 1%–2% of platform commission or flat monthly fleet fee), while hybrid WAV + XL/corporate dispatch keeps accessible vehicles profitable (4.2-year payback).

---

## 4. Phased Implementation & Maintenance Plan

- **Phase 1 — Addis Ababa Corridor Pilot (Months 1–3, `[ASSUMPTION]`):**
  - Onboard 2–3 upgraded corridors (e.g., *Churchill Road*, *Piassa–Mexico–Wello Sefer*, *Piassa–Jemo*) with OPD-audited stop accessibility metadata.
  - Validate TalkBack/VoiceOver, Amharic/Afaan Oromo/Tigrigna voice flows, and 2-stage on-board alerts with local blind, deaf, and wheelchair testers.
- **Phase 2 — Live Agency Feeds & Crowd Beacons (Months 4–9, `[ASSUMPTION]`):**
  - Integrate *Anbessa*, *Sheger*, and municipal EV bus GPS feeds where available, using driver/conductor `POST /v1/cities/:id/beacon` for legacy fleets.
  - Launch closed-loop hazard escalation with Addis Ababa Transport Bureau & Corridor Development maintenance teams.
- **Phase 3 — Regional Cities & Voucher Integration (Months 10–18, `[ASSUMPTION]`):**
  - Expand via `CityPack` data configuration to regional corridor hubs (Hawassa, Bahir Dar, Dire Dawa, Mekelle) with accessible *E-Bajaj* routes, and integrate Telebirr/Fayda ID vouchers.
