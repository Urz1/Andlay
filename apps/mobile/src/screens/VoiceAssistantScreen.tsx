import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { buildSpeechVocabulary, correctTranscript } from '../services/speechCorrection';
import { converseOnline, interpretRequestOnline, type InterpretedRequest } from '../services/TransitApiClient';
import { LanguagePickerCard } from '../components/LanguagePickerCard';
import { runVoiceConversation } from '../services/voiceAgent';
import { listenOnce, speakAndWait, stopSpeaking } from '../services/nativeSpeech';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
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
  adviseNoRoute,
  describeNoRouteAdvice,
  TRANSIT_I18N,
  uiString,
  type ApproachingBusNotice,
  type CognitiveActionCard,
  type LiveBusMarker,
  type PlannedTrip,
  SUPPORTED_LANGUAGES,
} from '@inclusive-mobility/shared';
import { useAccessibility } from '../context/AccessibilityContext';
import { JourneyMapCard } from '../components/JourneyMapCard';
import { announceMultimodal } from '../services/SpeechService';
import {
  askAssistantOnlineFirst,
  createCaregiverShareBeacon,
  fetchLiveDrivers,
  sendDriverBoardingRequest,
  fetchBoardingRequestStatus,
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

/** Three pulsing dots with a short label, so the rider can tell Unity is working. */
function TypingBubble({ label }: { label: string }) {
  const dots = useRef([0, 1, 2].map(() => new Animated.Value(0.3))).current;
  useEffect(() => {
    let stopped = false;
    let loops: Animated.CompositeAnimation[] = [];
    void AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (stopped || reduce) return;
      loops = dots.map((d, i) =>
        Animated.loop(
          Animated.sequence([
            Animated.delay(i * 180),
            Animated.timing(d, { toValue: 1, duration: 350, useNativeDriver: true }),
            Animated.timing(d, { toValue: 0.3, duration: 350, useNativeDriver: true }),
            Animated.delay((2 - i) * 180),
          ]),
        ),
      );
      loops.forEach((l) => l.start());
    });
    return () => {
      stopped = true;
      loops.forEach((l) => l.stop());
    };
  }, [dots]);
  return (
    <View style={{ alignItems: 'flex-start', marginBottom: 10 }} accessibilityLiveRegion="polite" accessibilityLabel={label}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#FFFFFF', borderRadius: 22, borderBottomLeftRadius: 6, paddingVertical: 14, paddingHorizontal: 16, boxShadow: '0 2px 10px rgba(11,31,58,0.08)' }}>
        <View style={{ flexDirection: 'row', gap: 5 }}>
          {dots.map((d, i) => (
            <Animated.View key={i} style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: '#0B1F3A', opacity: d }} />
          ))}
        </View>
        <Text style={{ fontSize: 16, color: '#3b4a5f' }}>{label}</Text>
      </View>
    </View>
  );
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

