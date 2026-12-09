export type LanguageTier = 'core' | 'experimental';

export interface LanguageMeta {
  code: string;
  name: string;
  nativeName: string;
  ttsLocale: string;
  tier: LanguageTier;
  rtl?: boolean;
}

export const SUPPORTED_LANGUAGES = [
  { code: 'en', name: 'English', nativeName: 'English', ttsLocale: 'en-US', tier: 'core' },
  { code: 'am', name: 'Amharic', nativeName: 'አማርኛ', ttsLocale: 'am-ET', tier: 'core' },
  { code: 'om', name: 'Afaan Oromo', nativeName: 'Afaan Oromoo', ttsLocale: 'om-ET', tier: 'core' },
  { code: 'ti', name: 'Tigrinya', nativeName: 'ትግርኛ', ttsLocale: 'ti-ET', tier: 'core' },
  { code: 'so', name: 'Somali', nativeName: 'Soomaali', ttsLocale: 'so-SO', tier: 'core' },
  { code: 'sw', name: 'Swahili', nativeName: 'Kiswahili', ttsLocale: 'sw-KE', tier: 'experimental' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', ttsLocale: 'ar-SA', rtl: true , tier: 'experimental' },
  { code: 'fr', name: 'French', nativeName: 'Français', ttsLocale: 'fr-FR' , tier: 'experimental' },
  { code: 'es', name: 'Spanish', nativeName: 'Español', ttsLocale: 'es-ES' , tier: 'experimental' },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português', ttsLocale: 'pt-BR' , tier: 'experimental' },
  { code: 'zh', name: 'Chinese (Simplified)', nativeName: '简体中文', ttsLocale: 'zh-CN' , tier: 'experimental' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', ttsLocale: 'hi-IN' , tier: 'experimental' },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা', ttsLocale: 'bn-BD' , tier: 'experimental' },
  { code: 'ur', name: 'Urdu', nativeName: 'اردو', ttsLocale: 'ur-PK', rtl: true , tier: 'experimental' },
  { code: 'ru', name: 'Russian', nativeName: 'Русский', ttsLocale: 'ru-RU' , tier: 'experimental' },
  { code: 'de', name: 'German', nativeName: 'Deutsch', ttsLocale: 'de-DE' , tier: 'experimental' },
  { code: 'it', name: 'Italian', nativeName: 'Italiano', ttsLocale: 'it-IT' , tier: 'experimental' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語', ttsLocale: 'ja-JP' , tier: 'experimental' },
  { code: 'ko', name: 'Korean', nativeName: '한국어', ttsLocale: 'ko-KR' , tier: 'experimental' },
  { code: 'tr', name: 'Turkish', nativeName: 'Türkçe', ttsLocale: 'tr-TR' , tier: 'experimental' },
  { code: 'fa', name: 'Persian', nativeName: 'فارسی', ttsLocale: 'fa-IR', rtl: true , tier: 'experimental' },
  { code: 'id', name: 'Indonesian', nativeName: 'Bahasa Indonesia', ttsLocale: 'id-ID' , tier: 'experimental' },
  { code: 'ms', name: 'Malay', nativeName: 'Bahasa Melayu', ttsLocale: 'ms-MY' , tier: 'experimental' },
  { code: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt', ttsLocale: 'vi-VN' , tier: 'experimental' },
  { code: 'th', name: 'Thai', nativeName: 'ไทย', ttsLocale: 'th-TH' , tier: 'experimental' },
  { code: 'tl', name: 'Filipino', nativeName: 'Tagalog', ttsLocale: 'fil-PH' , tier: 'experimental' },
  { code: 'ha', name: 'Hausa', nativeName: 'Hausa', ttsLocale: 'ha-NG' , tier: 'experimental' },
  { code: 'yo', name: 'Yoruba', nativeName: 'Yorùbá', ttsLocale: 'yo-NG' , tier: 'experimental' },
  { code: 'ig', name: 'Igbo', nativeName: 'Igbo', ttsLocale: 'ig-NG' , tier: 'experimental' },
  { code: 'zu', name: 'Zulu', nativeName: 'isiZulu', ttsLocale: 'zu-ZA' , tier: 'experimental' },
  { code: 'xh', name: 'Xhosa', nativeName: 'isiXhosa', ttsLocale: 'xh-ZA' , tier: 'experimental' },
  { code: 'af', name: 'Afrikaans', nativeName: 'Afrikaans', ttsLocale: 'af-ZA' , tier: 'experimental' },
  { code: 'rw', name: 'Kinyarwanda', nativeName: 'Ikinyarwanda', ttsLocale: 'rw-RW' , tier: 'experimental' },
  { code: 'lg', name: 'Luganda', nativeName: 'Luganda', ttsLocale: 'lg-UG' , tier: 'experimental' },
  { code: 'ny', name: 'Chichewa', nativeName: 'Chichewa', ttsLocale: 'ny-MW' , tier: 'experimental' },
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்', ttsLocale: 'ta-IN' , tier: 'experimental' },
  { code: 'te', name: 'Telugu', nativeName: 'తెలుగు', ttsLocale: 'te-IN' , tier: 'experimental' },
  { code: 'mr', name: 'Marathi', nativeName: 'मराठी', ttsLocale: 'mr-IN' , tier: 'experimental' },
  { code: 'pa', name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ', ttsLocale: 'pa-IN' , tier: 'experimental' },
  { code: 'ne', name: 'Nepali', nativeName: 'नेपाली', ttsLocale: 'ne-NP' , tier: 'experimental' },
  { code: 'si', name: 'Sinhala', nativeName: 'සිංහල', ttsLocale: 'si-LK' , tier: 'experimental' },
  { code: 'nl', name: 'Dutch', nativeName: 'Nederlands', ttsLocale: 'nl-NL' , tier: 'experimental' },
  { code: 'pl', name: 'Polish', nativeName: 'Polski', ttsLocale: 'pl-PL' , tier: 'experimental' },
  { code: 'uk', name: 'Ukrainian', nativeName: 'Українська', ttsLocale: 'uk-UA' , tier: 'experimental' },
  { code: 'ro', name: 'Romanian', nativeName: 'Română', ttsLocale: 'ro-RO' , tier: 'experimental' },
  { code: 'el', name: 'Greek', nativeName: 'Ελληνικά', ttsLocale: 'el-GR' , tier: 'experimental' },
  { code: 'cs', name: 'Czech', nativeName: 'Čeština', ttsLocale: 'cs-CZ' , tier: 'experimental' },
  { code: 'sv', name: 'Swedish', nativeName: 'Svenska', ttsLocale: 'sv-SE' , tier: 'experimental' },
  { code: 'hu', name: 'Hungarian', nativeName: 'Magyar', ttsLocale: 'hu-HU' , tier: 'experimental' },
  { code: 'da', name: 'Danish', nativeName: 'Dansk', ttsLocale: 'da-DK' , tier: 'experimental' },
  { code: 'fi', name: 'Finnish', nativeName: 'Suomi', ttsLocale: 'fi-FI' , tier: 'experimental' },
  { code: 'no', name: 'Norwegian', nativeName: 'Norsk', ttsLocale: 'nb-NO' , tier: 'experimental' },
  { code: 'bg', name: 'Bulgarian', nativeName: 'Български', ttsLocale: 'bg-BG' , tier: 'experimental' },
  { code: 'sr', name: 'Serbian', nativeName: 'Српски', ttsLocale: 'sr-RS' , tier: 'experimental' },
  { code: 'hr', name: 'Croatian', nativeName: 'Hrvatski', ttsLocale: 'hr-HR' , tier: 'experimental' },
  { code: 'sk', name: 'Slovak', nativeName: 'Slovenčina', ttsLocale: 'sk-SK' , tier: 'experimental' },
] as const satisfies readonly LanguageMeta[];

export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number]['code'];

export function getLanguageMeta(code: SupportedLanguage): LanguageMeta {
  return SUPPORTED_LANGUAGES.find((l) => l.code === code) ?? SUPPORTED_LANGUAGES[0];
}

export const CORE_LANGUAGES = SUPPORTED_LANGUAGES.filter((l) => l.tier === 'core');

const COUNTRY_LANGUAGE_MAP: Array<{ match: RegExp; codes: SupportedLanguage[] }> = [
  { match: /rwanda|kigali/i, codes: ['en', 'rw', 'fr', 'sw'] },
  { match: /kenya|nairobi|mombasa/i, codes: ['en', 'sw'] },
  { match: /uganda|kampala/i, codes: ['en', 'lg', 'sw'] },
  { match: /tanzania|dar es salaam|dodoma/i, codes: ['en', 'sw'] },
  { match: /ethiopia|addis|dire dawa|hawassa|adama|mekelle|bahir dar/i, codes: ['en', 'am', 'om', 'ti', 'so'] },
  { match: /somalia|mogadishu|hargeisa|djibouti/i, codes: ['en', 'so', 'ar', 'fr'] },
  { match: /nigeria|lagos|abuja/i, codes: ['en', 'ha', 'yo', 'ig'] },
  { match: /south africa|johannesburg|cape town|durban/i, codes: ['en', 'zu', 'xh', 'af'] },
  { match: /egypt|cairo|morocco|tunisia|algeria|sudan|saudi|uae|jordan/i, codes: ['en', 'ar', 'fr'] },
  { match: /france|paris|senegal|dakar|ivory coast|abidjan|cameroon|benin|togo|mali/i, codes: ['en', 'fr'] },
  { match: /spain|mexico|colombia|argentina|peru|chile|madrid|bogota/i, codes: ['en', 'es'] },
  { match: /brazil|portugal|angola|mozambique|sao paulo|lisbon/i, codes: ['en', 'pt'] },
  { match: /india|delhi|mumbai|bangalore/i, codes: ['en', 'hi', 'ta', 'te', 'mr'] },
  { match: /malawi|lilongwe|blantyre/i, codes: ['en', 'ny'] },
];

/**
 * Returns the region-appropriate quick languages for the active city
 * so non-Ethiopian cities (e.g. Kigali, Nairobi, Kampala) surface their own local languages first.
 */
export function getCityQuickLanguages(city?: {
  id?: string;
  name?: string;
  country?: string;
  defaultLanguage?: string;
}): LanguageMeta[] {
  const haystack = `${city?.id ?? ''} ${city?.name ?? ''} ${city?.country ?? ''}`;
  const matched = COUNTRY_LANGUAGE_MAP.find((entry) => entry.match.test(haystack));
  const codes: SupportedLanguage[] = matched
    ? [...matched.codes]
    : ['en', 'fr', 'sw', 'ar', 'es'];

  if (city?.defaultLanguage) {
    const def = city.defaultLanguage as SupportedLanguage;
    if (!codes.includes(def) && SUPPORTED_LANGUAGES.some((l) => l.code === def)) {
      codes.splice(1, 0, def);
    }
  }

  return codes
    .map((code) => getLanguageMeta(code))
    .filter((item, idx, arr) => arr.findIndex((x) => x.code === item.code) === idx);
}
