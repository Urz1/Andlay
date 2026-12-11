# Language Support Matrix

**Headline Position:** **5 reviewed/core target languages** (Amharic, Afaan Oromo, Tigrinya, Somali, English); architecture supports additional experimental languages via `packages/shared/src/languages.ts`.

| Language | Code | UI Strings | Voice Input (`parseTransitIntent` / Web Speech) | TTS (`expo-speech` `getAvailableVoicesAsync`) | Automated Tests | Native-Speaker Reviewed |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **English** | `en` | Complete | Web Speech (`en-US`) + 8+ intent queries | Widely available on Android & iOS | Yes (8+ queries) | Source language |
| **Amharic** | `am` | Complete (machine-translated) | Web Speech (`am-ET` browser-dependent) + 8+ intent queries | Device-dependent (`getAvailableVoicesAsync` checked at runtime; visual/haptic fallback if missing) | Yes (8+ queries) | **No** (`machine-translated, unreviewed`) |
| **Afaan Oromo** | `om` | Complete (machine-translated) | Keyword intent matching (`om`) + 8+ intent queries | Usually unavailable in stock Android/iOS TTS — **triggers large-text + haptic fallback** | Yes (8+ queries) | **No** (`machine-translated, unreviewed`) |
| **Tigrinya** | `ti` | Complete (machine-translated) | Keyword intent matching (`ti`) + 8+ intent queries | Usually unavailable in stock Android/iOS TTS — **triggers large-text + haptic fallback** | Yes (8+ queries) | **No** (`machine-translated, unreviewed`) |
| **Somali** | `so` | Complete (machine-translated) | Keyword intent matching (`so`) + 8+ intent queries | Usually unavailable in stock Android/iOS TTS — **triggers large-text + haptic fallback** | Yes (8+ queries) | **No** (`machine-translated, unreviewed`) |
| **Other 51 Languages** | various | Machine-translated (`experimental`) | Partial keyword matching (`experimental`) | Device-dependent + large-text/haptic fallback | Schema completeness only | **No** (`experimental`) |

> See [docs/translation-review.csv](./translation-review.csv) for the full line-by-line review sheet for native speakers.

## Account and profile screens (added 2026-12-11)

`packages/shared/src/uiStrings.ts` holds 19 interface strings (profile page, account card) in en, am, om, ti, so, sw, ar, fr, es, pt and hi. All except English are machine-translated and unreviewed; every row is listed in `translation-review.csv`. Other languages and any other screen fall back to English. Native-speaker review is still the team's job.
