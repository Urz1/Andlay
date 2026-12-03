import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CORE_LANGUAGES,
  parseTransitIntent,
  SUPPORTED_LANGUAGES,
  type VoiceIntentType,
} from '../index.js';

interface QueryCase {
  text: string;
  intent: VoiceIntentType;
  requireStepFree?: boolean;
}

const CORE_LANGUAGE_QUERIES: Record<string, QueryCase[]> = {
  en: [
    { text: 'Which bus goes from Piassa to Jemo?', intent: 'FIND_ROUTE' },
    { text: 'Find a route to Yeka Abado', intent: 'FIND_ROUTE' },
    { text: 'Which wheelchair accessible bus goes from Piassa to Jemo?', intent: 'FIND_ROUTE', requireStepFree: true },
    { text: 'I need a step-free bus with a ramp', intent: 'ACCESSIBILITY_CHECK', requireStepFree: true },
    { text: 'When is the next bus arriving?', intent: 'NEXT_BUS_ETA' },
    { text: 'How long until the next bus?', intent: 'NEXT_BUS_ETA' },
    { text: 'Alert me 2 stops before my stop', intent: 'ONBOARD_ALERTS' },
    { text: 'Report a blocked sidewalk at this stop', intent: 'REPORT_BARRIER' },
    { text: 'SOS share my trip with my caregiver', intent: 'SOS_SHARE' },
  ],
  am: [
    { text: 'ከፒያሳ ወደ ጀሞ የሚሄድ አውቶቡስ መስመር የቱ ነው?', intent: 'FIND_ROUTE' },
    { text: 'ወደ የካ አባዶ የሚወስድ መስመር አሳየኝ', intent: 'FIND_ROUTE' },
    { text: 'ከፒያሳ ወደ ጀሞ ለዊልቼር ምቹ አውቶቡስ የቱ ነው?', intent: 'FIND_ROUTE', requireStepFree: true },
    { text: 'ደረጃ የሌለው ለዊልቼር ምቹ አውቶቡስ እፈልጋለሁ', intent: 'ACCESSIBILITY_CHECK', requireStepFree: true },
    { text: 'ቀጣዩ አውቶቡስ መቼ ይደርሳል?', intent: 'NEXT_BUS_ETA' },
    { text: 'አውቶቡሱ መቼ ነው የሚደርሰው?', intent: 'NEXT_BUS_ETA' },
    { text: 'ከመውረጃዬ 2 ማቆሚያ በፊት አሳውቀኝ', intent: 'ONBOARD_ALERTS' },
    { text: 'በዚህ ማቆሚያ የተዘጋ መንገድ ሪፖርት አድርግ', intent: 'REPORT_BARRIER' },
    { text: 'አደጋ ጉዞዬን አጋራ', intent: 'SOS_SHARE' },
  ],
  om: [
    { text: 'Piassa irraa gara Jemo sarara otobusii kami?', intent: 'FIND_ROUTE' },
    { text: 'Otobusiin gara Yeka Abado deemu kami?', intent: 'FIND_ROUTE' },
    { text: 'Piassa irraa gara Jemo otobusiin wiilcheeraaf mijatu kami?', intent: 'FIND_ROUTE', requireStepFree: true },
    { text: 'Otobusii kortoo hin qabne fi riqicha wiilcheeraa qabu barbaada', intent: 'ACCESSIBILITY_CHECK', requireStepFree: true },
    { text: 'Otobusiin itti aanu yoom dhufa?', intent: 'NEXT_BUS_ETA' },
    { text: 'Otobusiin yoom ga’a?', intent: 'NEXT_BUS_ETA' },
    { text: 'Buufata koo dura buufata 2tti na beeksisi', intent: 'ONBOARD_ALERTS' },
    { text: 'Buufata kanatti daandii cufame gabaasi', intent: 'REPORT_BARRIER' },
    { text: 'Balaa imala koo qoodi', intent: 'SOS_SHARE' },
  ],
  ti: [
    { text: 'ካብ ፒያሳ ናብ ጀሞ ዝኸይድ መስመር ኣውቶቡስ ኣየናይ እዩ?', intent: 'FIND_ROUTE' },
    { text: 'ናብ የካ ኣባዶ ዝወስድ መስመር ኣርእየኒ', intent: 'FIND_ROUTE' },
    { text: 'ካብ ፒያሳ ናብ ጀሞ ንዊልቼር ምቹእ ኣውቶቡስ ኣየናይ እዩ?', intent: 'FIND_ROUTE', requireStepFree: true },
    { text: 'ደረጃ ዘይብሉ ንዊልቼር ምቹእ ኣውቶቡስ ይደሊ', intent: 'ACCESSIBILITY_CHECK', requireStepFree: true },
    { text: 'ዝቕጽል ኣውቶቡስ መዓስ ይበጽሕ?', intent: 'NEXT_BUS_ETA' },
    { text: 'ኣውቶቡስ መዓስ እዩ ዝበጽሕ?', intent: 'NEXT_BUS_ETA' },
    { text: 'ቅድሚ ምውራደይ 2 ማቆሚ ኣፍልጠኒ', intent: 'ONBOARD_ALERTS' },
    { text: 'ኣብዚ ማቆሚ ዝተዓጽወ መንገዲ ሓብር', intent: 'REPORT_BARRIER' },
    { text: 'ሓደጋ ጉዕዞይ ኣካፍል', intent: 'SOS_SHARE' },
  ],
  so: [
    { text: 'Bas kee baa taga Piassa ilaa Jemo?', intent: 'FIND_ROUTE' },
    { text: 'Bas aadaya Yeka Abado ii sheeg', intent: 'FIND_ROUTE' },
    { text: 'Bas u diyaarsan kursiga curyaanka oo Piassa ilaa Jemo taga?', intent: 'FIND_ROUTE', requireStepFree: true },
    { text: 'Waxaan rabaa bas jaranjaro la’aan ah oo kursiga curyaanka ku habboon', intent: 'ACCESSIBILITY_CHECK', requireStepFree: true },
    { text: 'Goorma ayuu baska xiga imanayaa?', intent: 'NEXT_BUS_ETA' },
    { text: 'Goorma ayuu basku imanayaa?', intent: 'NEXT_BUS_ETA' },
    { text: 'I ogeysii 2 joogsi ka hor inta aanan degin', intent: 'ONBOARD_ALERTS' },
    { text: 'Ka warbixi waddo xiran joogsigan', intent: 'REPORT_BARRIER' },
    { text: 'Degdeg la wadaag safarka', intent: 'SOS_SHARE' },
  ],
};

test('core languages have 5 entries and non-core languages are marked experimental', () => {
  assert.equal(CORE_LANGUAGES.length, 5);
  assert.deepEqual(
    CORE_LANGUAGES.map((l) => l.code),
    ['en', 'am', 'om', 'ti', 'so'],
  );
  const experimental = SUPPORTED_LANGUAGES.filter((l) => l.tier === 'experimental');
  assert.ok(experimental.length > 0);
});

for (const [lang, cases] of Object.entries(CORE_LANGUAGE_QUERIES)) {
  test(`parseTransitIntent handles ${cases.length} realistic ${lang} queries`, () => {
    assert.ok(cases.length >= 8);
    for (const c of cases) {
      const parsed = parseTransitIntent(c.text);
      assert.equal(parsed.intent, c.intent, `Failed on [${lang}]: ${c.text}`);
      if (c.requireStepFree) {
        assert.equal(parsed.requireStepFree, true, `Expected step-free on [${lang}]: ${c.text}`);
      }
    }
  });
}
