# Andlay phone demo: setup and 5-minute script

Everything below was run on the demo phone (Android, USB, release build).

## Before you record
1. Plug the phone in with USB debugging on.
2. From the repo root: `scripts/demo-up.sh replay`
   - starts the API (4061) and the voice service (4062), sets `adb reverse`, and streams a demo bus.
   - It prints `ok` for each service. If it says FAILED, read the log named in the message.
3. Open the Andlay app. The yellow intro plays, then the Assistant opens.
4. When you are done: `scripts/demo-down.sh`.

Demo driver sign-in: `DEMO-ADDIS-01` with PIN `1234` (Safety > Bus drivers).

## Script
1. **Blind rider (60 s).** Assistant tab. Tap *Talk to Unity*, say a destination. The voice agent answers aloud. Say "When is the next bus arriving?"
2. **Plan a trip (45 s).** Plan & Map. Type a destination. Show Best, Step-Free, Safest and Cheapest, the map, Lines and Nearby.
3. **Live Trip (60 s).** Live Trip tab. A bus is live on the map. Tap *Change*, pick a stop ahead of the bus. Show Get Ready, then Get Off Now as it arrives.
4. **Wheelchair rider (60 s).** Switch on the Wheelchair profile (Profile). In Live Trip with a stop chosen, press the ramp button. Then show the driver app: *Rider needs a ramp* appears. Tap *I see you*.
5. **Any country, any language (30 s).** Tap the language chip. Switch to Amharic. Header, tabs and Talk button change.
6. **Admin (30 s).** Browser: `/admin/login`.

## Known limits (say them if asked)
- Machine-translated screens are not reviewed by native speakers.
- Only the Assistant header, tabs, Talk button, account and profile screens are translated so far. The Safety page and some Plan & Map text stay in English.
- The demo bus is a replay along a real corridor, not a live fleet.
