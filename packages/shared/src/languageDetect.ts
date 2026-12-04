import { TRANSIT_I18N } from './i18n.js';
import { SUPPORTED_LANGUAGES, type SupportedLanguage } from './languages.js';

export interface LanguageDetectionResult {
  language: SupportedLanguage;
  confidence: 'high' | 'medium' | 'low';
  script: string;
  matchedTokens: string[];
}

const CORE_LATIN_HINTS: Record<string, string[]> = {
  en: ['the', 'when', 'where', 'next', 'bus', 'route', 'from', 'to', 'wheelchair', 'stop', 'arriving', 'accessible', 'please', 'help'],
  om: ['otoobisii', 'atoobisii', 'yoom', 'eessa', 'gara', 'irraa', 'dhufa', 'gaafa', 'wiilcheer', 'kortoo', 'riqicha', 'imala', 'balaa'],
  so: ['baska', 'goorma', 'xagee', 'halkee', 'imaadaa', 'curyaanka', 'kursiga', 'socdaal', 'degdeg', 'istaag', 'wadada'],
  sw: ['basi', 'lini', 'wapi', 'linalofuata', 'kiti', 'magurudumu', 'kituo', 'njia', 'msaidizi', 'tafadhali'],
  fr: ['prochain', 'quand', 'où', 'fauteuil', 'roulant', 'arrêt', 'itinéraire', 'bonjour', 'merci', 'accessible'],
  es: ['próximo', 'proximo', 'autobús', 'autobus', 'cuándo', 'cuando', 'dónde', 'donde', 'silla', 'ruedas', 'parada', 'llega'],
  pt: ['próximo', 'proximo', 'ônibus', 'onibus', 'quando', 'onde', 'cadeira', 'rodas', 'parada', 'chega'],
  de: ['nächste', 'nachste', 'wann', 'wo', 'rollstuhl', 'haltestelle', 'barrierefrei', 'kommt', 'bitte'],
  it: ['prossimo', 'autobus', 'quando', 'dove', 'sedia', 'rotelle', 'fermata', 'arriva'],
  tr: ['sonraki', 'otobüs', 'otobus', 'ne zaman', 'nerede', 'tekerlekli', 'sandalye', 'durak'],
  id: ['berikutnya', 'kapan', 'dimana', 'kursi', 'roda', 'halte', 'tiba', 'rute'],
  ms: ['seterusnya', 'bila', 'mana', 'kerusi', 'roda', 'hentian', 'laluan'],
  vi: ['xe buýt', 'khi nào', 'ở đâu', 'xe lăn', 'trạm'],
  tl: ['susunod', 'kailan', 'saan', 'wheelchair', 'sakayan'],
  ha: ['mota', 'bas', 'yaushe', 'ina', 'kujerar', 'taimako'],
  yo: ['ọkọ', 'igba wo', 'nibo', 'kẹkẹ'],
  ig: ['ụgbọ', 'olee mgbe', 'ebe', 'oche'],
  zu: ['ibhasi', 'nini', 'kuphi', 'isihlalo'],
  xh: ['ibhasi', 'nini', 'phi', 'isitulo'],
  af: ['volgende', 'wanneer', 'waar', 'rolstoel', 'bushalte'],
  rw: ['bisi', 'ryari', 'he', 'igare'],
  lg: ['baasi', 'ddi', 'wa', 'ekifo'],
  ny: ['basi', 'liti', 'kuti', 'njinga'],
  nl: ['volgende', 'wanneer', 'waar', 'rolstoel', 'halte'],
  pl: ['następny', 'autobus', 'kiedy', 'gdzie', 'wózek', 'przystanek'],
  ro: ['următorul', 'autobuz', 'când', 'unde', 'scaun', 'stație'],
  cs: ['další', 'autobus', 'kdy', 'kde', 'vozík', 'zastávka'],
  sv: ['nästa', 'buss', 'när', 'var', 'rullstol', 'hållplats'],
  hu: ['következő', 'busz', 'mikor', 'hol', 'kerekesszék', 'megálló'],
  da: ['næste', 'bus', 'hvornår', 'hvor', 'kørestol', 'stoppested'],
  fi: ['seuraava', 'bussi', 'milloin', 'missä', 'pyörätuoli', 'pysäkki'],
  no: ['neste', 'buss', 'når', 'hvor', 'rullestol', 'holdeplass'],
  hr: ['sljedeći', 'autobus', 'kada', 'gdje', 'kolica', 'stanica'],
  sk: ['ďalší', 'autobus', 'kedy', 'kde', 'vozík', 'zastávka'],
};

const PLACE_PROPER_NOUNS = new Set([
  'piassa',
  'mexico',
  'megenagna',
  'bole',
  'kality',
  'yeka',
  'ayat',
  'arada',
  'addis',
  'ababa',
]);

