/**
 * 3GPP TS 23.038 / TS 22.090 USSD payload validation & automatic pagination.
 *
 * - GSM-7 encoding: 160 characters max (140 octets / 160 septets).
 * - UCS-2 (16-bit) encoding (required for Ge'ez / Amharic / Tigrinya and non-GSM-7 Unicode):
 *   strict 80-character limit (160 octets max at 2 bytes per code unit).
 */

export type UssdEncoding = 'GSM-7' | 'UCS-2';

export const USSD_MAX_OCTETS = 160;
export const USSD_GSM7_MAX_CHARS = 160;
export const USSD_UCS2_MAX_CHARS = 80;

// Standard GSM 03.38 7-bit basic character set (printable subset + newline/CR)
const GSM7_BASIC_CHAR_RE =
  /^[@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&'()*+,\-./0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà]*$/;

// Ge'ez Unicode block (U+1200–U+137F + Ethiopic Supplement/Extended)
const GEEZ_CHAR_RE = /[\u1200-\u139F\u2D80-\u2DDF\uAB00-\uAB2F]/;

export interface UssdValidationResult {
  valid: boolean;
  encoding: UssdEncoding;
  containsGeez: boolean;
  charCount: number;
  byteCount: number;
  maxChars: number;
  maxBytes: number;
  remainingChars: number;
  requiresPagination: boolean;
  errors: string[];
}

export function detectUssdEncoding(text: string): UssdEncoding {
  return GSM7_BASIC_CHAR_RE.test(text) ? 'GSM-7' : 'UCS-2';
}

export function computeUssdByteCount(text: string, encoding: UssdEncoding): number {
  if (encoding === 'UCS-2') {
    return text.length * 2;
  }
  return Math.ceil((text.length * 7) / 8);
}

/**
 * Validates a USSD payload against 3GPP TS 23.038 / TS 22.090 byte & character budgets.
 */
export function validateUssdPayload(text: string): UssdValidationResult {
  const encoding = detectUssdEncoding(text);
  const containsGeez = GEEZ_CHAR_RE.test(text);
  const charCount = text.length;
  const maxChars = encoding === 'UCS-2' ? USSD_UCS2_MAX_CHARS : USSD_GSM7_MAX_CHARS;
  const byteCount = computeUssdByteCount(text, encoding);
  const maxBytes = encoding === 'UCS-2' ? USSD_MAX_OCTETS : 140;
  const remainingChars = maxChars - charCount;
  const requiresPagination = charCount > maxChars || byteCount > maxBytes;
  const errors: string[] = [];

  if (charCount === 0) {
    errors.push('USSD payload cannot be empty.');
  }
  if (charCount > maxChars) {
    errors.push(
      `${encoding} payload (${charCount} chars / ${byteCount} octets) exceeds strict 3GPP ${maxChars}-char (${maxBytes}-octet) limit; pagination required.`,
    );
  }

  return {
    valid: errors.length === 0,
    encoding,
    containsGeez,
    charCount,
    byteCount,
    maxChars,
    maxBytes,
    remainingChars,
    requiresPagination,
    errors,
  };
}

/**
 * Validates a USSD dialing string such as `*889#` or `*889*1*2#`.
 */
export function validateUssdDialCode(dialCode: string): boolean {
  return /^\*[0-9]{2,4}(\*[0-9A-Za-z]+)*#$/.test(dialCode.trim());
}

/**
 * Automatically splits any USSD payload into 3GPP-compliant pages
 * (<= 80 chars / <= 160 octets for UCS-2 / Ge'ez; <= 160 chars for GSM-7).
 */
export function paginateUssdPayload(
  text: string,
  options: { includePageIndicator?: boolean } = {},
): { encoding: UssdEncoding; maxCharsPerPage: number; pages: string[] } {
  const normalized = text.trim();
  const encoding = detectUssdEncoding(normalized);
  const maxCharsPerPage = encoding === 'UCS-2' ? USSD_UCS2_MAX_CHARS : USSD_GSM7_MAX_CHARS;
  const includeIndicator = options.includePageIndicator ?? true;

  if (!normalized) {
    return { encoding, maxCharsPerPage, pages: [] };
  }

  if (normalized.length <= maxCharsPerPage) {
    return { encoding, maxCharsPerPage, pages: [normalized] };
  }

  // Reserve room for " (9/9)" suffix when paginating
  const reserve = includeIndicator ? 6 : 0;
  const chunkLimit = Math.max(10, maxCharsPerPage - reserve);
  const rawChunks: string[] = [];

  let cursor = 0;
  while (cursor < normalized.length) {
    let end = Math.min(cursor + chunkLimit, normalized.length);
    if (end < normalized.length) {
      const lastSpace = normalized.lastIndexOf(' ', end);
      if (lastSpace > cursor + Math.floor(chunkLimit * 0.4)) {
        end = lastSpace;
      }
    }
    const slice = normalized.slice(cursor, end).trim();
    if (slice) {
      rawChunks.push(slice);
    }
    cursor = end;
    while (cursor < normalized.length && normalized[cursor] === ' ') {
      cursor++;
    }
  }

  const total = rawChunks.length;
  const pages = rawChunks.map((chunk, idx) => {
    if (!includeIndicator || total <= 1) return chunk.slice(0, maxCharsPerPage);
    const suffix = ` (${idx + 1}/${total})`;
    const allowed = maxCharsPerPage - suffix.length;
    return `${chunk.slice(0, allowed)}${suffix}`;
  });

  return { encoding, maxCharsPerPage, pages };
}
