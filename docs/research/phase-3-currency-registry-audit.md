# Phase 3: Currency-Neutral Architecture & City Registry — Repository Audit

**Date:** 2026-12-03  
**Scope:** Identification of all remaining ETB-specific and Addis Ababa-specific assumptions across `packages/shared`, `apps/api`, `apps/mobile`, and `apps/admin`.

---

## 1. Remaining ETB-Specific Assumptions
1. **[packages/shared/src/affordability.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/affordability.ts):**
   - `TierConcessionRule.monthlyCapEtb`, `FareCalculationResult` (`baseFareEtb`, `riderPaysEtb`, `subsidyEtb`, `capRemainingEtb`), `VoucherSchema` (`balanceEtb`, `monthlyCapEtb`, `subsidyUsedThisMonthEtb`), `VoucherLedgerEntrySchema` (`amountEtb`, `subsidyEtb`, `riderPaidEtb`), and `PaymentProvider` (`amountEtb`).
   - `CONCESSION_CONFIG` is a globally exported ETB-centric constant (400 / 600 ETB/month) and `calculateConcessionFare` defaults `currency = 'ETB'`.
   - Does not explicitly support cities without monthly fare caps (`monthlyCap: null`).
2. **[apps/api/src/app.ts](file:///home/sadam/Development/Inclusive%20Mobility/apps/api/src/app.ts):**
   - Voucher summary metrics expose `totalSubsidyEtb`, `subsidyCostPerTripEtb`, `subsidyCostPerRiderPerMonthEtb`.
   - `/v1/vouchers/issue`, `/v1/vouchers/redeem`, and `/v1/ussd` fall back to `'ETB'` / `10` / `'addis-central-spine'`.
3. **[apps/mobile/src/screens/SafetyAndProfileScreen.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/src/screens/SafetyAndProfileScreen.tsx) & [apps/admin/src/App.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/admin/src/App.tsx):**
   - Demo voucher redemption passes hardcoded `baseFareEtb: 10`.
   - Admin displays `totalSubsidyEtb`, `balanceEtb`, `amountEtb`, etc.

---

## 2. Remaining Addis Ababa-Specific Assumptions
1. **[packages/shared/src/transit.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/transit.ts):**
   - `parseTransitIntent()` hardcodes Addis Amharic-to-Latin stop aliases (`'ፒያሳ': 'piassa'`, `'ጀሞ': 'jemo'`, `'መገናኛ': 'megenagna'`, `'ሜክሲኮ': 'mexico'`, `'ቦሌ': 'bole'`, `'ቃሊቲ': 'kality'`, `'የካ': 'yeka'`, `'አያት': 'ayat'`). These belong in `CityConfig.stopAliases`.
2. **[apps/api/src/store.ts](file:///home/sadam/Development/Inclusive%20Mobility/apps/api/src/store.ts):**
   - `PersistedApiState` persists the entire `cityPacks` dictionary into `api-state.json` on every hazard, stop audit, or voucher write, mixing static `CityPack` transit data with mutable operational state.
3. **[apps/mobile/src/services/TransitApiClient.ts](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/src/services/TransitApiClient.ts) & [AccessibilityContext.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/src/context/AccessibilityContext.tsx):**
   - `fetchCityPackOfflineFirst(cityId)` silently falls back to `Object.values(SAMPLE_CITY_PACKS)[0]` (`addis-central-spine`) when a requested city is unavailable and uncached.
   - `AccessibilityContext` immediately defaults to `Object.keys(SAMPLE_CITY_PACKS)[0]` without surfacing an unavailable-city error or deliberate city selection state.
4. **[apps/mobile/src/screens/RoutesScreen.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/src/screens/RoutesScreen.tsx), [OnboardTrackerScreen.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/src/screens/OnboardTrackerScreen.tsx), [SafetyAndProfileScreen.tsx](file:///home/sadam/Development/Inclusive%20Mobility/apps/mobile/src/screens/SafetyAndProfileScreen.tsx):**
   - `RoutesScreen` checks `cityPack.city.id === 'addis-central-spine'` for demo presets (`Piassa`, `Megenagna`, `Bole`, `Mexico`, `Kality`) and uses `"Origin (e.g. Piassa)"` / `"Destination (e.g. Megenagna)"` placeholders.
   - `OnboardTrackerScreen`, `SafetyAndProfileScreen`, and `apps/admin/src/App.tsx` use `"e.g. Piassa, Mexico"` search placeholders.
5. **[packages/shared/src/schemas.ts](file:///home/sadam/Development/Inclusive%20Mobility/packages/shared/src/schemas.ts):**
   - `CityConfigSchema` lacks `countryCode`, `timezone`, `defaultLanguage`, `stopAliases`, `demoRoutePresets`, `updatedAtIso`, and `auditCoveragePct` for a complete City Registry.