let cachedI18nIndex: Map<SupportedLanguage, Set<string>> | null = null;

function getI18nKeywordIndex(): Map<SupportedLanguage, Set<string>> {
  if (cachedI18nIndex) return cachedI18nIndex;
  const map = new Map<SupportedLanguage, Set<string>>();
  for (const meta of SUPPORTED_LANGUAGES) {
    const code = meta.code;
    const pack = TRANSIT_I18N[code];
    const words = new Set<string>(CORE_LATIN_HINTS[code] ?? []);
    if (pack) {
      const sampleText = [pack.defaultWelcome, ...pack.quickPrompts].join(' ').toLowerCase();
      for (const token of sampleText.split(/[^\p{L}\p{N}]+/u)) {
        if (token.length >= 3 && !PLACE_PROPER_NOUNS.has(token)) {
          words.add(token);
        }
      }
    }
    map.set(code, words);
  }
  cachedI18nIndex = map;
  return map;
}

function detectNonLatinScript(
  text: string,
): LanguageDetectionResult | null {
  const lower = text.toLowerCase();

  // Ethiopic (Amharic vs Tigrinya)
  if (/[\u1200-\u137F]/.test(text)) {
    const tiMarkers = ['ኣውቶቡስ', 'መዓስ', 'ኣበይ', 'ሓደጋ', 'ጉዕዞይ', 'ዘይብሉ', 'ኣካፍል', 'ናብ', 'ካብ', 'ክሳብ', 'የቱ'];
    const amMarkers = ['አውቶቡስ', 'መቼ', 'የት', 'አደጋ', 'ጉዞዬን', 'የሌለው', 'አጋራ', 'ወደ', 'ከ', 'ለዊልቼር'];
    const tiHits = tiMarkers.filter((m) => lower.includes(m));
    const amHits = amMarkers.filter((m) => lower.includes(m));
    if (tiHits.length > amHits.length) {
      return { language: 'ti', confidence: 'high', script: 'Ethiopic', matchedTokens: tiHits };
    }
    return {
      language: 'am',
      confidence: 'high',
      script: 'Ethiopic',
      matchedTokens: amHits.length > 0 ? amHits : ['Ethiopic'],
    };
  }

  // Arabic script (Arabic vs Urdu vs Persian)
  if (/[\u0600-\u06FF]/.test(text)) {
    if (/[ٹڈڑںےہ]/.test(text) || lower.includes('کب') || lower.includes('کہاں')) {
      return { language: 'ur', confidence: 'high', script: 'Arabic', matchedTokens: ['Urdu'] };
    }
    if (/[پچژگ]/.test(text) || lower.includes('اتوبوس') || lower.includes('کجا')) {
      return { language: 'fa', confidence: 'high', script: 'Arabic', matchedTokens: ['Persian'] };
    }
    return { language: 'ar', confidence: 'high', script: 'Arabic', matchedTokens: ['Arabic'] };
  }

  // Japanese (Hiragana / Katakana)
  if (/[\u3040-\u30FF]/.test(text)) {
    return { language: 'ja', confidence: 'high', script: 'Japanese', matchedTokens: ['Kana'] };
  }

  // Chinese (CJK Unified Ideographs without Kana)
  if (/[\u4E00-\u9FFF]/.test(text)) {
    return { language: 'zh', confidence: 'high', script: 'Han', matchedTokens: ['Han'] };
  }

  // Korean (Hangul)
  if (/[\uAC00-\uD7AF]/.test(text)) {
    return { language: 'ko', confidence: 'high', script: 'Hangul', matchedTokens: ['Hangul'] };
  }

  // Devanagari (Hindi vs Marathi vs Nepali)
  if (/[\u0900-\u097F]/.test(text)) {
    if (lower.includes('कहिले') || lower.includes('कहाँ') || lower.includes('नेपाली')) {
      return { language: 'ne', confidence: 'high', script: 'Devanagari', matchedTokens: ['Nepali'] };
    }
    if (lower.includes('पुढची') || lower.includes('कुठे') || lower.includes('मराठी')) {
      return { language: 'mr', confidence: 'high', script: 'Devanagari', matchedTokens: ['Marathi'] };
    }
    return { language: 'hi', confidence: 'high', script: 'Devanagari', matchedTokens: ['Devanagari'] };
  }

  if (/[\u0980-\u09FF]/.test(text)) {
    return { language: 'bn', confidence: 'high', script: 'Bengali', matchedTokens: ['Bengali'] };
  }
  if (/[\u0A00-\u0A7F]/.test(text)) {
    return { language: 'pa', confidence: 'high', script: 'Gurmukhi', matchedTokens: ['Gurmukhi'] };
  }
  if (/[\u0B80-\u0BFF]/.test(text)) {
    return { language: 'ta', confidence: 'high', script: 'Tamil', matchedTokens: ['Tamil'] };
  }
  if (/[\u0C00-\u0C7F]/.test(text)) {
    return { language: 'te', confidence: 'high', script: 'Telugu', matchedTokens: ['Telugu'] };
  }
  if (/[\u0D80-\u0DFF]/.test(text)) {
    return { language: 'si', confidence: 'high', script: 'Sinhala', matchedTokens: ['Sinhala'] };
  }
  if (/[\u0E00-\u0E7F]/.test(text)) {
    return { language: 'th', confidence: 'high', script: 'Thai', matchedTokens: ['Thai'] };
  }
  if (/[\u0370-\u03FF]/.test(text)) {
    return { language: 'el', confidence: 'high', script: 'Greek', matchedTokens: ['Greek'] };
  }

  // Cyrillic (Russian vs Ukrainian vs Bulgarian vs Serbian)
  if (/[\u0400-\u04FF]/.test(text)) {
    if (/[іїєґ]/i.test(text)) {
      return { language: 'uk', confidence: 'high', script: 'Cyrillic', matchedTokens: ['Ukrainian'] };
    }
    if (/[ћђљњј]/i.test(text)) {
      return { language: 'sr', confidence: 'high', script: 'Cyrillic', matchedTokens: ['Serbian'] };
    }
    if (lower.includes('кога') || lower.includes('автобусът')) {
      return { language: 'bg', confidence: 'high', script: 'Cyrillic', matchedTokens: ['Bulgarian'] };
    }
    return { language: 'ru', confidence: 'high', script: 'Cyrillic', matchedTokens: ['Cyrillic'] };
  }

  return null;
}

