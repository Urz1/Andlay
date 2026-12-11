// Fixes what a general speech recogniser gets wrong for local place names, using the
// stop names of the active city as the vocabulary.

export function buildSpeechVocabulary(
  stops: Array<{ name: string }>,
  aliases: Record<string, string> = {},
  limit = 100,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (raw: string) => {
    const v = raw.replace(/\s+/g, ' ').trim();
    const k = v.toLowerCase();
    if (v.length < 3 || seen.has(k)) return;
    seen.add(k);
    out.push(v);
  };
  for (const a of Object.keys(aliases)) add(a);
  for (const s of stops) {
    // "Marathon Motor (Megenagna)" gives both the full name and "Megenagna".
    const m = s.name.match(/^(.*?)\s*\((.*)\)\s*$/);
    if (m) {
      add(m[2]);
      add(m[1]);
    } else add(s.name);
    if (out.length >= limit * 4) break;
  }
  return out.slice(0, limit);
}

/** Rough sound key: drops vowels after the first letter, merges similar consonants and doubles. */
function soundKey(s: string): string {
  const t = s
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/ph/g, 'f')
    .replace(/[ck]/g, 'k')
    .replace(/[gq]/g, 'g')
    .replace(/[sz]/g, 's')
    .replace(/[dt]/g, 't')
    .replace(/[bp]/g, 'b')
    .replace(/(.)\1+/g, '$1');
  return t.charAt(0) + t.slice(1).replace(/[aeiouyhw]/g, '');
}

function lev(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
  return dp[a.length][b.length];
}

export function similarity(a: string, b: string): number {
  const ka = soundKey(a);
  const kb = soundKey(b);
  if (!ka || !kb) return 0;
  const sound = 1 - lev(ka, kb) / Math.max(ka.length, kb.length);
  const na = a.toLowerCase().replace(/[^a-z]/g, '');
  const nb = b.toLowerCase().replace(/[^a-z]/g, '');
  const spell = 1 - lev(na, nb) / Math.max(na.length, nb.length, 1);
  return Math.max(sound * 0.9, spell);
}

const LEAD = /^(.*\b(?:to|towards?|at|from|near|reach|for)\s+)(.+)$/i;

/**
 * Picks the best of the recogniser's alternatives. If the words after "to / at / from" sound like a
 * known stop, that stop name is put in their place. Otherwise the first alternative is returned.
 */
export function correctTranscript(alternatives: string[], vocabulary: string[], minScore = 0.72): string {
  const alts = alternatives.map((s) => s.trim()).filter(Boolean);
  if (alts.length === 0) return '';
  let best: { text: string; score: number } | null = null;
  for (const alt of alts) {
    const m = alt.match(LEAD);
    const head = m ? m[1] : '';
    const tail = (m ? m[2] : alt).replace(/[?.!]+$/, '');
    for (const v of vocabulary) {
      const score = similarity(tail, v);
      if (score >= minScore && (!best || score > best.score)) {
        best = { text: m ? `${head}${v}` : v, score };
      }
    }
  }
  return best ? best.text : alts[0];
}
