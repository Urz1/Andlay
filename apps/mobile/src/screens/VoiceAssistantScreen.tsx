import React, { useEffect, useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  buildEtaEstimate,
  filterRoutesForProfiles,
  formatEtaSourceLabel,
  parseTransitIntent,
  planAccessibleTrip,
} from '@inclusive-mobility/shared';
import { useAccessibility } from '../context/AccessibilityContext';
import { announceMultimodal } from '../services/SpeechService';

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

export function VoiceAssistantScreen() {
  const { cityPack, profiles, t, dataSource, etas } = useAccessibility();
  const [query, setQuery] = useState('');
  const [responseText, setResponseText] = useState(t.defaultWelcome);
  const [ttsFallbackNotice, setTtsFallbackNotice] = useState<string | null>(null);
  const [listening, setListening] = useState(false);

  // Keep welcome text synchronized when language or city changes
  useEffect(() => {
    setResponseText(t.defaultWelcome);
    setTtsFallbackNotice(null);
  }, [t, cityPack.city.id]);

  const stopsById = useMemo(
    () => new Map(cityPack.stops.map((s) => [s.id, s])),
    [cityPack.stops],
  );

  const etaByRouteId = useMemo(
    () => new Map(etas.map((e) => [e.routeId, e])),
    [etas],
  );

  const handleAsk = async (raw: string) => {
    const text = raw.trim();
    if (!text) return;

    const parsed = parseTransitIntent(text);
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
    const isDemo = Boolean((cityPack.city as { demo?: boolean }).demo);
    if (parsed.intent === 'FIND_ROUTE' || parsed.intent === 'ACCESSIBILITY_CHECK') {
      const plan = planAccessibleTrip({
        pack: cityPack,
        profiles: activeProfiles,
        originQuery: parsed.originQuery,
        destinationQuery: parsed.destinationQuery,
      });
      if (plan.kind === 'transit_route' && plan.route) {
        const liveEta =
          etaByRouteId.get(plan.route.id) ??
          buildEtaEstimate({
            route: plan.route,
            stopId: plan.route.stopIds[0],
            isDemo,
          });
        const sourceWords = formatEtaSourceLabel(liveEta.dataSource);
        reply = `${plan.guidanceSteps.join(' ')} ${t.etaSummary(plan.route.code, liveEta.minutesAway, plan.route.vehicleAccessibility.audioStopAnnouncements)} Source: ${sourceWords}.`;
      } else {
        reply = `${t.noStepFreeMatch} (${plan.fallbackModes.join(', ')})`;
      }
    } else if (parsed.intent === 'NEXT_BUS_ETA') {
      const top = matchingRoutes[0] ?? cityPack.routes[0];
      const eta =
        etaByRouteId.get(top.id) ??
        buildEtaEstimate({ route: top, stopId: top.stopIds[0], isDemo });
      const sourceWords = formatEtaSourceLabel(eta.dataSource);
      reply = `${t.etaSummary(
        top.code,
        eta.minutesAway,
        top.vehicleAccessibility.audioStopAnnouncements,
      )} Source: ${sourceWords}.`;
    } else if (parsed.intent === 'ONBOARD_ALERTS') {
      reply = `${t.tabs.onboard}: ${t.approachingStop(cityPack.stops[cityPack.stops.length - 1]?.name ?? 'Stop', 180)}`;
    } else if (parsed.intent === 'REPORT_BARRIER') {
      reply = `${t.tabs.safety} → SDG 9 Barrier Report.`;
    } else if (parsed.intent === 'SOS_SHARE') {
      reply = `${t.tabs.safety} → Share Live Trip / Caregiver SOS.`;
    } else {
      reply = `${cityPack.city.name}: ${matchingRoutes.length} route(s). ${t.defaultWelcome}`;
    }

    setResponseText(reply);
    const result = await announceMultimodal({
      message: reply,
      profiles,
      language: t.ttsLocale,
      haptic: 'arrival',
    });
    setTtsFallbackNotice(result.fallbackNotice ?? null);
  };

  const handleVoiceMic = () => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const win = window as unknown as {
        SpeechRecognition?: new () => WebSpeechRecognition;
        webkitSpeechRecognition?: new () => WebSpeechRecognition;
      };
      const SpeechRec = win.SpeechRecognition ?? win.webkitSpeechRecognition;
      if (SpeechRec) {
        const rec = new SpeechRec();
        rec.lang = t.ttsLocale;
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        setListening(true);
        rec.onresult = (ev) => {
          const transcript = ev.results?.[0]?.[0]?.transcript ?? '';
          setQuery(transcript);
          setListening(false);
          if (transcript) void handleAsk(transcript);
        };
        rec.onerror = () => setListening(false);
        rec.onend = () => setListening(false);
        rec.start();
        return;
      }
    }
    const fallbackPrompt = t.quickPrompts[0];
    setQuery(fallbackPrompt);
    void handleAsk(fallbackPrompt);
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text
        style={[styles.heading, t.rtl && styles.rtlText]}
        accessibilityRole="header"
      >
        {t.voiceHeading} ({cityPack.city.name} ·{' '}
        {dataSource === 'live' ? 'Live' : 'Offline'})
      </Text>

      <View
        style={styles.responseCard}
        accessible
        accessibilityLiveRegion="polite"
        accessibilityLabel={`Assistant response: ${responseText}`}
      >
        <Text style={styles.responseLabel}>Assistant Response</Text>
        <Text
          style={[
            styles.responseText,
            ttsFallbackNotice ? styles.largeFallbackText : undefined,
            t.rtl && styles.rtlText,
          ]}
        >
          {responseText}
        </Text>
        {ttsFallbackNotice && (
          <Text style={styles.fallbackNotice}>{ttsFallbackNotice}</Text>
        )}
      </View>

      <TextInput
        style={[styles.input, t.rtl && styles.rtlText]}
        value={query}
        onChangeText={setQuery}
        placeholder={t.askPlaceholder}
        placeholderTextColor="#64748B"
        accessibilityLabel="Transit question input"
        accessibilityHint="Type or dictate a question about buses, routes, or arrival times"
        returnKeyType="send"
        onSubmitEditing={() => void handleAsk(query)}
      />

      <View style={styles.actionRow}>
        <Pressable
          style={[styles.primaryButton, styles.flexButton]}
          onPress={() => void handleAsk(query)}
          accessibilityRole="button"
          accessibilityLabel={t.askButton}
        >
          <Text style={styles.primaryButtonText}>{t.askButton}</Text>
        </Pressable>

        <Pressable
          style={[styles.micButton, listening && styles.micListening]}
          onPress={handleVoiceMic}
          accessibilityRole="button"
          accessibilityLabel={listening ? 'Listening for voice' : 'Speak question'}
        >
          <Text style={styles.primaryButtonText}>
            {listening ? 'Listening...' : 'Speak'}
          </Text>
        </Pressable>
      </View>

      <Text
        style={[styles.subheading, t.rtl && styles.rtlText]}
        accessibilityRole="header"
      >
        {t.quickPromptsTitle}
      </Text>
      {t.quickPrompts.map((prompt) => (
        <Pressable
          key={prompt}
          style={styles.promptButton}
          onPress={() => {
            setQuery(prompt);
            void handleAsk(prompt);
          }}
          accessibilityRole="button"
          accessibilityLabel={`Ask: ${prompt}`}
        >
          <Text style={[styles.promptText, t.rtl && styles.rtlText]}>
            {prompt}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  heading: { fontSize: 22, fontWeight: '700', color: '#0F172A' },
  subheading: { fontSize: 16, fontWeight: '600', color: '#1E293B', marginTop: 8 },
  rtlText: { textAlign: 'right' },
  responseCard: {
    backgroundColor: '#0F172A',
    padding: 16,
    borderRadius: 12,
  },
  responseLabel: { color: '#94A3B8', fontSize: 12, marginBottom: 4 },
  responseText: { color: '#F8FAFC', fontSize: 17, lineHeight: 24 },
  largeFallbackText: { fontSize: 22, lineHeight: 30, fontWeight: '700' },
  fallbackNotice: {
    marginTop: 8,
    color: '#FDE047',
    fontSize: 13,
    fontWeight: '600',
  },
  input: {
    borderWidth: 2,
    borderColor: '#0F766E',
    borderRadius: 10,
    padding: 14,
    fontSize: 16,
    color: '#0F172A',
    backgroundColor: '#FFFFFF',
  },
  actionRow: { flexDirection: 'row', gap: 10 },
  flexButton: { flex: 1 },
  primaryButton: {
    backgroundColor: '#0F766E',
    paddingVertical: 16,
    borderRadius: 10,
    alignItems: 'center',
  },
  micButton: {
    backgroundColor: '#1D4ED8',
    paddingVertical: 16,
    paddingHorizontal: 20,
    borderRadius: 10,
    alignItems: 'center',
  },
  micListening: { backgroundColor: '#B91C1C' },
  primaryButtonText: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },
  promptButton: {
    backgroundColor: '#E2E8F0',
    padding: 14,
    borderRadius: 10,
  },
  promptText: { color: '#0F172A', fontSize: 15, fontWeight: '500' },
});
