# Kigali Unnamed Stop Resolution & Reverse-Geocoding Evaluation

**Date:** 2026-12-03  
**Dataset:** Kigali Dry GTFS (`mdb-1961`, `2,607` stops)

---

## 1. Observed Stop Naming & Hierarchy Baseline
Measured directly from `/tmp/kigali_inspect/dry/stops.txt`:
- **Total stops:** `2,607`
- **Named stops:** `858` (`32.9%`)
- **`Unknown` stops:** `1,749` (`67.1%`)
- **`parent_station` references on `Unknown` stops:** `0` (`stops.txt` has only `stop_id,stop_name,stop_lat,stop_lon`)

## 2. Local Proximity Cross-Reference Results
Checking how many of the `1,749` `"Unknown"` stops sit near one of the `858` named GTFS stops:
- **Within `30 m`:** `514` (`29.4%` of unnamed stops)
- **Within `50 m`:** `638` (`36.5%` of unnamed stops)
- **Within `100 m`:** `825` (`47.2%` of unnamed stops)
- **No named GTFS stop within `100 m`:** `924` (`52.8%` of unnamed stops)

## 3. Decision & Recommendation
- **No Automatic Proximity Renaming:** Even at `100 m`, `52.8%` (`924` stops) have no nearby named GTFS stop, and copying names by proximity alone risks conflating opposite-direction bays or adjacent intersections.
- **Preserved Honesty:** `scripts/import-gtfs.mjs` inherits names only from explicit `parent_station` records (`nameSource: 'parent_station'`), keeps standalone `"Unknown"` stops as `nameStatus: 'unknown'`, and records nearby pairs in `stopConsolidationCandidates` without merging.
- **Recommended Next Step for Kigali:** Run an offline OSM street/POI reverse-geocode pass (or local OPD field survey) storing candidate labels as `nameSource: 'osm_reverse_geocode'` (separate from agency-verified `gtfs_stop` names) once Kigali feed licensing is confirmed.
