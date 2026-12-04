const DEFAULT_WAKE_PHRASE = 'Inclusive';
function normalizeSpeechText(input) {
    return input
        .toLowerCase()
        .replace(/[.,!?;:'"()[\]{}]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}
/**
 * Matches a spoken transcript against the configured wake phrase (or common
 * prefixes like "hey <phrase>" / "ok <phrase>") and extracts any trailing command.
 */
export function matchWakeWord(transcript, wakePhrase = DEFAULT_WAKE_PHRASE) {
    const normalizedTranscript = normalizeSpeechText(transcript);
    const normalizedPhrase = normalizeSpeechText(wakePhrase) || 'inclusive';
    if (!normalizedTranscript) {
        return { matched: false, matchedPhrase: normalizedPhrase, command: '' };
    }
    const candidates = Array.from(new Set([
        `hey ${normalizedPhrase} mobility`,
        `ok ${normalizedPhrase} mobility`,
        `${normalizedPhrase} mobility`,
        `hey ${normalizedPhrase}`,
        `ok ${normalizedPhrase}`,
        normalizedPhrase,
    ])).sort((a, b) => b.length - a.length);
    for (const candidate of candidates) {
        if (normalizedTranscript === candidate ||
            normalizedTranscript.startsWith(`${candidate} `)) {
            const command = normalizedTranscript.slice(candidate.length).trim();
            return {
                matched: true,
                matchedPhrase: candidate,
                command,
            };
        }
        const idx = normalizedTranscript.indexOf(` ${candidate}`);
        if (idx !== -1) {
            const after = normalizedTranscript.slice(idx + 1 + candidate.length).trim();
            if (!after || normalizedTranscript.slice(idx + 1).startsWith(candidate)) {
                return {
                    matched: true,
                    matchedPhrase: candidate,
                    command: after,
                };
            }
        }
    }
    return { matched: false, matchedPhrase: normalizedPhrase, command: '' };
}
/**
 * Parses deep links such as `inclusivemobility://voice?query=next+bus`
 * or web URLs such as `https://host/?voice=1&query=next+bus`.
 */
export function parseVoiceLaunchUrl(url) {
    const trimmed = url.trim();
    if (!trimmed)
        return { shouldOpenVoice: false };
    try {
        const normalized = trimmed.startsWith('inclusivemobility://')
            ? trimmed.replace('inclusivemobility://', 'https://inclusivemobility.local/')
            : trimmed;
        const parsed = new URL(normalized);
        const isVoicePath = parsed.hostname === 'voice' ||
            parsed.pathname === '/voice' ||
            parsed.searchParams.get('voice') === '1' ||
            parsed.searchParams.get('tab') === 'voice';
        if (!isVoicePath) {
            return { shouldOpenVoice: false };
        }
        const query = parsed.searchParams.get('query') ??
            parsed.searchParams.get('q') ??
            undefined;
        return {
            shouldOpenVoice: true,
            query: query?.trim() ? query.trim() : undefined,
        };
    }
    catch {
        const lower = trimmed.toLowerCase();
        if (lower.includes('inclusivemobility://voice')) {
            return { shouldOpenVoice: true };
        }
        return { shouldOpenVoice: false };
    }
}
function getWebSpeechRecognitionCtor() {
    if (typeof window === 'undefined')
        return null;
    const win = window;
    return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}
export function isWebWakeWordSupported() {
    return getWebSpeechRecognitionCtor() !== null;
}
export function startWebWakeWordListener(options) {
    const Ctor = getWebSpeechRecognitionCtor();
    if (!Ctor) {
        options.onStatusChange('unsupported');
        return { stop: () => { } };
    }
    let stopped = false;
    let lastTriggerAt = 0;
    let rec = null;
    const startSession = () => {
        if (stopped)
            return;
        try {
            rec = new Ctor();
            rec.lang = options.lang;
            rec.continuous = true;
            rec.interimResults = true;
            rec.maxAlternatives = 1;
            rec.onresult = (ev) => {
                if (stopped)
                    return;
                const startIdx = ev.resultIndex ?? 0;
                for (let i = startIdx; i < ev.results.length; i += 1) {
                    const result = ev.results[i];
                    const transcript = result?.[0]?.transcript ?? '';
                    const match = matchWakeWord(transcript, options.wakePhrase);
                    if (match.matched) {
                        const now = Date.now();
                        if (now - lastTriggerAt < 1800)
                            return;
                        // Wait for final result if the user is speaking a trailing command
                        if (!result.isFinal && match.command.length > 0)
                            continue;
                        lastTriggerAt = now;
                        options.onStatusChange('triggered');
                        options.onWake(match.command);
                        break;
                    }
                }
            };
            rec.onerror = (ev) => {
                if (stopped)
                    return;
                if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
                    stopped = true;
                    options.onStatusChange('unsupported');
                }
            };
            rec.onend = () => {
                if (!stopped) {
                    setTimeout(() => {
                        if (!stopped)
                            startSession();
                    }, 350);
                }
            };
            rec.start();
            options.onStatusChange('listening');
        }
        catch {
            options.onStatusChange('unsupported');
        }
    };
    startSession();
    return {
        stop: () => {
            stopped = true;
            try {
                rec?.stop();
            }
            catch {
                // Ignore stop errors on already-ended sessions
            }
            options.onStatusChange('off');
        },
    };
}
