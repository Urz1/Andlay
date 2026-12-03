export interface LanguageMeta {
  code: string;
  name: string;
  nativeName: string;
  ttsLocale: string;
  rtl?: boolean;
}

export const SUPPORTED_LANGUAGES = [
  { code: 'en', name: 'English', nativeName: 'English', ttsLocale: 'en-US' },
  { code: 'am', name: 'Amharic', nativeName: 'አማርኛ', ttsLocale: 'am-ET' },
  { code: 'om', name: 'Afaan Oromo', nativeName: 'Afaan Oromoo', ttsLocale: 'om-ET' },
  { code: 'ti', name: 'Tigrigna', nativeName: 'ትግርኛ', ttsLocale: 'ti-ET' },
  { code: 'so', name: 'Somali', nativeName: 'Soomaali', ttsLocale: 'so-SO' },
  { code: 'sw', name: 'Swahili', nativeName: 'Kiswahili', ttsLocale: 'sw-KE' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', ttsLocale: 'ar-SA', rtl: true },
  { code: 'fr', name: 'French', nativeName: 'Français', ttsLocale: 'fr-FR' },
  { code: 'es', name: 'Spanish', nativeName: 'Español', ttsLocale: 'es-ES' },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português', ttsLocale: 'pt-BR' },
  { code: 'zh', name: 'Chinese (Simplified)', nativeName: '简体中文', ttsLocale: 'zh-CN' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', ttsLocale: 'hi-IN' },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা', ttsLocale: 'bn-BD' },
  { code: 'ur', name: 'Urdu', nativeName: 'اردو', ttsLocale: 'ur-PK', rtl: true },
  { code: 'ru', name: 'Russian', nativeName: 'Русский', ttsLocale: 'ru-RU' },
  { code: 'de', name: 'German', nativeName: 'Deutsch', ttsLocale: 'de-DE' },
  { code: 'it', name: 'Italian', nativeName: 'Italiano', ttsLocale: 'it-IT' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語', ttsLocale: 'ja-JP' },
  { code: 'ko', name: 'Korean', nativeName: '한국어', ttsLocale: 'ko-KR' },
  { code: 'tr', name: 'Turkish', nativeName: 'Türkçe', ttsLocale: 'tr-TR' },
  { code: 'fa', name: 'Persian', nativeName: 'فارسی', ttsLocale: 'fa-IR', rtl: true },
  { code: 'id', name: 'Indonesian', nativeName: 'Bahasa Indonesia', ttsLocale: 'id-ID' },
  { code: 'ms', name: 'Malay', nativeName: 'Bahasa Melayu', ttsLocale: 'ms-MY' },
  { code: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt', ttsLocale: 'vi-VN' },
  { code: 'th', name: 'Thai', nativeName: 'ไทย', ttsLocale: 'th-TH' },
  { code: 'tl', name: 'Filipino', nativeName: 'Tagalog', ttsLocale: 'fil-PH' },
  { code: 'ha', name: 'Hausa', nativeName: 'Hausa', ttsLocale: 'ha-NG' },
  { code: 'yo', name: 'Yoruba', nativeName: 'Yorùbá', ttsLocale: 'yo-NG' },
  { code: 'ig', name: 'Igbo', nativeName: 'Igbo', ttsLocale: 'ig-NG' },
  { code: 'zu', name: 'Zulu', nativeName: 'isiZulu', ttsLocale: 'zu-ZA' },
  { code: 'xh', name: 'Xhosa', nativeName: 'isiXhosa', ttsLocale: 'xh-ZA' },
  { code: 'af', name: 'Afrikaans', nativeName: 'Afrikaans', ttsLocale: 'af-ZA' },
  { code: 'rw', name: 'Kinyarwanda', nativeName: 'Ikinyarwanda', ttsLocale: 'rw-RW' },
  { code: 'lg', name: 'Luganda', nativeName: 'Luganda', ttsLocale: 'lg-UG' },
  { code: 'ny', name: 'Chichewa', nativeName: 'Chichewa', ttsLocale: 'ny-MW' },
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்', ttsLocale: 'ta-IN' },
  { code: 'te', name: 'Telugu', nativeName: 'తెలుగు', ttsLocale: 'te-IN' },
  { code: 'mr', name: 'Marathi', nativeName: 'मराठी', ttsLocale: 'mr-IN' },
  { code: 'pa', name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ', ttsLocale: 'pa-IN' },
  { code: 'ne', name: 'Nepali', nativeName: 'नेपाली', ttsLocale: 'ne-NP' },
  { code: 'si', name: 'Sinhala', nativeName: 'සිංහල', ttsLocale: 'si-LK' },
  { code: 'nl', name: 'Dutch', nativeName: 'Nederlands', ttsLocale: 'nl-NL' },
  { code: 'pl', name: 'Polish', nativeName: 'Polski', ttsLocale: 'pl-PL' },
  { code: 'uk', name: 'Ukrainian', nativeName: 'Українська', ttsLocale: 'uk-UA' },
  { code: 'ro', name: 'Romanian', nativeName: 'Română', ttsLocale: 'ro-RO' },
  { code: 'el', name: 'Greek', nativeName: 'Ελληνικά', ttsLocale: 'el-GR' },
  { code: 'cs', name: 'Czech', nativeName: 'Čeština', ttsLocale: 'cs-CZ' },
  { code: 'sv', name: 'Swedish', nativeName: 'Svenska', ttsLocale: 'sv-SE' },
  { code: 'hu', name: 'Hungarian', nativeName: 'Magyar', ttsLocale: 'hu-HU' },
  { code: 'da', name: 'Danish', nativeName: 'Dansk', ttsLocale: 'da-DK' },
  { code: 'fi', name: 'Finnish', nativeName: 'Suomi', ttsLocale: 'fi-FI' },
  { code: 'no', name: 'Norwegian', nativeName: 'Norsk', ttsLocale: 'nb-NO' },
  { code: 'bg', name: 'Bulgarian', nativeName: 'Български', ttsLocale: 'bg-BG' },
  { code: 'sr', name: 'Serbian', nativeName: 'Српски', ttsLocale: 'sr-RS' },
  { code: 'hr', name: 'Croatian', nativeName: 'Hrvatski', ttsLocale: 'hr-HR' },
  { code: 'sk', name: 'Slovak', nativeName: 'Slovenčina', ttsLocale: 'sk-SK' },
] as const satisfies readonly LanguageMeta[];

export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number]['code'];

export function getLanguageMeta(code: SupportedLanguage): LanguageMeta {
  return SUPPORTED_LANGUAGES.find((l) => l.code === code) ?? SUPPORTED_LANGUAGES[0];
}
