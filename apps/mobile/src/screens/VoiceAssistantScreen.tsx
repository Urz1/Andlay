import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  assessRouteAndFleet,
  buildApproachingBusSummary,
  buildEtaEstimate,
  detectSpokenLanguage,
  filterRoutesForProfiles,
  findApproachingBusesForStop,
  formatEtaSourceLabel,
  formatFareDisplay,
  getCityQuickLanguages,
  getLanguageMeta,
  getRoutePatterns,
  parseTransitIntent,
  parseVoiceInterrupt,
  planAccessibleTrip,
  TRANSIT_I18N,
  type ApproachingBusNotice,
  type CognitiveActionCard,
  type LiveBusMarker,
  type PlannedTrip,
} from '@inclusive-mobility/shared';
import { useAccessibility } from '../context/AccessibilityContext';
import { JourneyMapCard } from '../components/JourneyMapCard';
import { announceMultimodal } from '../services/SpeechService';
import {
  askAssistantOnlineFirst,
  createCaregiverShareBeacon,
  fetchLiveDrivers,
  subscribeRiderApproachStream,
} from '../services/TransitApiClient';
import {
  buildProactiveAlertFeedback,
  interpolateScheduleFallbackAlert,
  processLiveApproachEvent,
} from '../services/routineRunner';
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
  liveBuses?: LiveBusMarker[];
  plan?: PlannedTrip | null;
  fallbackNotice?: string;
}