/**
 * Deterministic on-device language detector covering all 56 languages in SUPPORTED_LANGUAGES.
 * Uses Unicode script detection for non-Latin scripts and diacritic + transit-lexicon scoring
 * for Latin-script languages. Falls back to `fallbackLanguage` when confidence is low.
 */
export function detectSpokenLanguage(
  input: string,
  fallbackLanguage: SupportedLanguage = 'en',
): LanguageDetectionResult {
  const trimmed = input.trim();
  if (!trimmed) {
    return {
      language: fallbackLanguage,
      confidence: 'low',
      script: 'Unknown',
      matchedTokens: [],
    };
  }

  const nonLatin = detectNonLatinScript(trimmed);
  if (nonLatin) return nonLatin;

  const lower = trimmed.toLowerCase();
  const tokens = lower
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length >= 2);

  const index = getI18nKeywordIndex();
  const scores = new Map<SupportedLanguage, { score: number; hits: string[] }>();

  const bump = (lang: SupportedLanguage, weight: number, hit: string) => {
    const cur = scores.get(lang) ?? { score: 0, hits: [] };
    cur.score += weight;
    if (!cur.hits.includes(hit)) cur.hits.push(hit);
    scores.set(lang, cur);
  };

  // Diacritic signals
  if (/[ñ¿¡]/i.test(trimmed)) bump('es', 3, 'diacritic:es');
  if (/[ãõ]/i.test(trimmed)) bump('pt', 3, 'diacritic:pt');
  if (/[ğşışİ]/i.test(trimmed)) bump('tr', 3, 'diacritic:tr');
  if (/[ßäöü]/i.test(trimmed)) bump('de', 2, 'diacritic:de');
  if (/[ăâîșț]/i.test(trimmed)) bump('ro', 3, 'diacritic:ro');
  if (/[łśźżąę]/i.test(trimmed)) bump('pl', 3, 'diacritic:pl');
  if (/[řěčů]/i.test(trimmed)) bump('cs', 3, 'diacritic:cs');
  if (/[ơưđảạấầẩẫậ]/i.test(trimmed)) bump('vi', 4, 'diacritic:vi');

  for (const meta of SUPPORTED_LANGUAGES) {
    const words = index.get(meta.code);
    if (!words) continue;
    for (const token of tokens) {
      if (words.has(token)) {
        const hintSet = CORE_LATIN_HINTS[meta.code];
        const weight = hintSet?.includes(token) ? 3 : 1;
        bump(meta.code, weight, token);
      }
    }
  }

  let bestLang: SupportedLanguage = fallbackLanguage;
  let bestScore = 0;
  let bestHits: string[] = [];

  for (const [lang, entry] of scores.entries()) {
    if (
      entry.score > bestScore ||
      (entry.score === bestScore && lang === fallbackLanguage)
    ) {
      bestLang = lang;
      bestScore = entry.score;
      bestHits = entry.hits;
    }
  }

  if (bestScore === 0) {
    return {
      language: fallbackLanguage,
      confidence: 'low',
      script: 'Latin',
      matchedTokens: [],
    };
  }

  return {
    language: bestLang,
    confidence: bestScore >= 4 ? 'high' : 'medium',
    script: 'Latin',
    matchedTokens: bestHits,
  };
}
