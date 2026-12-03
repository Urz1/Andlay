# Field Audit Checklist — Addis Ababa (10-Stop Morning Audit)

**Target Corridors:** Sheger *Piassa – Yeka Abado* (`SH-YA`) and *Piassa – Jemo* (`SH-JM`)  
**CSV File to Fill:** [data/addis-corridor-template.csv](../data/addis-corridor-template.csv)  
**Estimated Time:** ~2.5–3 hours for 10 stops (~15 minutes per stop including transit between stops)

---

## Rules Before Starting
1. **Never guess a rating.** If you cannot inspect a feature (e.g., lighting during daytime without visible fixtures), leave it as `unaudited`.
2. **Record exact GPS coordinates** using your phone's GPS at the physical boarding point (decimal degrees, e.g. `9.0331`, `38.7501`).
3. **Note the exact date and auditor source** (e.g., `Field Audit - ECDD / Team Member`) and set `audited` to `true` only for stops you physically inspected.

---

## Per-Stop Checklist (Fill One Row in `data/addis-corridor-template.csv`)

| CSV Column | How to Measure / Observe | Allowed Values |
| :--- | :--- | :--- |
| `stop_name` | Official or commonly used local stop name | Text |
| `lat`, `lon` | Stand at the boarding bay; record decimal GPS | Decimal degrees (or blank if unmeasured) |
| `wheelchair_boarding` | Can a manual/power wheelchair reach and wait at the bay without steps/open drains? | `full` \| `partial` \| `none` \| `unaudited` |
| `curb_ramp_ok` | Is there a curb ramp with slope ≤8% (not blocked, broken, or >8% steep)? | `true` \| `false` \| `unaudited` |
| `tactile_paving` | Check tactile warning/guiding strips at the stop edge | `intact` \| `degraded` \| `absent` \| `unaudited` |
| `has_shelter` | Overhead rain/sun shelter present? | `true` \| `false` \| `unaudited` |
| `has_seating` | Bench or seating present? | `true` \| `false` \| `unaudited` |
| `has_lighting` | Working street/stop light fixture visible? | `true` \| `false` \| `unaudited` |
| `safety_rating` | Personal safety & traffic separation (1 = hazardous, 5 = well-lit & separated) | `1`–`5` \| `unaudited` |
| `announcements` | Are audio or visual next-bus/stop announcements present at the stop/bus? | `audio_visual` \| `audio_only` \| `visual_only` \| `none` \| `unaudited` |
| `landmark_audio_cue` | Plain-language cue for a blind rider (e.g., *"10m north of main crosswalk, beside blue kiosk"*) | Text |
| `source` | Who audited it (e.g., `Field Audit - Team & OPD`) | Text |
| `audit_date` | `YYYY-MM-DD` | ISO date |
| `confidence` | `high` (measured), `medium` (visual estimate), `low`, `unaudited` | Enum |
| `audited` | `true` if physically inspected; `false` otherwise | `true` \| `false` |

---

## Importing Your Completed CSV

1. Save your edits to `data/addis-corridor-template.csv`.
2. Run from the repo root:
   ```bash
   pnpm data:import
   pnpm build && pnpm test
   ```
3. Verify in the Admin Portal (`pnpm dev:admin`) that all 10 stops show `audited: true`, your `source`, `audit_date`, and `confidence`.
