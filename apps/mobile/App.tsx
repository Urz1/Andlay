import React, { useEffect, useState } from 'react';
import {
  Linking,
  Platform,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { CityPickerModal } from './src/components/CityPickerModal';
import {
  AccessibilityProvider,
  useAccessibility,
} from './src/context/AccessibilityContext';
import { OnboardTrackerScreen } from './src/screens/OnboardTrackerScreen';
import { RoutesScreen } from './src/screens/RoutesScreen';
import { SafetyAndProfileScreen } from './src/screens/SafetyAndProfileScreen';
import { VoiceAssistantScreen } from './src/screens/VoiceAssistantScreen';
import { announceMultimodal } from './src/services/SpeechService';
import {
  parseVoiceLaunchUrl,
  startWebWakeWordListener,
} from './src/services/wakeWord';
import { COLORS, FONT, RADIUS, SHADOW, SPACE } from './src/theme/tokens';

type TabKey = 'voice' | 'routes' | 'onboard' | 'safety';

function MainShell() {
  const [activeTab, setActiveTab] = useState<TabKey>('routes');
  const [cityModalOpen, setCityModalOpen] = useState(false);

  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      if (!document.getElementById('im-inter-font')) {
        const link = document.createElement('link');
        link.id = 'im-inter-font';
        link.rel = 'stylesheet';
        link.href =
          'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap';
        document.head.appendChild(link);
      }
      if (FONT.family) {
        document.body.style.fontFamily = FONT.family;
      }
    }
  }, []);
  const {
    t,
    profiles,
    cityPack,
    availableCities,
    cityId,
    setCityId,
    needsCitySelection,
    dismissCitySelection,
    cityLoadError,
    loadingCity,
    dataSource,
    refreshData,
    wakeWordEnabled,
    setWakeWordEnabled,
    wakePhrase,
    wakeStatus,
    setWakeStatus,
    isDictating,
    setPendingVoiceCommand,
  } = useAccessibility();

  useEffect(() => {
    const handleLaunchUrl = (url: string | null) => {
      if (!url) return;
      const target = parseVoiceLaunchUrl(url);
      if (target.shouldOpenVoice) {
        setActiveTab('voice');
        if (target.query) {
          setPendingVoiceCommand(target.query);
        }
      }
    };

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      handleLaunchUrl(window.location.href);
    }

    void Linking.getInitialURL().then(handleLaunchUrl);
    const sub = Linking.addEventListener('url', ({ url }) => handleLaunchUrl(url));
    return () => sub.remove();
  }, [setPendingVoiceCommand]);

  useEffect(() => {
    if (!wakeWordEnabled) {
      setWakeStatus('off');
      return;
    }

    if (isDictating) {
      // Release browser SpeechRecognition slot while active dictation is running
      return;
    }

    if (Platform.OS !== 'web') {
      // Native background/always-on wake uses Android ForegroundService + Siri/Assistant App Actions
      setWakeStatus('listening');
      return;
    }

    const controller = startWebWakeWordListener({
      wakePhrase,
      lang: t.ttsLocale,
      onStatusChange: setWakeStatus,
      onWake: (command) => {
        setActiveTab('voice');
        if (command) {
          setPendingVoiceCommand(command);
        } else {
          void announceMultimodal({
            message: "Yes, I'm listening.",
            profiles,
            language: t.ttsLocale,
            haptic: 'arrival',
          });
        }
      },
    });

    return () => {
      controller.stop();
    };
  }, [wakeWordEnabled, isDictating, wakePhrase, t.ttsLocale, profiles, setWakeStatus, setPendingVoiceCommand]);

  const tabs: {
    key: TabKey;
    label: string;
    icon: keyof typeof Ionicons.glyphMap;
    activeIcon: keyof typeof Ionicons.glyphMap;
    hint: string;
  }[] = [
    {
      key: 'voice',
      label: 'Assistant',
      icon: 'chatbubble-ellipses-outline',
      activeIcon: 'chatbubble-ellipses',
      hint: 'Conversational transit assistant',
    },
    {
      key: 'routes',
      label: 'Plan & Map',
      icon: 'map-outline',
      activeIcon: 'map',
      hint: 'Interactive map, routes, and accessibility planner',
    },
    {
      key: 'onboard',
      label: 'Live Trip',
      icon: 'navigate-outline',
      activeIcon: 'navigate',
      hint: 'Active trip and next-stop audio/haptic alerts',
    },
    {
      key: 'safety',
      label: 'Safety',
      icon: 'shield-checkmark-outline',
      activeIcon: 'shield-checkmark',
      hint: 'SOS, barrier reports, languages, and USSD',
    },
  ];

  const shortCityName = cityPack.city.name.split('(')[0].trim();

  return (
    <SafeAreaView style={styles.outerBg}>
      <View style={styles.phoneFrame}>
        <View style={styles.topBar}>
          <View style={styles.brandRow}>
            <View style={styles.brandMark}>
              <Ionicons name="bus" size={16} color={COLORS.white} />
            </View>
            <Text style={styles.brandTitle}>Inclusive Mobility</Text>
          </View>

          <View style={styles.topActions}>
            <Pressable
              style={styles.cityPill}
              onPress={() => setCityModalOpen(true)}
              accessibilityRole="button"
              accessibilityLabel={`Active city ${cityPack.city.name}. Tap to switch city.`}
            >
              <Ionicons name="location" size={14} color={COLORS.primary} />
              <Text style={styles.cityPillText} numberOfLines={1}>
                {shortCityName} · {cityPack.city.currency}
              </Text>
              <Ionicons name="chevron-down" size={14} color={COLORS.textSecondary} />
            </Pressable>

            <Pressable
              style={[
                styles.wakePill,
                wakeWordEnabled && styles.wakePillActive,
              ]}
              onPress={() => setWakeWordEnabled(!wakeWordEnabled)}
              accessibilityRole="switch"
              accessibilityState={{ checked: wakeWordEnabled }}
              accessibilityLabel={`Hands-free wake word ${wakeWordEnabled ? 'on' : 'off'} for ${wakePhrase}`}
            >
              <Ionicons
                name={wakeWordEnabled ? 'mic' : 'mic-off-outline'}
                size={13}
                color={wakeWordEnabled ? COLORS.primary : COLORS.textMuted}
              />
              <Text
                style={[
                  styles.wakePillText,
                  wakeWordEnabled && styles.wakePillTextActive,
                ]}
              >
                {wakeWordEnabled
                  ? wakeStatus === 'unsupported'
                    ? 'No Mic'
                    : 'Wake On'
                  : 'Wake'}
              </Text>
            </Pressable>

            <View
              style={[
                styles.statusDotPill,
                dataSource === 'live' ? styles.statusLive : styles.statusOffline,
              ]}
            >
              <View
                style={[
                  styles.statusDot,
                  { backgroundColor: dataSource === 'live' ? COLORS.success : COLORS.warning },
                ]}
              />
              <Text style={styles.statusDotText}>
                {dataSource === 'live' ? 'Live' : 'Offline'}
              </Text>
            </View>
          </View>
        </View>

        {loadingCity && (
          <View style={styles.loadingBanner} accessible accessibilityLiveRegion="polite">
            <Text style={styles.loadingBannerText}>Loading {cityId} transit pack...</Text>
          </View>
        )}

        {cityLoadError && (
          <View style={styles.errorBanner} accessible accessibilityRole="alert">
            <Text style={styles.errorBannerText}>{cityLoadError}</Text>
            <View style={styles.bannerActions}>
              <Pressable
                style={styles.bannerBtn}
                onPress={() => void refreshData()}
                accessibilityRole="button"
                accessibilityLabel="Retry loading city pack"
              >
                <Text style={styles.bannerBtnText}>Retry</Text>
              </Pressable>
              <Pressable
                style={styles.bannerBtn}
                onPress={() => setCityModalOpen(true)}
                accessibilityRole="button"
                accessibilityLabel="Choose another city"
              >
                <Text style={styles.bannerBtnText}>Switch City</Text>
              </Pressable>
            </View>
          </View>
        )}

        {needsCitySelection && !cityLoadError && (
          <View style={styles.cityPromptBar} accessible accessibilityRole="summary">
            <Text style={styles.cityPromptText}>
              Confirm your city or tap to switch:
            </Text>
            <View style={styles.bannerActions}>
              <Pressable
                style={styles.bannerBtn}
                onPress={() => setCityModalOpen(true)}
                accessibilityRole="button"
              >
                <Text style={styles.bannerBtnText}>Choose City</Text>
              </Pressable>
              <Pressable
                style={styles.bannerBtnPrimary}
                onPress={dismissCitySelection}
                accessibilityRole="button"
              >
                <Text style={styles.bannerBtnPrimaryText}>Use {shortCityName}</Text>
              </Pressable>
            </View>
          </View>
        )}

        {cityPack.city.demo && (
          <View
            style={styles.demoBanner}
            accessible
            accessibilityRole="alert"
            accessibilityLabel="Demo data active: routes, stops, and ETAs are simulated sample data."
          >
            <Ionicons name="flask-outline" size={14} color="#92400E" />
            <Text style={styles.demoBannerText}>
              Demo mode — simulated routes, stops &amp; ETAs
            </Text>
          </View>
        )}

        <View style={styles.content}>
          {activeTab === 'voice' && (
            <VoiceAssistantScreen
              onNavigateToRoutes={() => setActiveTab('routes')}
              onNavigateToOnboard={() => setActiveTab('onboard')}
            />
          )}
          {activeTab === 'routes' && (
            <RoutesScreen onNavigateToOnboard={() => setActiveTab('onboard')} />
          )}
          {activeTab === 'onboard' && <OnboardTrackerScreen />}
          {activeTab === 'safety' && (
            <SafetyAndProfileScreen onOpenCityPicker={() => setCityModalOpen(true)} />
          )}
        </View>

        <View style={styles.tabBar} accessibilityRole="tablist">
          {tabs.map((tab) => {
            const selected = activeTab === tab.key;
            return (
              <Pressable
                key={tab.key}
                style={[styles.tabButton, selected && styles.tabSelected]}
                onPress={() => setActiveTab(tab.key)}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                accessibilityLabel={tab.label}
                accessibilityHint={tab.hint}
              >
                <Ionicons
                  name={selected ? tab.activeIcon : tab.icon}
                  size={20}
                  color={selected ? COLORS.primary : COLORS.textMuted}
                />
                <Text style={selected ? styles.tabSelectedText : styles.tabText}>
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <CityPickerModal
          visible={cityModalOpen}
          cities={availableCities}
          selectedCityId={cityId}
          onSelect={setCityId}
          onClose={() => setCityModalOpen(false)}
        />
      </View>
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <AccessibilityProvider>
      <MainShell />
    </AccessibilityProvider>
  );
}

const styles = StyleSheet.create({
  outerBg: {
    flex: 1,
    ...(Platform.OS === 'web' ? { height: '100vh' as unknown as number } : {}),
    backgroundColor: Platform.OS === 'web' ? '#E2E8F0' : COLORS.bg,
    alignItems: 'center',
  },
  phoneFrame: {
    flex: 1,
    width: '100%',
    ...(Platform.OS === 'web' ? { height: '100%' as unknown as number } : {}),
    maxWidth: Platform.OS === 'web' ? 480 : undefined,
    backgroundColor: COLORS.bg,
    ...(Platform.OS === 'web' ? SHADOW.card : {}),
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surface,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    gap: 8,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  brandMark: {
    width: 28,
    height: 28,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: { fontSize: 15, fontWeight: '700', color: COLORS.text, letterSpacing: -0.3, fontFamily: FONT.family },
  topActions: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  cityPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.pill,
    paddingHorizontal: SPACE.md,
    paddingVertical: 6,
    maxWidth: 185,
    minWidth: 0,
  },
  cityPillText: { fontSize: 12, fontWeight: '600', color: COLORS.text, flexShrink: 1, fontFamily: FONT.family },
  statusDotPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  wakePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  wakePillActive: {
    backgroundColor: COLORS.primaryLight,
    borderColor: COLORS.primary,
  },
  wakePillText: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.textMuted,
    fontFamily: FONT.family,
  },
  wakePillTextActive: {
    color: COLORS.primaryDark,
    fontWeight: '700',
  },
  statusLive: { backgroundColor: COLORS.successLight },
  statusOffline: { backgroundColor: COLORS.warningLight },
  statusDot: { width: 7, height: 7, borderRadius: 999 },
  statusDotText: { fontSize: 11, fontWeight: '700', color: COLORS.text },
  loadingBanner: {
    backgroundColor: COLORS.accentLight,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  loadingBannerText: { color: COLORS.accent, fontWeight: '600', fontSize: 12 },
  errorBanner: {
    backgroundColor: COLORS.dangerLight,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.danger,
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 6,
  },
  errorBannerText: { color: COLORS.danger, fontWeight: '700', fontSize: 12 },
  cityPromptBar: {
    backgroundColor: COLORS.accentLight,
    borderBottomWidth: 1,
    borderBottomColor: '#7DD3FC',
    paddingHorizontal: 14,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  cityPromptText: { fontSize: 12, fontWeight: '700', color: '#0C4A6E' },
  bannerActions: { flexDirection: 'row', gap: 6 },
  bannerBtn: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  bannerBtnText: { fontSize: 12, fontWeight: '700', color: COLORS.text },
  bannerBtnPrimary: {
    backgroundColor: COLORS.primary,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  bannerBtnPrimaryText: { fontSize: 12, fontWeight: '700', color: COLORS.white },
  demoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.warningLight,
    borderBottomWidth: 1,
    borderBottomColor: '#F59E0B',
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  demoBannerText: { color: '#92400E', fontWeight: '700', fontSize: 12 },
  content: { flex: 1, minHeight: 0 },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingVertical: 6,
    paddingHorizontal: 6,
  },
  tabButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    borderRadius: RADIUS.md,
    gap: 3,
  },
  tabSelected: {
    backgroundColor: COLORS.primaryLight,
  },
  tabText: { color: COLORS.textMuted, fontSize: 11, fontWeight: '600' },
  tabSelectedText: { color: COLORS.primaryDark, fontSize: 11, fontWeight: '800' },
});
