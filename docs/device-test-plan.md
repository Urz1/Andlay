# Device test plan (Android, Samsung SM-A176B)

Setup: API on the PC (`DATA_FILE=/tmp/x.json PORT=4061`), `adb reverse tcp:4061 tcp:4061`, release APK built with `EXPO_PUBLIC_API_BASE_URL=http://localhost:4061`. Drive with `adb shell input`, read with `adb exec-out screencap`.

| # | Area | Steps | Pass when |
|---|---|---|---|
| 1 | Launch | Cold start | Plan & Map shows, no crash |
| 2 | Voice-first profile | Safety tab, select Voice-First, ask "next bus to Megenagna" | Reply lists buses with minutes; spoken text on |
| 3 | Visual and haptic (Deaf/HoH) | Select profile, ask again | Spoken text muted, visual card shown |
| 4 | Step-free (wheelchair) | Select profile, ask again | Only ramp or low-floor buses, or an honest fallback |
| 5 | Cognitive | Select profile, plan a route | Three step cards |
| 6 | Easy mode (elderly, USSD) | Select profile | Larger targets, short text, USSD hint |
| 7 | Combined profiles | Select two | Both effects apply |
| 8 | Driver sign-in | Deep link `inclusivemobility://?mode=driver`, sign in with a driver created in admin | Console opens, route assigned |
| 9 | Driver broadcast | Start GPS or drive mode | Bus appears on admin map and rider map |
| 10 | Notify driver | Rider (step-free) taps ramp request | Driver sees it, acknowledges, rider sees "confirmed" |
| 11 | Voice input and wake word | Tap mic, say a destination | Transcript appears (known gap: no native speech-to-text) |
| 12 | GPS | Allow location | Origin set from GPS |
| 13 | Offline | Airplane mode, reopen | Cached city pack loads |
| 14 | Languages | Switch to Amharic | UI and replies change |
| 15 | TalkBack | Enable, swipe through each tab | Every control announced with a role |

## Results (2026-12-10, Samsung SM-A176B, release build, API on the PC via `adb reverse`)

| # | Result | Notes |
|---|---|---|
| 1 | Pass | Starts, route screen with OpenStreetMap |
| 2 | Pass | Voice-First mode label and answer. Spoken audio not heard (no audio capture) |
| 3 | Pass | Deaf/HoH: visual cards, mode label |
| 4 | Pass after fix | Step-free used a local planner that ignored the vehicle. Now takes the server answer; reply is "No accessible route" plus fallbacks unless a ramp bus is live |
| 5 | Partial | Cognitive Mode banner and live bus on the map. Step cards not opened |
| 6 | Pass | Easy Mode banner and larger buttons |
| 7 | Pass | Step-free, cognitive and easy mode ticked together; they survive an app restart. The 'Active Mode' label shows only the top one |
| 8 | Pass after fix | Driver app was unreachable on phones. Added Driver/Rider switch and `inclusivemobility://?mode=driver` link. Sign-in shows registered vehicle |
| 9 | Pass | Simulated drive appeared in API and on rider map with green ramp ring |
| 10 | Pass | Ramp request reached API; driver acknowledge (API call) showed "Driver of Bus SH016 has confirmed…" on the rider screen |
| 11 | Partial | Added native speech recognition. Tap on mic: system mic indicator, listening state, red mic button. A spoken sentence not yet checked (needs a person to speak) |
| 12 | Pass | Detect My Country & Location (GPS) resolved to Addis Ababa; phone's last fix was in Addis |
| 13 | Pass | API stopped, app restarted: orange status dot, cached city pack, route and stops shown |
| 14 | Pass | Amharic switched the UI, welcome text and quick prompts; English restored |
| 15 | Partial | uiautomator dump: 30 clickable elements, 0 without a label. TalkBack itself not switched on |

Bugs found and fixed: API URL read from two env vars (phone used the offline bundled pack), Ollama on CPU needs more than 16 s (budget now 8 s, client waits 20 s), driver app unreachable on native, map blank on native, header overflow, small touch targets.
Also fixed and verified: Rider/Driver switch keeps the driver broadcasting; a driver silent for 45 s shows SIGNAL LOST (built, not seen on screen); fallback text has spaces.
Open: GPS origin, voice input, TalkBack with the screen reader on.
Incident: one batch of my taps went into Telegram after a Back key press left my app; guards now check the foreground app first.

## UI/UX audit on SM-A176B (Dec 11)
Fixed: header took ~27% of the screen (double status-bar padding, truncated title, pills wrapping to two rows) → one 48px row, icon-only wake/help/driver, city chip flexes. Unity had no prominent entry → full-width "Talk to Unity" button, Assistant is now the first tab. Map zoom hidden under the Full Map pill → zoom moved top-right; bus badges wrapped ("KG-/101") → one line. Raw "STATE: LISTENING_DESTINATION" → plain words.
Open: three stacked strips above the chat (language, mode, quick actions); bordered cards on Live Trip and Safety; Cognitive Mode shown twice on Plan & Map; large-text and TalkBack passes not run.
Large text (font scale 1.5) on device: tab labels truncated, map pills overlapped, Live Trip step labels collided and the "No active driver" badge ran off screen → fixed (label size caps, wrapping header, profile pill moved under Full Map); rechecked on the phone. Font scale restored to 1.0.
Open: Plan & Map map can show a zoomed-in street instead of the whole route after switching tabs (map is sized while hidden); bordered cards on Live Trip/Safety; TalkBack pass not run.