/** Nearest stop with coordinates to the rider, within 3 km. */
function nearestStopName(
  stops: { name: string; lat: number | null; lon: number | null }[],
  me?: { lat: number; lon: number } | null,
): string | undefined {
  if (!me) return undefined;
  let best: { name: string; d: number } | undefined;
  for (const s of stops) {
    if (s.lat === null || s.lon === null) continue;
    const dLat = (s.lat - me.lat) * 111_320;
    const dLon = (s.lon - me.lon) * 111_320 * Math.cos((me.lat * Math.PI) / 180);
    const d = Math.hypot(dLat, dLon);
    if (!best || d < best.d) best = { name: s.name, d };
  }
  return best && best.d <= 3000 ? best.name : undefined;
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
    addHazard,
    setSelectedStopId,
    setIsDictating,
    pendingVoiceCommand,
    setPendingVoiceCommand,
    pendingDictationTick,
    wakePhrase,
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
    setShareBeaconStatus(`Caregiver link active until ${expTime}`);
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
  const [showOptions, setShowOptions] = useState(false);
  const voiceInputRef = useRef(false);
  const handleAskRef = useRef<(rawInput: string, silent?: boolean) => Promise<string>>(async () => '');
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: t.defaultWelcome,
    },
  ]);

  useEffect(() => {
    setMessages([
      {
        id: `welcome-${cityPack.city.id}`,
        role: 'assistant',
        text: t.defaultWelcome,
      },
    ]);
  }, [cityPack.city.id, cityPack.city.name]);

  // Keep the greeting in the rider's language when they switch languages before chatting.
  useEffect(() => {
    setMessages((curr) =>
      curr.length === 1 && curr[0].id.startsWith('welcome')
        ? [{ ...curr[0], text: t.defaultWelcome }]
        : curr,
    );
  }, [t.defaultWelcome]);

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

  // One path for "tell the driver I need the ramp", typed or spoken.
  const requestRampFromDriver = async (): Promise<string> => {
    const lang = t.ttsLocale;
    const here = userCoords;
    const stops = cityPack.stops.filter((st) => st.lat !== null && st.lon !== null);
    if (!here || stops.length === 0) return "I can't tell where you are yet. Please turn on location and try again.";
    const near = stops
      .map((st) => ({ st, d: (st.lat! - here.lat) ** 2 + (st.lon! - here.lon) ** 2 }))
      .sort((a, b) => a.d - b.d)[0].st;
    const live = await fetchLiveDrivers(cityPack.city.id, here);
    const bus = live.find((b) => b.accessibility?.wheelchairRamp) ?? live[0];
    const req = await sendDriverBoardingRequest({
      cityId: cityPack.city.id,
      driverId: bus?.driverId,
      routeId: bus?.routeId,
      stopId: near.id,
      stopName: near.name,
      profiles,
      note: 'Wheelchair ramp / boarding assistance requested',
    });
    if (req) {
      let tries = 0;
      const timer = setInterval(() => {
        tries += 1;
        void fetchBoardingRequestStatus(req.id).then((latest) => {
          if (latest?.status === 'acknowledged') {
            clearInterval(timer);
            const msg = 'Good news. The driver confirmed. They will stop and put the ramp down for you.';
            setMessages((prev) => [...prev, { id: `a-${Date.now()}`, role: 'assistant', text: msg }]);
            void speakAndWait(msg, lang);
          }
        });
        if (tries >= 40) clearInterval(timer);
      }, 4000);
    }
    return req
      ? `Done. I told the driver you are waiting at ${near.name.split('(')[0].trim()}. I will let you know when they confirm.`
      : "I couldn't reach the driver. Please show your boarding card at the door.";
  };

  // What the agent remembers: the last few turns and the trip in progress, so follow-ups make sense.
  useEffect(() => {
    if (routineState === 'ASSESSING_FLEET') setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 60);
  }, [routineState]);
  const lastAdviceRef = useRef<string | null>(null);
  const sessionIdRef = useRef(`m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
  const chatHistory = () =>
    messages
      .filter((m) => m.text)
      .slice(-8)
      .map((m) => ({ role: m.role, text: m.text }));
  const tripContext = () => {
    const first = trackedPlan?.stops[0]?.name.split('(')[0].trim();
    const last = trackedPlan?.stops[trackedPlan.stops.length - 1]?.name.split('(')[0].trim();
    const code = trackedPlan?.legs?.find((l) => l.route)?.route?.code ?? trackedPlan?.route?.code;
    const minutes = trackedPlan?.alternatives?.[0]?.totalMinutes;
    return [
      `city ${cityPack.city.name.split('(')[0].trim()}`,
      profiles.length ? `rider profiles: ${profiles.join(', ')}` : '',
      first && last ? `current trip ${first} to ${last}${code ? ` on Bus ${code}` : ''}${minutes ? `, about ${minutes} minutes` : ''}` : 'no trip planned yet',
    ]
      .filter(Boolean)
      .join('; ');
  };

  // Verified facts about the trip in progress, for follow-up questions.
  const tripFacts = () => {
    const plan = trackedPlan;
    if (lastAdviceRef.current && (!plan || plan.stops.length === 0)) {
      return `${lastAdviceRef.current} Live arrival times are not known. If the rider asks something these facts do not answer, say honestly you do not have it.`;
    }
    if (!plan) return 'No trip has been planned yet.';
    const first = plan.stops[0]?.name.split('(')[0].trim();
    const last = plan.stops[plan.stops.length - 1]?.name.split('(')[0].trim();
    const alt = plan.alternatives?.[0];
    const code = plan.legs?.find((l) => l.route)?.route?.code ?? plan.route?.code;
    return [
      `Trip from ${first} to ${last}${code ? ` on Bus ${code}` : ''}.`,
      alt ? `Estimated total time ${alt.totalMinutes} minutes, ${alt.walkMeters} metres of walking, ${alt.transferCount} transfers.` : '',
      plan.accessibilityStatus ? `Accessibility status: ${plan.accessibilityStatus}.` : '',
      plan.guidanceSteps?.length ? `Steps: ${plan.guidanceSteps.slice(0, 3).join(' ')}` : '',
      'Live arrival times are not known unless a bus is shown on the map. If the rider asks something these facts do not answer, say honestly that you do not have it and suggest the notify-driver button or asking the driver.',
    ]
      .filter(Boolean)
      .join(' ');
  };

  const handleAsk = async (rawInput: string, silent = false, rewritten = false): Promise<string> => {
    const text = rawInput.trim();
    if (!text) return '';

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text,
    };
    setQuery('');
    const heardByVoice = voiceInputRef.current;
    voiceInputRef.current = false;
    // Show what was heard at once; the reply follows.
    if (!rewritten) setMessages((prev) => [...prev, userMsg]);
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 40);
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
        { id: `a-${Date.now()}`, role: 'assistant', text: intReply, fallbackNotice: res.fallbackNotice },
      ]);
      return intReply;
    }

    // Instructions that act at once (typed or spoken): ramp request, language, fares.
    const lowerText = text.toLowerCase();
    const langAsk = lowerText.match(/\b(?:speak|talk|switch|change|use|answer)\b.*?\b(?:to|in)\s+([a-z]+(?: [a-z]+)?)\s*$/);
    const langHit = langAsk
      ? SUPPORTED_LANGUAGES.find(
          (l) => l.name.toLowerCase() === langAsk[1].trim() || l.nativeName.toLowerCase() === langAsk[1].trim(),
        )
      : undefined;
    let actionReply: string | null = null;
    if (/\b(notify|tell|alert|call|signal|warn)\b.*\bdriver\b|\bneed (a |the )?ramp\b|\bhelp me (board|get on)\b|\b(wheelchair|ramp)\b.*\b(not fit|won'?t fit|stuck|get on|board)\b/.test(lowerText)) {
      actionReply = await requestRampFromDriver();
    } else if (langHit) {
      setLanguage(langHit.code as typeof language);
      actionReply = `Okay. I will use ${langHit.name} from now on.`;
    } else if (/\b(fare|how much|price|cost)\b/.test(lowerText)) {
      actionReply =
        'I do not have a verified fare for that trip yet, and I will not guess. Please ask the driver or conductor before you board.';
    }
    if (actionReply) {
      const aRes = silent
        ? { fallbackNotice: undefined }
        : await announceMultimodal({ message: actionReply, profiles, language: t.ttsLocale, haptic: 'arrival' });
      setMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: 'assistant', text: actionReply!, fallbackNotice: aRes.fallbackNotice },
      ]);
      setRoutineState('IDLE');
      return actionReply;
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

    // Free speech the rules did not catch: the language model picks the action, the phone runs it.
    // A follow-up with no place in it ("I am in a hurry", "will it take long") also needs the agent's memory.
    const isFollowUp =
      chatHistory().length > 1 &&
      !parsed.destinationQuery &&
      !parsed.originQuery &&
      (parsed.intent === 'FIND_ROUTE' ||
        parsed.intent === 'ACCESSIBILITY_CHECK' ||
        (parsed.intent === 'NEXT_BUS_ETA' && text.split(/\s+/).length > 6));
    // A plain question about the trip already discussed goes straight to one model call with the real facts.
    const tripQuestion =
      !rewritten &&
      Boolean(trackedPlan?.stops.length || lastAdviceRef.current) &&
      (parsed.intent === 'UNKNOWN' || isFollowUp) &&
      /\b(long|hurry|late|how far|minutes|faster|quick|quickly|soon|cost|price|why|what about|instead|safe|safer|alone|tired|raining|rain|dark|night|heavy|luggage|baby|crowd|crowded)\b/i.test(text);
    if (tripQuestion) {
      const spoken = await converseOnline({
        message: text,
        facts: tripFacts(),
        history: chatHistory(),
        context: tripContext(),
      });
      if (spoken) {
        if (!silent) await announceMultimodal({ message: spoken, profiles, language: t.ttsLocale, haptic: 'arrival' });
        setMessages((prev) => [...prev, { id: `a-${Date.now()}`, role: 'assistant', text: spoken }]);
        setRoutineState('IDLE');
        return spoken;
      }
    }
    if ((parsed.intent === 'UNKNOWN' || isFollowUp) && !rewritten) {
      const it = await interpretRequestOnline({
        cityId: cityPack.city.id,
        message: text,
        hasPlan: Boolean(trackedPlan),
        history: chatHistory(),
        context: tripContext(),
      });
      if (it && (trackedPlan || lastAdviceRef.current) && (it.action === 'next_bus' || it.action === 'chat')) {
        // A question about the trip already in progress: answer from the real plan, in context.
        const spoken =
          (await converseOnline({
            message: text,
            facts: tripFacts(),
            history: chatHistory(),
            context: tripContext(),
          })) ?? it.say;
        if (spoken) {
          if (!silent) await announceMultimodal({ message: spoken, profiles, language: t.ttsLocale, haptic: 'arrival' });
          setMessages((prev) => [...prev, { id: `a-${Date.now()}`, role: 'assistant', text: spoken }]);
          setRoutineState('IDLE');
          return spoken;
        }
      }
      if (it) {
        const canonical: Partial<Record<InterpretedRequest['action'], string | undefined>> = {
          plan_trip: it.destination
            ? it.origin
              ? `I want to go from ${it.origin} to ${it.destination}`
              : `I want to go to ${it.destination}`
            : undefined,
          start_alerts: 'notify me when we get close',
          request_ramp: 'tell the driver I need the ramp',
          report_barrier: `report ${it.description ?? text}`,
          share_trip: 'share my trip',
          switch_language: it.language ? `switch to ${it.language}` : undefined,
          cancel_trip: 'cancel the trip',
          where_am_i: 'where am i',
          next_bus: 'when is the next bus',
        };
        const next = canonical[it.action];
        if (next) return handleAsk(next, silent, true);
        const say =
          it.say && it.action === 'chat'
            ? it.say
            : it.action === 'plan_trip'
              ? 'Where would you like to go? Say the name of the place.'
              : null;
        if (say) {
          if (!silent) await announceMultimodal({ message: say, profiles, language: t.ttsLocale, haptic: 'arrival' });
          setMessages((prev) => [...prev, { id: `a-${Date.now()}`, role: 'assistant', text: say }]);
          setRoutineState('IDLE');
          return say;
        }
      }
    }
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
    // Route questions are answered by the local planner in milliseconds. Only step-free riders
    // ask the server (it checks the registered vehicle), and they wait at most 6 seconds.
    const isRouteQuestion = parsed.intent === 'FIND_ROUTE' || parsed.intent === 'ACCESSIBILITY_CHECK';
    const needsServerCheck = activeProfiles.includes('step_free');
    // Actions (alerts, reports, sharing) run on the phone at once; they never wait for the AI server.
    const isAction =
      parsed.intent === 'ONBOARD_ALERTS' || parsed.intent === 'REPORT_BARRIER' || parsed.intent === 'SOS_SHARE';
    const onlineAi =
      (isRouteQuestion && !needsServerCheck) || isAction
        ? null
        : await askAssistantOnlineFirst({
            cityId: cityPack.city.id,
            message: text,
            sessionId: sessionIdRef.current,
            profiles: activeProfiles,
            language: effectiveLang,
            lat: userCoords?.lat ?? refStop?.lat ?? undefined,
            lon: userCoords?.lon ?? refStop?.lon ?? undefined,
            timeoutMs: isRouteQuestion ? 6_000 : undefined,
          });

    // Step-free riders always take the server answer: it only offers buses whose registered
    // vehicle has a ramp or low floor. The local planner cannot check the vehicle.
    const stepFreeRider = activeProfiles.includes('step_free');
    if (onlineAi?.reply && (onlineAi.source === 'ollama' || stepFreeRider)) {
      reply = onlineAi.reply;
      if (stepFreeRider && onlineAi.source !== 'ollama') {
        const ramp = (onlineAi.liveBuses ?? []).filter(
          (b) => b.accessibility?.wheelchairRamp || b.accessibility?.lowFloor,
        );
        if (ramp.length > 0) {
          const b = ramp[0];
          reply += ` Live now with a ramp or low floor: Bus ${b.routeCode}${
            b.distanceMeters != null ? `, ${(b.distanceMeters / 1000).toFixed(1)} km away` : ''
          }.`;
        }
      }
      planResult = onlineAi.plan ?? null;
      if (planResult) setTrackedPlan(planResult);
      approachingBuses = onlineAi.approachingBuses ?? [];
      liveBuses = onlineAi.liveBuses ?? [];
      aiModelLabel = onlineAi.model ? `AI · ${onlineAi.model}` : onlineAi.source === 'ollama' ? 'AI' : 'Verified step-free check';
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
      // No origin spoken: start from the stop nearest the rider's GPS.
      const gpsOrigin = parsed.originQuery ? undefined : nearestStopName(cityPack.stops, userCoords);
      const originForPlan = parsed.originQuery || gpsOrigin;
      let plan = planAccessibleTrip({
        pack: cityPack,
        profiles: activeProfiles,
        originQuery: originForPlan,
        destinationQuery: parsed.destinationQuery,
        preference,
      });
      // "Kality hospital" is not a stop name: retry without the place-type word.
      if (plan.stops.length === 0 && parsed.destinationQuery) {
        const trimmedDest = parsed.destinationQuery
          .replace(/\b(hospital|clinic|station|terminal|market|school|university|church|mosque|mall|airport|stop|bus|square)\b/gi, '')
          .replace(/\s+/g, ' ')
          .trim();
        if (trimmedDest && trimmedDest !== parsed.destinationQuery) {
          plan = planAccessibleTrip({
            pack: cityPack,
            profiles: activeProfiles,
            originQuery: originForPlan,
            destinationQuery: trimmedDest,
            preference,
          });
          if (plan.stops.length > 0) (parsed as { destinationQuery?: string }).destinationQuery = trimmedDest;
        }
      }
      planResult = plan;
      if (plan.kind === 'transit_route') lastAdviceRef.current = null;
      const planDest = plan.stops[plan.stops.length - 1];
      if (planDest) setSelectedStopId(planDest.id);
      approachingBuses = findApproachingBusesForStop({
        pack: cityPack,
        originStopId: plan.stops[0]?.id,
        originQuery: originForPlan,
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
        originQuery: originForPlan ?? '',
        destinationQuery: parsed.destinationQuery ?? '',
        liveDrivers: liveBuses,
        etas,
      });
      setActiveCognitiveSteps(assessment.cognitiveSteps);
      setCognitiveStepIdx(0);
      setTrackedPlan(assessment.plan);
      reply = `${gpsOrigin ? `Starting from ${gpsOrigin.split('(')[0].trim()}, the stop nearest you. ` : ''}${assessment.spokenSummary}`;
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
      // Act, do not redirect: start live alerts for the planned destination.
      const dest = trackedPlan?.stops[trackedPlan.stops.length - 1];
      if (dest) {
        setSelectedStopId(dest.id);
        onNavigateToOnboard();
        reply = `Live Trip is on for ${dest.name.split('(')[0].trim()}. I will warn you when to get ready and again when to get off.`;
      } else {
        reply = 'Where are you going? Tell me the place and I will plan it and start the alerts.';
      }
    } else if (parsed.intent === 'REPORT_BARRIER') {
      const nearStop = (() => {
        const withPos = cityPack.stops.filter((st) => st.lat !== null && st.lon !== null);
        if (!userCoords || withPos.length === 0) return cityPack.stops[0];
        return withPos
          .map((st) => ({ st, d: (st.lat! - userCoords.lat) ** 2 + (st.lon! - userCoords.lon) ** 2 }))
          .sort((a, b) => a.d - b.d)[0].st;
      })();
      const lowered = text.toLowerCase();
      const category = lowered.includes('ramp')
        ? 'broken_ramp'
        : lowered.includes('elevator') || lowered.includes('lift')
          ? 'out_of_service_elevator'
          : lowered.includes('flood')
            ? 'flooded_stop'
            : lowered.includes('light')
              ? 'missing_lighting'
              : 'blocked_sidewalk';
      await addHazard({ cityId: cityPack.city.id, stopId: nearStop?.id, category, description: text });
      reply = `Reported. I logged it near ${nearStop?.name.split('(')[0].trim() ?? 'you'} so other riders and the city can see it.`;
    } else if (parsed.intent === 'SOS_SHARE') {
      await handleShareLiveTrip();
      reply = 'I made a read-only live trip link and opened sharing. Choose who should get it.';
    } else {
      reply =
        'I can plan a trip (say a place, like “Megenagna”), start alerts, tell the driver you need the ramp, report a barrier, share your trip, or change language. What would you like?';
    }
    }

    // No route: explain why and suggest what a real person would do, using the network itself.
    const noRoute =
      (parsed.intent === 'FIND_ROUTE' || parsed.intent === 'ACCESSIBILITY_CHECK') &&
      (planResult?.kind === 'multimodal_fallback' || /No accessible transit route matched/i.test(reply));
    if (noRoute) {
      const fromName =
        parsed.originQuery || nearestStopName(cityPack.stops, userCoords) || cityPack.stops[0]?.name || '';
      const toName = parsed.destinationQuery || '';
      if (toName) {
        const advice = adviseNoRoute({
          pack: cityPack,
          profiles: activeProfiles,
          originName: fromName,
          destinationName: toName,
          fallbackModes: planResult?.fallbackModes?.length ? planResult.fallbackModes : cityPack.city.enabledModes.filter((m) => m === 'wav_ride' || m === 'assist_ride' || m === 'e_bajaj'),
        });
        const plain = describeNoRouteAdvice(advice);
        lastAdviceRef.current = plain;
        const spoken = await converseOnline({
          message: text,
          facts: plain,
          history: chatHistory(),
          context: tripContext(),
        });
        reply = `${!parsed.originQuery && fromName ? `Starting from ${fromName.split('(')[0].trim()}, the stop nearest you. ` : ''}${spoken ?? plain}`;
        aiModelLabel = undefined;
      }
    }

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
    };
    // Show the reply before speaking it, so text never waits on audio.
    setMessages((prev) => [...prev, botMsg]);
    setRoutineState('SPEAKING_SUMMARY');
    const result = silent
      ? { fallbackNotice: undefined }
      : await announceMultimodal({
          message: heardByVoice ? `I heard: ${text}. ${reply}` : reply,
          profiles: activeProfiles,
          language: activeT.ttsLocale,
          haptic: 'arrival',
        });
    setRoutineState(planResult ? 'TRACKING_ACTIVE' : 'IDLE');
    if (result.fallbackNotice) {
      setMessages((prev) =>
        prev.map((m) => (m.id === botMsg.id ? { ...m, fallbackNotice: result.fallbackNotice } : m)),
      );
    }
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    return reply;
  };

  handleAskRef.current = handleAsk as (rawInput: string) => Promise<string>;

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
    if (Platform.OS !== 'web') {
      void startUnityConversation();
      return;
    }
    const fallbackPrompt = cityQuickPrompts[0];
    setQuery(fallbackPrompt);
    void handleAsk(fallbackPrompt);
  };

  // Hands-free agent: greets, listens, confirms, answers by voice, offers to start the trip.
  const talking = useRef(false);
  const startUnityConversation = async () => {
    if (talking.current) {
      talking.current = false;
      stopSpeaking();
      return;
    }
    try {
      const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!perm.granted) {
        setMicNotice('Microphone permission is off. Allow it in Settings, or type below.');
        setRoutineState('IDLE');
        return;
      }
    } catch {
      setMicNotice('Speech recognition is not available on this phone. Type below.');
      return;
    }
    talking.current = true;
    setIsDictating(true);
    setListening(true);
    const vocabulary = buildSpeechVocabulary(cityPack.stops, cityPack.city.stopAliases ?? {});
    const lang = t.ttsLocale;
    try {
      await runVoiceConversation({
        agentName: wakePhrase,
        vocabulary,
        speak: (text) => speakAndWait(text, lang),
        listen: () => listenOnce(lang, vocabulary, setQuery),
        ask: (text) => handleAskRef.current(text, true),
        startTrip: () => onNavigateToOnboard(),
        notifyDriver: () => requestRampFromDriver(),
        reportBarrier: async (description) => {
          const stop = (() => {
            const here = userCoords;
            const stops = cityPack.stops.filter((st) => st.lat !== null && st.lon !== null);
            if (!here || stops.length === 0) return cityPack.stops[0];
            return stops
              .map((st) => ({ st, d: (st.lat! - here.lat) ** 2 + (st.lon! - here.lon) ** 2 }))
              .sort((a, b) => a.d - b.d)[0].st;
          })();
          await addHazard({
            cityId: cityPack.city.id,
            stopId: stop?.id,
            category: 'blocked_sidewalk',
            description,
          });
          return `Thank you. I reported that near ${stop?.name ?? 'you'} so other riders and the city can see it.`;
        },
        switchLanguage: async (spoken) => {
          const q = spoken.trim().toLowerCase();
          const hit = SUPPORTED_LANGUAGES.find((l) => l.name.toLowerCase() === q || l.nativeName.toLowerCase() === q);
          if (!hit) return null;
          setLanguage(hit.code as typeof language);
          return `Okay. I will use ${hit.name} from now on.`;
        },
        cancelled: () => !talking.current,
        onState: (st) => {
          setListening(st === 'listening');
          setRoutineState(st === 'listening' ? 'LISTENING_DESTINATION' : st === 'thinking' ? 'ASSESSING_FLEET' : 'SPEAKING_SUMMARY');
        },
      });
    } finally {
      talking.current = false;
      setListening(false);
      setIsDictating(false);
      setRoutineState('IDLE');
    }
  };

  // Android and iOS: the phone's own speech recogniser (expo-speech-recognition).
  const startNativeDictation = async () => {
    try {
      const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!perm.granted) {
        setMicNotice('Microphone permission is off. Allow it in Settings, or type below.');
        setRoutineState('IDLE');
        return;
      }
      setIsDictating(true);
      setListening(true);
      const vocabulary = buildSpeechVocabulary(cityPack.stops, cityPack.city.stopAliases ?? {});
      let heard = '';
      let alternatives: string[] = [];
      const subs = [
        ExpoSpeechRecognitionModule.addListener('result', (ev) => {
          alternatives = (ev.results ?? []).map((r) => r.transcript).filter(Boolean);
          heard = alternatives[0] ?? heard;
          if (heard) setQuery(heard);
        }),
        ExpoSpeechRecognitionModule.addListener('error', () => {
          setMicNotice('Could not hear you. Tap the microphone to retry, or type below.');
        }),
        ExpoSpeechRecognitionModule.addListener('end', () => {
          subs.forEach((s) => s.remove());
          setListening(false);
          setIsDictating(false);
          if (heard) {
            // Snap place names the recogniser got wrong to the city's real stop names.
            const fixed = correctTranscript(alternatives.length ? alternatives : [heard], vocabulary);
            setQuery(fixed);
            voiceInputRef.current = true;
            void handleAskRef.current(fixed);
          } else setRoutineState('IDLE');
        }),
      ];
      ExpoSpeechRecognitionModule.start({
        lang: t.ttsLocale,
        interimResults: true,
        continuous: false,
        maxAlternatives: 5,
        contextualStrings: vocabulary,
      });
    } catch {
      setListening(false);
      setIsDictating(false);
      setMicNotice('Speech recognition is not available on this phone. Type below.');
      setRoutineState('IDLE');
    }
  };
  handleVoiceMicRef.current = handleVoiceMic;

  return (
    <View style={styles.root}>
      <View style={styles.hero}>
        <View style={styles.heroRow}>
          <View style={styles.unityAvatar} accessible={false}>
            <Ionicons name={listening ? 'radio' : 'sparkles'} size={22} color="#0B1F3A" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.heroTitle} accessibilityRole="header" numberOfLines={1}>{uiString('assistant.title', language)}</Text>
            <Text style={styles.heroSub} numberOfLines={1}>
              {cityPack.city.name.split('(')[0].trim()}
              {listening ? ' · Listening' : routineState === 'SPEAKING_SUMMARY' ? ' · Speaking' : routineState === 'ASSESSING_FLEET' ? ' · Checking buses' : ''}
            </Text>
          </View>
          <Pressable
            onPress={() => setShowOptions(true)}
            style={styles.langPill}
            accessibilityRole="button"
            accessibilityLabel={`Language ${getLanguageMeta(language).name}. Change language`}
          >
            <Ionicons name="language-outline" size={20} color="#0B1F3A" />
            <Text style={{ fontSize: 15, fontWeight: '800', color: '#0B1F3A' }} numberOfLines={1}>
              {language.toUpperCase()}
            </Text>
          </Pressable>
        </View>
        {shareBeaconStatus && (
          <Text style={{ fontSize: 14, fontWeight: '700', color: '#0B1F3A' }} selectable>
            {shareBeaconStatus}
          </Text>
        )}
      </View>
      <LanguagePickerCard hideTrigger open={showOptions} onOpenChange={setShowOptions} />

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.chatList}
        showsVerticalScrollIndicator={false}
      >
        {rehearsingTrip && activeCognitiveSteps.length > 0 && (
          <View
            style={[
              styles.approachingCard,
              { borderColor: '#0F766E', borderWidth: 2, backgroundColor: '#ECFDF5' },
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
                  <Text style={styles.planActionText}>Where am I?</Text>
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
        {routineState === 'ASSESSING_FLEET' && !listening && <TypingBubble label="Looking into it…" />}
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
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.suggestRow}
        >
          <Pressable onPress={() => void handleAsk('Where am I?')} style={styles.suggest} accessibilityRole="button" accessibilityLabel="Where am I?">
            <Ionicons name="locate" size={18} color="#0B1F3A" />
            <Text style={styles.suggestText}>{uiString('assistant.whereAmI', language)}</Text>
          </Pressable>
          {cityQuickPrompts.slice(0, 3).map((q) => (
            <Pressable key={q} onPress={() => void handleAsk(q)} style={styles.suggest} accessibilityRole="button" accessibilityLabel={q}>
              <Text style={styles.suggestText} numberOfLines={1}>{q}</Text>
            </Pressable>
          ))}
          <Pressable onPress={() => void handleShareLiveTrip()} style={styles.suggest} accessibilityRole="button" accessibilityLabel="Share Live Trip with caregiver">
            <Ionicons name="share-social-outline" size={18} color="#0B1F3A" />
            <Text style={styles.suggestText}>Share Live Trip</Text>
          </Pressable>
          {activeCognitiveSteps.length > 0 && (
            <Pressable
              onPress={() => {
                setRehearseStepIdx(0);
                setRehearsingTrip((prev) => !prev);
              }}
              style={styles.suggest}
              accessibilityRole="button"
              accessibilityLabel={rehearsingTrip ? 'Close Rehearse My Trip' : 'Rehearse My Trip'}
            >
              <Ionicons name="footsteps-outline" size={18} color="#0B1F3A" />
              <Text style={styles.suggestText}>{rehearsingTrip ? 'Close Rehearsal' : 'Rehearse My Trip'}</Text>
            </Pressable>
          )}
        </ScrollView>

        <View style={styles.composerRow}>
          <View style={styles.inputPill}>
            <TextInput
              style={[styles.inputText, t.rtl && styles.rtlText]}
              value={query}
              onChangeText={setQuery}
              placeholder={listening ? 'Listening…' : t.askPlaceholder}
              placeholderTextColor={COLORS.textMuted}
              accessibilityLabel="Transit question input"
              returnKeyType="send"
              onSubmitEditing={() => void handleAsk(query)}
            />
            {query.trim().length > 0 && (
              <Pressable
                style={styles.sendInline}
                onPress={() => void handleAsk(query)}
                accessibilityRole="button"
                accessibilityLabel={t.askButton}
              >
                <Ionicons name="arrow-up" size={20} color={COLORS.white} />
              </Pressable>
            )}
          </View>
          <Pressable
            style={[styles.micBtn, listening && styles.micBtnLive]}
            onPress={handleVoiceMic}
            accessibilityRole="button"
            accessibilityLabel={listening ? `${wakePhrase} is listening. Tap to stop.` : `Talk to ${wakePhrase}`}
            accessibilityHint="Starts a spoken conversation to plan your trip"
          >
            <Ionicons name={listening ? 'stop' : 'mic'} size={28} color={listening ? COLORS.white : '#0B1F3A'} />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  suggestRow: { gap: 8, paddingHorizontal: 16, paddingVertical: 2 },
  suggest: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, borderRadius: 999, backgroundColor: '#E6EBF2', maxWidth: 300 },
  suggestText: { fontSize: 15, fontWeight: '700', color: '#0B1F3A', flexShrink: 1 },
  inputPill: { flex: 1, minHeight: 56, flexDirection: 'row', alignItems: 'center', borderRadius: 28, backgroundColor: '#FFFFFF', paddingLeft: 18, paddingRight: 6, boxShadow: '0 1px 6px rgba(11,31,58,0.10)' },
  inputText: { flex: 1, fontSize: 16, color: '#0B1F3A', paddingVertical: 8 },
  sendInline: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#0B1F3A', alignItems: 'center', justifyContent: 'center' },
  micBtn: { width: 56, height: 56, borderRadius: 28, backgroundColor: '#FFC20E', alignItems: 'center', justifyContent: 'center' },
  micBtnLive: { backgroundColor: '#C62828' },
  root: { flex: 1, backgroundColor: COLORS.bg },
  chatList: { padding: 16, gap: 14 },
  hero: { backgroundColor: '#FFC20E', paddingHorizontal: 16, paddingTop: 10, paddingBottom: 12, borderBottomLeftRadius: 20, borderBottomRightRadius: 20, gap: 8 },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  unityAvatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  heroTitle: { fontSize: 26, fontWeight: '800', color: '#0B1F3A', letterSpacing: -0.8 },
  heroSub: { fontSize: 15, color: '#0B1F3A', fontWeight: '600' },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignSelf: 'stretch' },
  chip: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, borderRadius: 999, backgroundColor: '#FFFFFF', maxWidth: '100%', flexShrink: 1 },
  chipText: { fontSize: 15, fontWeight: '700', color: '#0B1F3A', flexShrink: 1 },
  bubbleWrap: { maxWidth: '92%', gap: 8 },
  bubbleWrapUser: { alignSelf: 'flex-end' },
  bubbleWrapBot: { alignSelf: 'flex-start', width: '100%' },
  bubble: {
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 22,
  },
  bubbleUser: {
    backgroundColor: '#0B1F3A',
    borderBottomRightRadius: 6,
  },
  bubbleBot: {
    backgroundColor: '#FFFFFF',
    borderBottomLeftRadius: 6,
    boxShadow: '0 2px 10px rgba(11,31,58,0.08)',
  },
  bubbleText: { fontSize: 16, lineHeight: 23 },
  bubbleTextUser: { color: COLORS.white, fontWeight: '600' },
  bubbleTextBot: { color: '#0B1F3A' },
  largeText: { fontSize: 16, fontWeight: '700', lineHeight: 23 },
  rtlText: { textAlign: 'right', writingDirection: 'rtl' },
  fallbackNotice: {
    marginTop: 6,
    fontSize: 13,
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
  planActionText: { color: COLORS.primary, fontWeight: '700', fontSize: 13 },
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
  planActionPrimaryText: { color: COLORS.white, fontWeight: '700', fontSize: 13 },
  composerArea: {
    paddingTop: 8,
    paddingBottom: 10,
    gap: 10,
  },
  promptStrip: { paddingHorizontal: 12, gap: 8 },
  promptChip: {
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 12,
    paddingVertical: 7,
    minHeight: 48, justifyContent: 'center',
  },
  promptChipText: { fontSize: 13, fontWeight: '600', color: COLORS.text },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  input: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: RADIUS.pill,
    paddingHorizontal: 18,
    paddingVertical: 12,
    minHeight: 52,
    fontSize: 16,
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
    fontSize: 13,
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
    fontSize: 13,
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
  approachingBadgeText: { color: COLORS.white, fontSize: 13, fontWeight: '800' },
  approachingLine: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  approachingSub: { fontSize: 13, color: COLORS.textSecondary },
  unityBtn: {
    marginHorizontal: 16,
    minHeight: 68,
    borderRadius: 999,
    backgroundColor: '#0B1F3A',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  unityBtnLive: { backgroundColor: COLORS.danger },
  unityBtnText: { color: COLORS.white, fontSize: 18, fontWeight: '700' },
  micListening: { backgroundColor: COLORS.danger },
  micNoticeText: {
    fontSize: 13,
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
    paddingHorizontal: 16,
    paddingTop: 4,
    alignItems: 'flex-start',
  },
  langPill: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    borderRadius: 24,
    backgroundColor: '#FFFFFF',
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
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  langChipTextActive: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.primaryDark,
  },
  sendBtn: { backgroundColor: '#0B1F3A', width: 52, height: 52 },
});
