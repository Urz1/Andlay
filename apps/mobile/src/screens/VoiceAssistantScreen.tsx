import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  buildApproachingBusSummary,
  buildEtaEstimate,
  CORE_LANGUAGES,
  detectSpokenLanguage,
  filterRoutesForProfiles,
  findApproachingBusesForStop,
  formatEtaSourceLabel,
  formatFareDisplay,
  getLanguageMeta,
  getRoutePatterns,
  parseTransitIntent,
  planAccessibleTrip,
  TRANSIT_I18N,
  type ApproachingBusNotice,
  type PlannedTrip,
} from '@inclusive-mobility/shared';
import { useAccessibility } from '../context/AccessibilityContext';
import { JourneyMapCard } from '../components/JourneyMapCard';
import { announceMultimodal } from '../services/SpeechService';
import { COLORS, RADIUS, SHADOW } from '../theme/tokens';

interface SpeechRecResultEvent {
  results: { [index: number]: { [index: number]: { transcript: string } } };
}

interface WebSpeechRecognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: SpeechRecResultEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  detectedLangLabel?: string;
  approachingBuses?: ApproachingBusNotice[];
  plan?: PlannedTrip | null;
  fallbackNotice?: string;
}

interface VoiceAssistantScreenProps {
  onNavigateToRoutes: () => void;
  onNavigateToOnboard: () => void;
}