## UX critique (rider and driver), Dec 11
RIDER
1. Four tabs plus four header icons plus a language strip plus a mode strip: too many first-level controls before the task. Make Unity the single hero, move language and mode into Safety/profile.
2. Plan & Map: map and bottom sheet compete; the sheet starts at 60% and hides the route. Peek the sheet by default, show the best route as one card.
3. Mixed visual language: green, purple (cognitive), blue (step-free), navy buttons, yellow demo banner. Pick one accent per state; profile colours should not recolour the whole screen.
4. Every block is a bordered card on grey; hierarchy is flat. Use one primary card per screen.
5. Jargon and raw data: "0/78 ramp/low-floor routes", coordinates under the map, "Coverage Notice · Fallback dispatch · Unaudited". Say what to do: "No step-free bus on this route yet. Ask the driver to be notified."
6. Empty and error states read like logs. Lead with the next action.
7. Wake pill state is ambiguous (mic-off icon, no label). Show "Unity is listening" or "Unity is off" in words.
8. Icon-only header buttons (help, driver) lack text; the driver-mode switch sits beside rider help, easy to hit by mistake. Move driver entry to Safety/Settings or behind a long press.
DRIVER
1. Sign-in: no show/hide PIN, no remembered Driver ID, keyboard type not numeric for PIN (check), no error guidance text.
2. Rider chrome (city, wake, help) stays visible in driver mode; a driver needs a clean, large, glanceable console.
3. Driving use needs 64 px+ targets, high contrast, one status (On air / Off air), and boarding requests as a big banner with sound and haptic, not a list.
4. Switching back to rider mode is one small icon, identical to the entry icon.

### Critique fixes applied in code (Dec 11, not yet device-tested)
Rider: 1 language/options behind one toggle; 2 sheet starts collapsed (single best-route card not done); 3 profile colours no longer recolour pill/banner, buttons one teal; 4 borders removed on main cards; 5/6 plain wording for fare, audit, coverage, pin, no-stop; 7 wake pill says Listening / Mic off; 8 driver entry moved to Safety.
Driver: 1 show/hide PIN, remembered ID, 64px fields, error guidance; 2 rider chrome hidden; 3 ON AIR banner, requests on top with haptic + speech, 64px acknowledge; 4 labelled "Rider app" back button.

## Landing and admin critique, Dec 11
Landing: inactive journey chapters were dimmed to 40% (contrast fail) and spaced with ~80vh gaps; headings glued words together ("Feelit"); the wheelchair chapter used a stock photo of a man with a crutch and a bin, off-story. Fixed: 72% opacity and 64vh chapters, heading word-spacing and balanced wrapping, photo removed, all sub-16px text raised to 16px.
Admin: demo-account quick-login (with PINs) shown on the sign-in screen in any build; zero-count nav badges were noise; city picker truncated; sub-16px text. Fixed: demo accounts only in dev builds, zero badges hidden, wider picker, 16px minimum.
Still open: country, region, city-operator and auditor views not reviewed screen by screen; admin cards are still boxed; two login entries exist (landing /admin/login and admin /admin/); public benchmark needs the API running.

### Landing and admin, round 2 (Dec 11)
Done: one sign-in (admin app redirects to /admin/login; accepts email+password or user ID+PIN; checked in browser, city operator); yellow admin header band that scrolls away; table headings wrap; illustrated Amina, Daniel and Hassan band on landing (flat SVG, no stock photos); hero map labels legible; landing has no horizontal scroll at 375 px.
Still not reviewed: region admin and OPD auditor screens; keyboard and screen-reader pass on admin.

## Click-through pass, 11 Dec 2026 (browser only, no phone)

Covered: landing (nav, demo notify/acknowledge, map toggle, country picker, login), admin as city operator and UN super admin (every sidebar page; driver, vehicle, stop audit, voucher, USSD, country register validation, service health), mobile web (header, city sheet, Safety toggles, report barrier, driver card, language sheet, Plan & Map chips, Live Trip start/change, driver sign-in, on air, ramp request and acknowledge).

Fixed in this pass:
- Stop audits did not show in admin or reach clients: the pack ETag ignored audits and the browser cached it for 5 minutes. ETag now includes an audit hash; admin revalidates.
- Admin stop table showed "Pass" for unaudited ramps and the summary counted them; now strict.
- Service health said "Healthy" with no data; now "No data yet".
- Wrong-login message reworded.
- Driver console showed raw `step_free`; now "Wheelchair".
- Driver header "Rider app" pill overflowed at 390 px; now an arrow button.
- Amharic welcome and placeholder matched the old long text; now short.

Not covered: voice, wake word, TalkBack, GPS (browser blocks them), admin roles other than city operator and UN super admin (country, region, auditor), keyboard and screen-reader pass on admin, other 55 languages beyond the assistant strings (the rest of the app stays English).

Known gaps: only the assistant welcome and placeholder are translated; Live Trip shows a default stop until a trip is started; Safest and Cheapest chips can return the same route when only one route exists.