export type VoiceRoutineState =
  | 'IDLE'
  | 'WAKE_DETECTED'
  | 'LISTENING_DESTINATION'
  | 'ASSESSING_FLEET'
  | 'SPEAKING_SUMMARY'
  | 'TRACKING_ACTIVE';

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
    userCoords,
    routineConfig,
    etas,
    t,
    language,
    setLanguage,
    setSelectedStopId,
    setIsDictating,
    pendingVoiceCommand,
    setPendingVoiceCommand,
    pendingDictationTick,
  } = useAccessibility();

  const [cognitiveStepIdx, setCognitiveStepIdx] = useState(0);
  const [activeCognitiveSteps, setActiveCognitiveSteps] = useState<CognitiveActionCard[]>([]);
  const [trackedPlan, setTrackedPlan] = useState<PlannedTrip | null>(null);
  const [routineState, setRoutineState] = useState<VoiceRoutineState>('IDLE');
  const [rehearsingTrip, setRehearsingTrip] = useState(false);
  const [rehearseStepIdx, setRehearseStepIdx] = useState(0);
  const [shareBeaconStatus, setShareBeaconStatus] = useState<string | null>(null);
  const lastApproachStageRef = useRef<string | null>(null);

  const handleShareLiveTrip = async () => {
    const currentStopName =
      trackedPlan?.stops[0]?.name ?? cityPack.stops[0]?.name ?? 'Current Stop';
    const destinationName =
      trackedPlan?.stops[trackedPlan.stops.length - 1]?.name ?? undefined;
    const routeCode =
      trackedPlan?.legs?.find((l) => l.route)?.route?.code ?? trackedPlan?.route?.code;
    const beacon = await createCaregiverShareBeacon({
      cityId: cityPack.city.id,
      routeCode,
      currentStopName,
      destinationName,
      etaMinutes: trackedPlan?.alternatives?.[0]?.totalMinutes,
      ttlMinutes: 60,
    });
    const expTime = new Date(beacon.expiresAtIso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    setShareBeaconStatus(
      `Caregiver live beacon active until ${expTime} (zero PII): ${beacon.shareUrl}`,
    );
    try {
      await Share.share({
        message: `Live trip status (${cityPack.city.name}${routeCode ? `, Route ${routeCode}` : ''}) at ${currentStopName}. Read-only link (expires ${expTime}): ${beacon.shareUrl}`,
      });
    } catch {
      // Share sheet may be unavailable on web/headless
    }
  };

  useEffect(() => {
    const targetStop = trackedPlan?.stops[0];
    const destName =
      trackedPlan?.stops[trackedPlan.stops.length - 1]?.name.split('(')[0].trim() ??
      'your destination';
    if (!trackedPlan || !targetStop || targetStop.lat === null || targetStop.lon === null) {
      return;
    }
    lastApproachStageRef.current = null;
    const unsubscribe = subscribeRiderApproachStream({
      cityId: cityPack.city.id,
      routeId: trackedPlan.route?.id,
      stopId: targetStop.id,
      destination: destName,
      profile: routineConfig.primaryProfile,
      connectTimeoutMs: 5000,
      onProactiveReroute: (evt) => {
        const fb = buildProactiveAlertFeedback({
          kind: 'proactive_reroute',
          message: evt.response.spokenSummary,
          cognitiveSteps: evt.response.cognitiveSteps,
          routineConfig,
        });
        if (fb.cognitiveSteps) {
          setActiveCognitiveSteps(fb.cognitiveSteps);
          setCognitiveStepIdx(0);
        }
        void announceMultimodal({
          message: fb.message,
          profiles,
          language: t.ttsLocale,
          haptic: fb.hapticPattern,
          priority: fb.priority,
        });
      },
      onMissedBusRecovery: (evt) => {
        const fb = buildProactiveAlertFeedback({
          kind: 'missed_bus_recovery',
          message: evt.spokenSummary,
          routineConfig,
        });
        void announceMultimodal({
          message: fb.message,
          profiles,
          language: t.ttsLocale,
          haptic: fb.hapticPattern,
          priority: fb.priority,
        });
      },
      onDriverPosition: (marker) => {
        const alert = processLiveApproachEvent({
          marker,
          targetStop,
          destinationName: destName,
          routineConfig,
          routeStops: trackedPlan.stops,
          lastAlertStage: lastApproachStageRef.current as
            | 'approaching'
            | 'arrival_boarding'
            | 'two_stops_remaining'
            | 'next_stop_alight'
            | 'en_route'
            | null,
        });
        if (!alert) return;
        lastApproachStageRef.current = alert.stage;
        void announceMultimodal({
          message: alert.message,
          profiles,
          language: t.ttsLocale,
          haptic: alert.hapticPattern,
          priority: alert.priority,
        });
      },
      onCorridorHazard: (hazard) => {
        void announceMultimodal({
          message: `Corridor alert: ${hazard.category.replace(/_/g, ' ')} — ${hazard.description}`,
          profiles,
          language: t.ttsLocale,
          haptic: 'hazard_alert',
          priority: 'high',
        });
      },
      onDisconnectFallback: () => {
        if (lastApproachStageRef.current !== null) return;
        const { alert } = interpolateScheduleFallbackAlert({
          pack: cityPack,
          plan: trackedPlan,
          routineConfig,
        });
        lastApproachStageRef.current = alert.stage;
        void announceMultimodal({
          message: alert.message,
          profiles,
          language: t.ttsLocale,
          haptic: alert.hapticPattern,
          priority: alert.priority,
        });
      },
    });
    return () => {
      unsubscribe();
    };
  }, [trackedPlan, cityPack.city.id, routineConfig, profiles, t.ttsLocale]);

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
    setRoutineState('ASSESSING_FLEET');

    const interrupt = parseVoiceInterrupt(text);
    if (interrupt) {
      let intReply = '';
      if (interrupt.type === 'repeat') {
        const lastBot = [...messages].reverse().find((m) => m.role === 'assistant');
        intReply = lastBot?.text ?? t.defaultWelcome;
      } else if (interrupt.type === 'cancel_trip') {
        setActiveCognitiveSteps([]);
        setCognitiveStepIdx(0);
        setTrackedPlan(null);
        setRoutineState('IDLE');
        intReply = 'Trip guidance cancelled. Tell me whenever you want to plan another route.';
      } else if (interrupt.type === 'where_am_i') {
        const currentStep = activeCognitiveSteps[cognitiveStepIdx];
        intReply = currentStep
          ? `You are in ${cityPack.city.name.split('(')[0].trim()}. Current step ${currentStep.stepNumber}: ${currentStep.instruction}`
          : `You are in ${cityPack.city.name.split('(')[0].trim()}. Tap or ask for your next bus anytime.`;
      } else {
        const live = await fetchLiveDrivers(cityPack.city.id);
        const assessment = assessRouteAndFleet({
          pack: cityPack,
          profiles,
          originQuery: '',
          destinationQuery: '',
          liveDrivers: live,
          etas,
        });
        intReply = assessment.spokenSummary;
      }
      const res = await announceMultimodal({
        message: intReply,
        profiles,
        language: t.ttsLocale,
        haptic: 'bus_approaching',
        priority: 'critical',
      });
      setMessages((prev) => [
        ...prev,
        userMsg,
        { id: `a-${Date.now()}`, role: 'assistant', text: intReply, fallbackNotice: res.fallbackNotice },
      ]);
      return;
    }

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
    let liveBuses: LiveBusMarker[] = [];
    let aiModelLabel: string | undefined;
    const isDemo = Boolean((cityPack.city as { demo?: boolean }).demo);

    const refStop = cityPack.stops.find((s) => s.lat !== null && s.lon !== null);
    const onlineAi = await askAssistantOnlineFirst({
      cityId: cityPack.city.id,
      message: text,
      profiles: activeProfiles,
      language: effectiveLang,
      lat: refStop?.lat ?? undefined,
      lon: refStop?.lon ?? undefined,
    });

    if (onlineAi?.source === 'ollama' && onlineAi.reply) {
      reply = onlineAi.reply;
      planResult = onlineAi.plan ?? null;
      if (planResult) setTrackedPlan(planResult);
      approachingBuses = onlineAi.approachingBuses ?? [];
      liveBuses = onlineAi.liveBuses ?? [];
      aiModelLabel = onlineAi.model ? `AI · ${onlineAi.model}` : 'AI';
    } else {

    const buildLiveDriverSummary = (drivers: LiveBusMarker[]): string => {
      const toward = drivers.filter((d) => d.headingTowardRider);
      if (toward.length === 0) return '';
      const closest = toward[0];
      const dist = Math.round(closest.distanceMeters ?? 0);
      const eta = closest.etaMinutes ?? 1;
      return toward.length === 1
        ? ` Live GPS: Bus ${closest.routeCode} is heading your way, ${dist} meters away, arriving in about ${eta} minute${eta === 1 ? '' : 's'}.`
        : ` Live GPS: ${toward.length} buses heading your way; closest is Bus ${closest.routeCode}, ${dist} meters away, arriving in about ${eta} minute${eta === 1 ? '' : 's'}.`;
    };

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

      const refStop =
        plan.stops.find((s) => s.lat !== null && s.lon !== null) ??
        cityPack.stops.find((s) => s.lat !== null && s.lon !== null);
      // The rider's own GPS is the origin when we have it; otherwise fall back to the stop.
      liveBuses = await fetchLiveDrivers(
        cityPack.city.id,
        userCoords ??
          (refStop && refStop.lat !== null && refStop.lon !== null
            ? { lat: refStop.lat, lon: refStop.lon }
            : undefined),
      );
      const assessment = assessRouteAndFleet({
        pack: cityPack,
        profiles: activeProfiles,
        originQuery: parsed.originQuery ?? '',
        destinationQuery: parsed.destinationQuery ?? '',
        liveDrivers: liveBuses,
        etas,
      });
      setActiveCognitiveSteps(assessment.cognitiveSteps);
      setCognitiveStepIdx(0);
      setTrackedPlan(assessment.plan);
      reply = assessment.spokenSummary;
    } else if (parsed.intent === 'NEXT_BUS_ETA') {
      approachingBuses = findApproachingBusesForStop({
        pack: cityPack,
        originQuery: parsed.originQuery,
        destinationQuery: parsed.destinationQuery,
        etas,
        profiles: activeProfiles,
        limit: 4,
      });
      const refStop = cityPack.stops.find((s) => s.lat !== null && s.lon !== null);
      // The rider's own GPS is the origin when we have it; otherwise fall back to the stop.
      liveBuses = await fetchLiveDrivers(
        cityPack.city.id,
        userCoords ??
          (refStop && refStop.lat !== null && refStop.lon !== null
            ? { lat: refStop.lat, lon: refStop.lon }
            : undefined),
      );
      const liveSummary = buildLiveDriverSummary(liveBuses);

      if (approachingBuses.length > 0) {
        reply = `${buildApproachingBusSummary(approachingBuses)}${liveSummary}`;
      } else if (liveSummary) {
        reply = liveSummary.trim();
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
    }

    setRoutineState('SPEAKING_SUMMARY');
    const result = await announceMultimodal({
      message: reply,
      profiles: activeProfiles,
      language: activeT.ttsLocale,
      haptic: 'arrival',
    });
    setRoutineState(planResult ? 'TRACKING_ACTIVE' : 'IDLE');

    const botMsg: ChatMessage = {
      id: `a-${Date.now()}`,
      role: 'assistant',
      text: reply,
      detectedLangLabel:
        [
          aiModelLabel,
          detected.confidence !== 'low' ? `${langMeta.nativeName} (${langMeta.code})` : undefined,
        ]
          .filter(Boolean)
          .join(' · ') || undefined,
      approachingBuses: approachingBuses.length > 0 ? approachingBuses : undefined,
      liveBuses: liveBuses.length > 0 ? liveBuses : undefined,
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
    setRoutineState('WAKE_DETECTED');
    setPendingVoiceCommand(null);
    void handleAskRef.current(cmd);
  }, [pendingVoiceCommand, setPendingVoiceCommand]);

  const handleVoiceMicRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (pendingDictationTick === 0) return;
    setRoutineState('WAKE_DETECTED');
    const timer = setTimeout(() => {
      handleVoiceMicRef.current();
    }, 900);
    return () => clearTimeout(timer);
  }, [pendingDictationTick]);

  const handleVoiceMic = () => {
    setMicNotice(null);
    setRoutineState('LISTENING_DESTINATION');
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
  handleVoiceMicRef.current = handleVoiceMic;

  return (
    <View style={styles.root}>
      <View style={styles.langTopBar}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.langQuickStrip}
        >
          {(() => {
            const quick = getCityQuickLanguages(cityPack.city);
            const list = quick.some((l) => l.code === language)
              ? quick
              : [...quick, getLanguageMeta(language)];
            return list;
          })().map((langItem) => {
            const active = langItem.code === language;
            return (
              <Pressable
                key={langItem.code}
                style={[styles.langChip, active && styles.langChipActive]}
                onPress={() => setLanguage(langItem.code as typeof language)}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                accessibilityLabel={`Voice language ${langItem.name}`}
                accessibilityHint={`Switches voice assistant and audio output to ${langItem.name}`}
              >
                <Text style={active ? styles.langChipTextActive : styles.langChipText}>
                  {langItem.nativeName}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <View
        style={{
          paddingHorizontal: 14,
          paddingVertical: 6,
          backgroundColor: COLORS.surfaceMuted,
          borderBottomWidth: 1,
          borderBottomColor: COLORS.border,
          gap: 6,
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
          accessible
          accessibilityLiveRegion="polite"
          accessibilityLabel={`Voice routine state: ${routineState.replace(/_/g, ' ').toLowerCase()}`}
        >
          <Text style={{ fontSize: 11, fontWeight: '700', color: COLORS.textMuted }}>
            MODE: {routineConfig.modeId.replace(/_/g, ' ').toUpperCase()} · STATE: {routineState}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Pressable
            onPress={() => void handleAsk('Where am I?')}
            style={{
              backgroundColor: '#0F172A',
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: RADIUS.sm,
              minHeight: 40,
              justifyContent: 'center',
            }}
            accessibilityRole="button"
            accessibilityLabel="Where am I? Help"
            accessibilityHint="Speaks your current city, active stop, and next step"
          >
            <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '800' }}>
              Where am I? / Help
            </Text>
          </Pressable>
          <Pressable
            onPress={() => void handleShareLiveTrip()}
            style={{
              backgroundColor: '#0D9488',
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: RADIUS.sm,
              minHeight: 40,
              justifyContent: 'center',
            }}
            accessibilityRole="button"
            accessibilityLabel="Share Live Trip with caregiver"
            accessibilityHint="Generates a time-bounded read-only trip link with zero permanent PII"
          >
            <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '800' }}>
              Share Live Trip
            </Text>
          </Pressable>
          {activeCognitiveSteps.length > 0 && (
            <Pressable
              onPress={() => {
                setRehearseStepIdx(0);
                setRehearsingTrip((prev) => !prev);
              }}
              style={{
                backgroundColor: rehearsingTrip ? '#FACC15' : '#E2E8F0',
                paddingHorizontal: 12,
                paddingVertical: 8,
                borderRadius: RADIUS.sm,
                minHeight: 40,
                justifyContent: 'center',
              }}
              accessibilityRole="button"
              accessibilityLabel={rehearsingTrip ? 'Close Rehearse My Trip' : 'Rehearse My Trip'}
              accessibilityHint="Walks through your 3 to 4 plain-language steps calmly before leaving home"
            >
              <Text style={{ color: '#0F172A', fontSize: 12, fontWeight: '800' }}>
                {rehearsingTrip ? 'Close Rehearsal' : 'Rehearse My Trip'}
              </Text>
            </Pressable>
          )}
        </View>
        {shareBeaconStatus && (
          <Text style={{ fontSize: 11, fontWeight: '700', color: '#0F766E' }} selectable>
            {shareBeaconStatus}
          </Text>
        )}
      </View>

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.chatList}
        showsVerticalScrollIndicator={false}
      >
        {rehearsingTrip && activeCognitiveSteps.length > 0 && (
          <View
            style={[
              styles.approachingCard,
              { borderColor: '#0D9488', borderWidth: 2, backgroundColor: '#ECFDF5' },
            ]}
          >
            <Text style={[styles.approachingTitle, { color: '#0F766E' }]}>
              REHEARSE MY TRIP (AT-HOME DRY RUN) · STEP {rehearseStepIdx + 1} OF{' '}
              {Math.min(4, activeCognitiveSteps.length)}
            </Text>
            <Text style={{ fontSize: 18, fontWeight: '800', color: COLORS.text, marginTop: 4 }}>
              {activeCognitiveSteps[rehearseStepIdx]?.title}
            </Text>
            <Text style={{ fontSize: 15, color: COLORS.textSecondary, marginTop: 4 }}>
              {activeCognitiveSteps[rehearseStepIdx]?.instruction}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
              <Pressable
                style={[styles.planActionBtn, { minHeight: 48, backgroundColor: '#475569' }]}
                onPress={() => setRehearseStepIdx((i) => Math.max(0, i - 1))}
                accessibilityRole="button"
                accessibilityLabel="Previous rehearsal step"
              >
                <Text style={styles.planActionText}>Previous</Text>
              </Pressable>
              <Pressable
                style={[styles.planActionBtn, { minHeight: 48, flex: 1 }]}
                onPress={() => {
                  const maxIdx = Math.min(4, activeCognitiveSteps.length) - 1;
                  if (rehearseStepIdx >= maxIdx) {
                    setRehearsingTrip(false);
                  } else {
                    setRehearseStepIdx((i) => i + 1);
                  }
                }}
                accessibilityRole="button"
                accessibilityLabel={
                  rehearseStepIdx + 1 < Math.min(4, activeCognitiveSteps.length)
                    ? 'Next rehearsal step'
                    : 'Finish Rehearsal'
                }
              >
                <Text style={styles.planActionText}>
                  {rehearseStepIdx + 1 < Math.min(4, activeCognitiveSteps.length)
                    ? 'Next Step'
                    : 'Finish Rehearsal'}
                </Text>
              </Pressable>
            </View>
          </View>
        )}
        {routineConfig.modeId === 'cognitive_step_by_step' &&
          activeCognitiveSteps.length > 0 && (
            <View
              style={[
                styles.approachingCard,
                { borderColor: COLORS.primary, borderWidth: 2, backgroundColor: '#F0FDFA' },
              ]}
            >
              <Text style={styles.approachingTitle}>
                STEP {cognitiveStepIdx + 1} OF {activeCognitiveSteps.length}
              </Text>
              <Text style={{ fontSize: 18, fontWeight: '800', color: COLORS.text, marginTop: 4 }}>
                {activeCognitiveSteps[cognitiveStepIdx]?.title}
              </Text>
              <Text style={{ fontSize: 15, color: COLORS.textSecondary, marginTop: 4 }}>
                {activeCognitiveSteps[cognitiveStepIdx]?.instruction}
              </Text>
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                <Pressable
                  style={[styles.planActionBtn, { minHeight: 48, flex: 1 }]}
                  onPress={() =>
                    setCognitiveStepIdx((i) =>
                      Math.min(activeCognitiveSteps.length - 1, i + 1),
                    )
                  }
                  accessibilityRole="button"
                  accessibilityLabel={
                    cognitiveStepIdx + 1 < activeCognitiveSteps.length ? 'Next Step' : 'Done'
                  }
                  accessibilityHint="Advances to the next plain-language trip instruction"
                >
                  <Text style={styles.planActionText}>
                    {cognitiveStepIdx + 1 < activeCognitiveSteps.length ? 'Next Step' : 'Done'}
                  </Text>
                </Pressable>
                <Pressable
                  style={[
                    styles.planActionBtn,
                    { minHeight: 48, backgroundColor: '#0F172A' },
                  ]}
                  onPress={() => void handleAsk('Where am I?')}
                  accessibilityRole="button"
                  accessibilityLabel="Where am I? Help"
                  accessibilityHint="Speaks your current city and active trip step aloud"
                >
                  <Text style={styles.planActionText}>Where am I? / Help</Text>
                </Pressable>
              </View>
            </View>
          )}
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

              {msg.liveBuses && msg.liveBuses.length > 0 && (
                <View style={styles.approachingCard}>
                  <Text style={styles.approachingTitle}>
                    LIVE GPS BUSES ({msg.liveBuses.length})
                  </Text>
                  {msg.liveBuses.map((bus) => (
                    <View key={bus.driverId} style={styles.approachingRow}>
                      <View
                        style={[
                          styles.approachingBadge,
                          { backgroundColor: bus.headingTowardRider ? '#059669' : '#475569' },
                        ]}
                      >
                        <Text style={styles.approachingBadgeText}>{bus.routeCode}</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.approachingLine}>
                          {bus.headingTowardRider ? 'Heading your way' : 'Heading away'}
                          {bus.etaMinutes !== undefined ? ` · ${bus.etaMinutes} min` : ''}
                        </Text>
                        <Text style={styles.approachingSub} numberOfLines={1}>
                          {bus.distanceMeters !== undefined
                            ? `${Math.round(bus.distanceMeters)} m away`
                            : 'Live position'}
                          {bus.headsign ? ` · ${bus.headsign}` : ''}
                        </Text>
                      </View>
                    </View>
                  ))}
                </View>
              )}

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
                    liveBuses={msg.liveBuses}
                  />
                  <View style={styles.planActions}>
                    <Pressable
                      style={styles.planActionBtn}
                      onPress={onNavigateToRoutes}
                      accessibilityRole="button"
                      accessibilityLabel="Open in Planner"
                      accessibilityHint="Opens the planned route on the full interactive map"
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
                      accessibilityLabel="Start Live Trip"
                      accessibilityHint="Starts live GPS and SSE stop-approach and alighting alerts"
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
              accessibilityHint="Sends this sample transit question to the voice assistant"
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
            accessibilityHint="Type your origin and destination or tap the microphone button to speak"
            returnKeyType="send"
            onSubmitEditing={() => void handleAsk(query)}
          />
          <Pressable
            style={[styles.iconCircle, listening ? styles.micListening : styles.micBtn]}
            onPress={handleVoiceMic}
            accessibilityRole="button"
            accessibilityLabel={listening ? 'Listening for voice' : 'Speak question'}
            accessibilityHint="Activates voice dictation for hands-free destination entry"
          >
            <Ionicons name={listening ? 'radio' : 'mic'} size={18} color={COLORS.white} />
          </Pressable>
          <Pressable
            style={[styles.iconCircle, styles.sendBtn]}
            onPress={() => void handleAsk(query)}
            accessibilityRole="button"
            accessibilityLabel={t.askButton}
            accessibilityHint="Submits your transit question and speaks the route summary"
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
    width: 48,
    height: 48,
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
    paddingVertical: 6,
    gap: 8,
  },
  langTopBar: {
    backgroundColor: COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  langChip: {
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.pill,
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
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
