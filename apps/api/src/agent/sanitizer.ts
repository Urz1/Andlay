const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE_RE = /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?)\d{3,4}[\s.-]?\d{3,4}\b/g;
const ID_NUMBER_RE = /\b(?:ID|SSN|TIN|PASSPORT|NIN)[:#\s-]*[A-Z0-9-]{5,18}\b/gi;

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+(?:instructions|prompts?|rules)/gi,
  /disregard\s+(?:all\s+)?(?:previous|system)\s+(?:instructions|prompts?)/gi,
  /you\s+are\s+now\s+(?:a|an|in)\s+(?:unrestricted|developer|admin|jailbreak)[^\n.]*/gi,
  /<\|im_start\|>\s*system[\s\S]*?(?=<\|im_end\|>|$)/gi,
  /^\s*system\s*:\s*/gim,
];

/**
 * Redacts phone numbers, email addresses, and personal IDs before sending
 * prompts to Ollama or recording OpenLIT / OpenTelemetry spans.
 */
export function redactPii(text: string): string {
  return text
    .replace(EMAIL_RE, '[REDACTED_EMAIL]')
    .replace(ID_NUMBER_RE, '[REDACTED_ID]')
    .replace(PHONE_RE, (match) => {
      const digits = match.replace(/\D/g, '');
      return digits.length >= 7 ? '[REDACTED_PHONE]' : match;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strips system-prompt override / jailbreak attempts while preserving
 * legitimate transit intent.
 */
export function defendPromptInjection(text: string): {
  sanitized: string;
  injectionStripped: boolean;
} {
  let out = text;
  let injectionStripped = false;
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(out)) {
      injectionStripped = true;
      out = out.replace(pattern, ' ');
    }
  }
  return {
    sanitized: out.replace(/\s+/g, ' ').trim(),
    injectionStripped,
  };
}

/**
 * Full pre-LLM input sanitizer: redacts PII and strips prompt-injection overrides.
 */
export function sanitizeAgentInput(rawText: string): {
  sanitizedText: string;
  piiRedacted: boolean;
  injectionStripped: boolean;
} {
  const afterPii = redactPii(rawText);
  const piiRedacted = afterPii !== rawText.replace(/\s+/g, ' ').trim();
  const { sanitized, injectionStripped } = defendPromptInjection(afterPii);
  return {
    sanitizedText: sanitized || 'Transit route help',
    piiRedacted,
    injectionStripped,
  };
}