export function VoiceAssistantScreen({
  onNavigateToRoutes,
  onNavigateToOnboard,
}: VoiceAssistantScreenProps) {
  const {
    cityPack,
    profiles,
    etas,
    t,
    language,
    setLanguage,
    setSelectedStopId,
    setIsDictating,
    pendingVoiceCommand,
    setPendingVoiceCommand,
  } = useAccessibility();

  const [query, setQuery] = useState('');
  const [listening, setListening] = useState(false);
  const [micNotice, setMicNotice] = useState<string | null>(null);
  const scrollRef = useRef<ScrollView | null>(null);
  const handleAskRef = useRef<(rawInput: string) => Promise<void>>(async () => {});
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: `${t.defaultWelcome} (${cityPack.city.name})`,
    },
  ]);

  useEffect(() => {
    setMessages([
      {
        id: `welcome-${cityPack.city.id}`,
        role: 'assistant',
        text: `${t.defaultWelcome} (${cityPack.city.name})`,
      },
    ]);
  }, [cityPack.city.id, cityPack.city.name]);

  const etaByRouteId = useMemo(
    () => new Map(etas.map((e) => [e.routeId, e])),
    [etas],
  );
  const stopsById = useMemo(
    () => new Map(cityPack.stops.map((s) => [s.id, s])),
    [cityPack.stops],
  );

  const cityQuickPrompts = useMemo(() => {
    const preset = cityPack.city.demoRoutePresets?.[0];
    const fallbackOrig =
      preset?.[0] ?? cityPack.stops.find((s) => s.nameStatus !== 'unknown')?.name;
    const fallbackDest =
      preset?.[1] ??
      cityPack.stops.filter((s) => s.nameStatus !== 'unknown')[1]?.name;
    return t.quickPrompts.map((prompt, idx) => {
      if (
        idx === 1 &&
        cityPack.city.id !== 'addis-central-spine' &&
        fallbackOrig &&
        fallbackDest
      ) {
        return `Which wheelchair accessible bus goes from ${fallbackOrig} to ${fallbackDest}?`;
      }
      return prompt;
    });
  }, [t.quickPrompts, cityPack]);

  const handleAsk = async (rawInput: string) => {
    const text = rawInput.trim();
    if (!text) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text,
    };
    setQuery('');

    const detected = detectSpokenLanguage(text, language);
    const effectiveLang =
      detected.confidence !== 'low' ? detected.language : language;
    const activeT = TRANSIT_I18N[effectiveLang] ?? t;
    if (effectiveLang !== language) {
      setLanguage(effectiveLang);
    }
    const langMeta = getLanguageMeta(effectiveLang);

    const parsed = parseTransitIntent(text, cityPack.city.stopAliases);
    const activeProfiles =
      parsed.requireStepFree && !profiles.includes('step_free')
        ? [...profiles, 'step_free' as const]
        : profiles;

    const matchingRoutes = filterRoutesForProfiles(
      cityPack.routes,
      stopsById,
      activeProfiles,
    );

    let reply = '';
    let planResult: PlannedTrip | null = null;
    let approachingBuses: ApproachingBusNotice[] = [];
    const isDemo = Boolean((cityPack.city as { demo?: boolean }).demo);

    if (parsed.intent === 'FIND_ROUTE' || parsed.intent === 'ACCESSIBILITY_CHECK') {
      const lower = text.toLowerCase();
      const preference =
        lower.includes('cheap') || lower.includes('fare') || lower.includes('budget')
          ? 'affordability'
          : lower.includes('safe')
            ? 'safety'
            : parsed.requireStepFree
              ? 'accessibility'
              : 'balanced';
      const plan = planAccessibleTrip({
        pack: cityPack,
        profiles: activeProfiles,
        originQuery: parsed.originQuery,
        destinationQuery: parsed.destinationQuery,
        preference,
      });
      planResult = plan;
      approachingBuses = findApproachingBusesForStop({
        pack: cityPack,
        originStopId: plan.stops[0]?.id,
        originQuery: parsed.originQuery,
        destinationQuery: parsed.destinationQuery,
        etas,
        profiles: activeProfiles,
        limit: 4,
      });
      const approachingSummary =
        approachingBuses.length > 0
          ? ` ${buildApproachingBusSummary(approachingBuses)}`
          : '';

      if (plan.kind === 'transit_route' && plan.route) {
        const primaryStopId =
          getRoutePatterns(plan.route)[0]?.stopIds[0] ?? plan.route.stopIds[0];
        const liveEta =
          etaByRouteId.get(plan.route.id) ??
          buildEtaEstimate({
            route: plan.route,
            stopId: primaryStopId,
            isDemo,
          });
        const sourceWords = formatEtaSourceLabel(liveEta.dataSource);
        const fareInfo =
          typeof plan.totalFare === 'number'
            ? ` Fare: ${formatFareDisplay(plan.totalFare, plan.currency ?? cityPack.city.currency, plan.fareSource)}.`
            : '';
        const warnInfo =
          plan.accessibilityStatus === 'unaudited'
            ? ' Note: stop accessibility is unaudited.'
            : '';
        reply = `${plan.recommendationReason ? plan.recommendationReason + ' ' : ''}${plan.guidanceSteps.join(' ')}${fareInfo}${warnInfo} ${activeT.etaSummary(plan.route.code, liveEta.minutesAway, plan.route.vehicleAccessibility.audioStopAnnouncements)} Source: ${sourceWords}.${approachingSummary}`;
      } else {
        reply = `${plan.guidanceSteps.join(' ')} (${plan.fallbackModes.join(', ')})${approachingSummary}`;
      }
    } else if (parsed.intent === 'NEXT_BUS_ETA') {
      approachingBuses = findApproachingBusesForStop({
        pack: cityPack,
        originQuery: parsed.originQuery,
        destinationQuery: parsed.destinationQuery,
        etas,
        profiles: activeProfiles,
        limit: 4,
      });
      if (approachingBuses.length > 0) {
        reply = buildApproachingBusSummary(approachingBuses);
      } else {
        const top = matchingRoutes[0] ?? cityPack.routes[0];
        if (top) {
          const topStopId = getRoutePatterns(top)[0]?.stopIds[0] ?? top.stopIds[0];
          const eta =
            etaByRouteId.get(top.id) ??
            buildEtaEstimate({
              route: top,
              stopId: topStopId,
              isDemo,
            });
          const sourceWords = formatEtaSourceLabel(eta.dataSource);
          reply = `${activeT.etaSummary(top.code, eta.minutesAway, top.vehicleAccessibility.audioStopAnnouncements)} Source: ${sourceWords}.`;
        } else {
          reply = activeT.noStepFreeMatch;
        }
      }
    } else if (parsed.intent === 'ONBOARD_ALERTS') {
      reply =
        'Switch to Live Trip to start 400m prepare and 180m alight-now audio and haptic alerts.';
    } else if (parsed.intent === 'REPORT_BARRIER') {
      reply =
        'Open Safety to log a barrier with photo/description for OPD verification.';
    } else if (parsed.intent === 'SOS_SHARE') {
      reply =
        'Open Safety and tap Share Live Trip / Caregiver SOS to send your current corridor.';
    } else {
      reply = `${activeT.defaultWelcome}`;
    }

    const result = await announceMultimodal({
      message: reply,
      profiles: activeProfiles,
      language: activeT.ttsLocale,
      haptic: 'arrival',
    });

    const botMsg: ChatMessage = {
      id: `a-${Date.now()}`,
      role: 'assistant',
      text: reply,
      detectedLangLabel:
        detected.confidence !== 'low'
          ? `${langMeta.nativeName} (${langMeta.code})`
          : undefined,
      approachingBuses: approachingBuses.length > 0 ? approachingBuses : undefined,
      plan: planResult,
      fallbackNotice: result.fallbackNotice,
    };

    setMessages((prev) => [...prev, userMsg, botMsg]);
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
  };

  handleAskRef.current = handleAsk;

  useEffect(() => {
    if (!pendingVoiceCommand) return;
    const cmd = pendingVoiceCommand;
    setPendingVoiceCommand(null);
    void handleAskRef.current(cmd);
  }, [pendingVoiceCommand, setPendingVoiceCommand]);

  const handleVoiceMic = () => {
    setMicNotice(null);
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const win = window as unknown as {
        SpeechRecognition?: new () => WebSpeechRecognition;
        webkitSpeechRecognition?: new () => WebSpeechRecognition;
      };
      const SpeechRec = win.SpeechRecognition ?? win.webkitSpeechRecognition;
      if (SpeechRec) {
        setIsDictating(true);
        setListening(true);
        // Small delay lets background wake-word SpeechRecognition release the mic cleanly
        setTimeout(() => {
          try {
            const rec = new SpeechRec();
            rec.lang = t.ttsLocale;
            rec.interimResults = false;
            rec.maxAlternatives = 1;
            rec.onresult = (ev) => {
              const transcript = ev.results?.[0]?.[0]?.transcript ?? '';
              setQuery(transcript);
              setListening(false);
              setIsDictating(false);
              if (transcript) void handleAskRef.current(transcript);
            };
            rec.onerror = () => {
              setListening(false);
              setIsDictating(false);
              setMicNotice('Microphone input unavailable or no speech detected. Tap to retry or type below.');
            };
            rec.onend = () => {
              setListening(false);
              setIsDictating(false);
            };
            rec.start();
          } catch {
            setListening(false);
            setIsDictating(false);
            setMicNotice('Could not start microphone in this browser.');
          }
        }, 120);
        return;
      }
    }
    const fallbackPrompt = cityQuickPrompts[0];
    setQuery(fallbackPrompt);
    void handleAsk(fallbackPrompt);
  };

  return (
    <View style={styles.root}>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.chatList}
        showsVerticalScrollIndicator={false}
      >
        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          return (
            <View
              key={msg.id}
              style={[
                styles.bubbleWrap,
                isUser ? styles.bubbleWrapUser : styles.bubbleWrapBot,
              ]}
            >
              <View style={[styles.bubble, isUser ? styles.bubbleUser : styles.bubbleBot]}>
                {msg.detectedLangLabel && !isUser && (
                  <Text style={styles.langDetectedBadge}>
                    Auto-detected · {msg.detectedLangLabel}
                  </Text>
                )}
                <Text
                  style={[
                    styles.bubbleText,
                    isUser ? styles.bubbleTextUser : styles.bubbleTextBot,
                    msg.fallbackNotice ? styles.largeText : undefined,
                    t.rtl && styles.rtlText,
                  ]}
                >
                  {msg.text}
                </Text>
                {msg.fallbackNotice && (
                  <Text style={styles.fallbackNotice}>{msg.fallbackNotice}</Text>
                )}
              </View>

              {msg.approachingBuses && msg.approachingBuses.length > 0 && (
                <View style={styles.approachingCard}>
                  <Text style={styles.approachingTitle}>
                    APPROACHING BUSES &amp; CORRIDORS
                  </Text>
                  {msg.approachingBuses.map((bus) => (
                    <View key={`${bus.route.id}-${bus.patternId}`} style={styles.approachingRow}>
                      <View
                        style={[
                          styles.approachingBadge,
                          { backgroundColor: bus.route.colorHex || COLORS.primary },
                        ]}
                      >
                        <Text style={styles.approachingBadgeText}>{bus.route.code}</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.approachingLine}>
                          {bus.etaMinutes} min · {bus.passesThroughDestination ? 'Serves your destination' : 'Passing by'}
                        </Text>
                        <Text style={styles.approachingSub} numberOfLines={2}>
                          Via {bus.onwardStopNames.slice(0, 4).join(' → ')}
                        </Text>
                      </View>
                    </View>
                  ))}
                </View>
              )}

              {msg.plan && msg.plan.stops.length > 0 && (
                <View style={styles.planAttach}>
                  <JourneyMapCard
                    legs={msg.plan.legs}
                    stops={msg.plan.stops}
                    hazards={cityPack.hazards}
                  />
                  <View style={styles.planActions}>
                    <Pressable
                      style={styles.planActionBtn}
                      onPress={onNavigateToRoutes}
                      accessibilityRole="button"
                    >
                      <Ionicons name="options-outline" size={14} color={COLORS.primary} />
                      <Text style={styles.planActionText}>Open in Planner</Text>
                    </Pressable>
                    <Pressable
                      style={styles.planActionBtnPrimary}
                      onPress={() => {
                        const dest = msg.plan!.stops[msg.plan!.stops.length - 1];
                        if (dest) setSelectedStopId(dest.id);
                        onNavigateToOnboard();
                      }}
                      accessibilityRole="button"
                    >
                      <Ionicons name="navigate" size={14} color={COLORS.white} />
                      <Text style={styles.planActionPrimaryText}>Start Live Trip</Text>
                    </Pressable>
                  </View>
                </View>
              )}
            </View>
          );
        })}
      </ScrollView>

      <View style={styles.composerArea}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.langQuickStrip}
        >
          {CORE_LANGUAGES.map((langItem) => {
            const active = langItem.code === language;
            return (
              <Pressable
                key={langItem.code}
                style={[styles.langChip, active && styles.langChipActive]}
                onPress={() => setLanguage(langItem.code)}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                accessibilityLabel={`Voice language ${langItem.name}`}
              >
                <Text style={active ? styles.langChipTextActive : styles.langChipText}>
                  {langItem.nativeName}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
        {micNotice && (
          <Text style={styles.micNoticeText} accessibilityLiveRegion="polite">
            {micNotice}
          </Text>
        )}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.promptStrip}
        >
          {cityQuickPrompts.map((prompt) => (
            <Pressable
              key={prompt}
              style={styles.promptChip}
              onPress={() => void handleAsk(prompt)}
              accessibilityRole="button"
              accessibilityLabel={`Ask: ${prompt}`}
            >
              <Text style={[styles.promptChipText, t.rtl && styles.rtlText]}>
                {prompt}
              </Text>
            </Pressable>
          ))}
        </ScrollView>

        <View style={styles.composerRow}>
          <TextInput
            style={[styles.input, t.rtl && styles.rtlText]}
            value={query}
            onChangeText={setQuery}
            placeholder={t.askPlaceholder}
            placeholderTextColor={COLORS.textMuted}
            accessibilityLabel="Transit question input"
            returnKeyType="send"
            onSubmitEditing={() => void handleAsk(query)}
          />
          <Pressable
            style={[styles.iconCircle, listening ? styles.micListening : styles.micBtn]}
            onPress={handleVoiceMic}
            accessibilityRole="button"
            accessibilityLabel={listening ? 'Listening for voice' : 'Speak question'}
          >
            <Ionicons name={listening ? 'radio' : 'mic'} size={18} color={COLORS.white} />
          </Pressable>
          <Pressable
            style={[styles.iconCircle, styles.sendBtn]}
            onPress={() => void handleAsk(query)}
            accessibilityRole="button"
            accessibilityLabel={t.askButton}
          >
            <Ionicons name="send" size={17} color={COLORS.white} />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.bg },
  chatList: { padding: 14, gap: 12 },
  bubbleWrap: { maxWidth: '92%', gap: 8 },
  bubbleWrapUser: { alignSelf: 'flex-end' },
  bubbleWrapBot: { alignSelf: 'flex-start', width: '100%' },
  bubble: {
    padding: 12,
    borderRadius: RADIUS.md,
  },
  bubbleUser: {
    backgroundColor: COLORS.primary,
    borderBottomRightRadius: 4,
  },
  bubbleBot: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderBottomLeftRadius: 4,
    ...SHADOW.card,
  },
  bubbleText: { fontSize: 14, lineHeight: 20 },
  bubbleTextUser: { color: COLORS.white, fontWeight: '600' },
  bubbleTextBot: { color: COLORS.text },
  largeText: { fontSize: 16, fontWeight: '700', lineHeight: 23 },
  rtlText: { textAlign: 'right', writingDirection: 'rtl' },
  fallbackNotice: {
    marginTop: 6,
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.warning,
  },
  planAttach: { gap: 8 },
  planActions: { flexDirection: 'row', gap: 8 },
  planActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.primary,
    borderRadius: RADIUS.sm,
    paddingVertical: 9,
  },
  planActionText: { color: COLORS.primary, fontWeight: '700', fontSize: 12 },
  planActionBtnPrimary: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.primary,
    borderRadius: RADIUS.sm,
    paddingVertical: 9,
  },
  planActionPrimaryText: { color: COLORS.white, fontWeight: '700', fontSize: 12 },
  composerArea: {
    backgroundColor: COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingTop: 8,
    paddingBottom: 10,
    gap: 8,
  },
  promptStrip: { paddingHorizontal: 12, gap: 8 },
  promptChip: {
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  promptChipText: { fontSize: 12, fontWeight: '600', color: COLORS.text },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
  },
  input: {
    flex: 1,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    color: COLORS.text,
  },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  langDetectedBadge: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.primary,
    marginBottom: 4,
  },
  approachingCard: {
    marginTop: 6,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 10,
    gap: 8,
  },
  approachingTitle: {
    fontSize: 10,
    fontWeight: '800',
    color: COLORS.textMuted,
    letterSpacing: 0.5,
  },
  approachingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  approachingBadge: {
    minWidth: 38,
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
  },
  approachingBadgeText: { color: COLORS.white, fontSize: 11, fontWeight: '800' },
  approachingLine: { fontSize: 12, fontWeight: '700', color: COLORS.text },
  approachingSub: { fontSize: 11, color: COLORS.textSecondary },
  micBtn: { backgroundColor: COLORS.accent },
  micListening: { backgroundColor: COLORS.danger },
  micNoticeText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.warning,
    paddingHorizontal: 14,
  },
  langQuickStrip: {
    paddingHorizontal: 12,
    gap: 6,
  },
  langChip: {
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  langChipActive: {
    backgroundColor: COLORS.primaryLight,
    borderColor: COLORS.primary,
  },
  langChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  langChipTextActive: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.primaryDark,
  },
  sendBtn: { backgroundColor: COLORS.primary },
});
