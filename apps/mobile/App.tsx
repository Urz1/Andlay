import React, { useEffect, useRef, useState } from 'react';
import { uiString } from '@inclusive-mobility/shared';
import {
  AppState,
  Image,
  Linking,
  Platform,
  StatusBar,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  View,
  PermissionsAndroid,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { CityPickerModal } from './src/components/CityPickerModal';
import {
  TelegramBottomNav,
  type NavTabItem,
  type NavTabKey,
} from './src/components/TelegramBottomNav';
import {
  AccessibilityProvider,
  useAccessibility,
} from './src/context/AccessibilityContext';
import { DriverScreen } from './src/screens/DriverScreen';
import { OnboardTrackerScreen } from './src/screens/OnboardTrackerScreen';
import { RoutesScreen } from './src/screens/RoutesScreen';
import { BrandLogo } from './src/components/BrandLogo';
import { IntroSplash } from './src/components/IntroSplash';
import { ProfileScreen } from './src/screens/ProfileScreen';
import { SafetyAndProfileScreen } from './src/screens/SafetyAndProfileScreen';
import { VoiceAssistantScreen } from './src/screens/VoiceAssistantScreen';
import { announceMultimodal } from './src/services/SpeechService';
import {
  parseVoiceLaunchUrl,
  startWebWakeWordListener,
} from './src/services/wakeWord';
import { ensureLocationPermission } from './src/services/permissions';
import { restoreRiderSession } from './src/services/TransitApiClient';
import { setActiveRider, useActiveRiderPhoto } from './src/services/profilePhoto';
import { WakeService } from './src/native/WakeService';
import { COLORS, FONT, OVERLAY, RADIUS, SHADOW, SPACE } from './src/theme/tokens';

type TabKey = NavTabKey;

function MainShell() {
  const [driverLaunch, setDriverLaunch] = useState<{ isDriver: boolean; driverId: string }>(() => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      return { isDriver: params.get('mode') === 'driver', driverId: params.get('driverId') ?? '' };
    }
    return { isDriver: false, driverId: '' };
  });
  // Native: open the driver console from a link such as inclusivemobility://?mode=driver&driverId=DRV-101
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const apply = (url: string | null) => {
      if (!url) return;
      const query = url.split('?')[1] ?? '';
      const params = new URLSearchParams(query);
      if (params.get('mode') === 'driver') {
        setDriverLaunch({ isDriver: true, driverId: params.get('driverId') ?? '' });
      } else if (params.get('mode') === 'rider') {
        setDriverLaunch({ isDriver: false, driverId: '' });
      }
    };
    void Linking.getInitialURL().then(apply);
    const sub = Linking.addEventListener('url', (e) => apply(e.url));
    return () => sub.remove();
  }, []);
  const [driverMounted, setDriverMounted] = useState(driverLaunch.isDriver);
  useEffect(() => {
    if (driverLaunch.isDriver) setDriverMounted(true);
  }, [driverLaunch.isDriver]);
  const [activeTab, setActiveTabRaw] = useState<TabKey>('voice');
  const [profileOpen, setProfileOpen] = useState(false);
  const riderPhoto = useActiveRiderPhoto();
  useEffect(() => {
    void restoreRiderSession().then((r) => setActiveRider(r?.riderId ?? null));
  }, []);
  const setActiveTab = (t: TabKey) => {
    setProfileOpen(false);
    setActiveTabRaw(t);
  };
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
    requestVoiceDictation,
    detectMyLocation,
    selectGlobalCityByQuery,
    language,
  } = useAccessibility();

  const requestVoiceRef = useRef<() => void>(() => {});
  requestVoiceRef.current = requestVoiceDictation;

  useEffect(() => {
    const handleLaunchUrl = (url: string | null) => {
      if (!url) return;
      const target = parseVoiceLaunchUrl(url);
      if (target.shouldOpenVoice) {
        setActiveTab('voice');
        if (target.query) {
          setPendingVoiceCommand(target.query);
        } else if (Platform.OS !== 'web') {
          requestVoiceRef.current();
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

  // Android: a foreground service hears the name even when the app is closed, then opens the app.
  // It is stopped while the app itself is using the microphone.
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    if (wakeWordEnabled && !isDictating) {
      // Location first; Android can only show one permission dialog at a time.
      void ensureLocationPermission()
        .then(() =>
          PermissionsAndroid.requestMultiple([
            'android.permission.RECORD_AUDIO',
            'android.permission.POST_NOTIFICATIONS',
          ] as never),
        )
        .then(() => WakeService.start(wakePhrase));
    } else {
      void WakeService.stop();
    }
  }, [wakeWordEnabled, isDictating, wakePhrase]);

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
            message: 'Where would you like to go?',
            profiles,
            language: t.ttsLocale,
            haptic: 'arrival',
            priority: 'high',
          });
          requestVoiceDictation();
        }
      },
    });

    return () => {
      controller.stop();
    };
  }, [wakeWordEnabled, isDictating, wakePhrase, t.ttsLocale, profiles, setWakeStatus, setPendingVoiceCommand, requestVoiceDictation]);

  const tabs: NavTabItem[] = [
    {
      key: 'voice',
      label: uiString('nav.assistant', language),
      icon: 'chatbubble-ellipses-outline',
      activeIcon: 'chatbubble-ellipses',
      hint: 'Conversational transit assistant',
      badgeDot: wakeWordEnabled,
    },
    {
      key: 'routes',
      label: uiString('nav.plan', language),
      icon: 'map-outline',
      activeIcon: 'map',
      hint: 'Interactive map, routes, and accessibility planner',
    },
    {
      key: 'onboard',
      label: uiString('nav.live', language),
      icon: 'navigate-outline',
      activeIcon: 'navigate',
      hint: 'Active trip and next-stop audio/haptic alerts',
    },
    {
      key: 'safety',
      label: uiString('nav.safety', language),
      icon: 'shield-checkmark-outline',
      activeIcon: 'shield-checkmark',
      hint: 'SOS, barrier reports, languages, and USSD',
    },
  ];

  const hasBanner = loadingCity || !!cityLoadError || !!cityPack.city.demo;
  const shortCityName = cityPack.city.name.split('(')[0].trim();

  return (
    <SafeAreaView style={styles.outerBg}>
      <StatusBar barStyle="dark-content" backgroundColor={COLORS.bg} />
      <View style={styles.phoneFrame}>
        <View style={styles.topBar}>
          <View style={styles.brandRow} accessible accessibilityLabel="Andlay" accessibilityRole="header">
            <BrandLogo size={32} />
          </View>

          <View style={styles.topActions}>
            {driverLaunch.isDriver && (
              <View style={[styles.wakePill, styles.wakePillActive]}>
                <Ionicons name="bus" size={14} color={COLORS.primaryDark} />
                <Text style={[styles.wakePillText, styles.wakePillTextActive]}>
                  Driver App
                </Text>
              </View>
            )}

            {!driverLaunch.isDriver && (
            <Pressable
              style={styles.cityPill}
              onPress={() => setCityModalOpen(true)}
              accessibilityRole="button"
              accessibilityLabel={`Active city ${cityPack.city.name} (${dataSource === 'live' ? 'Live' : 'Offline'}). Tap to switch city.`}
            >
              <View
                style={[
                  styles.statusDot,
                  { backgroundColor: dataSource === 'live' ? COLORS.success : COLORS.warning },
                ]}
              />
              <Text style={styles.cityPillText} numberOfLines={1}>
                {shortCityName}
              </Text>
              <Ionicons name="chevron-down" size={14} color={COLORS.textSecondary} />
            </Pressable>
            )}

            {!driverLaunch.isDriver && (
            <Pressable
              style={[
                styles.wakePill,
                styles.iconBtn,
                wakeWordEnabled && styles.wakePillActive,
              ]}
              onPress={() => setWakeWordEnabled(!wakeWordEnabled)}
              accessibilityRole="switch"
              accessibilityState={{ checked: wakeWordEnabled }}
              accessibilityLabel={`Hands-free wake word ${wakeWordEnabled ? 'on' : 'off'} for ${wakePhrase}`}
            >
              <Ionicons
                name={wakeWordEnabled ? 'mic' : 'mic-off-outline'}
                size={20}
                color={wakeWordEnabled ? COLORS.primaryDark : COLORS.textMuted}
              />
            </Pressable>
            )}

            {!driverLaunch.isDriver && (
            <Pressable
              style={[styles.wakePill, styles.iconBtn, { borderColor: COLORS.borderStrong }]}
              onPress={() => setProfileOpen((o) => !o)}
              accessibilityRole="button"
              accessibilityLabel="Your profile"
              accessibilityState={{ selected: profileOpen }}
            >
              {riderPhoto ? (
                <Image source={{ uri: riderPhoto }} style={{ width: 40, height: 40, borderRadius: 20 }} accessibilityIgnoresInvertColors />
              ) : (
                <Ionicons name={profileOpen ? 'person' : 'person-outline'} size={22} color={COLORS.primaryDark} />
              )}
            </Pressable>
            )}

            {driverLaunch.isDriver && (
            <Pressable
              style={[
                styles.wakePill,
                styles.iconBtn,
                { borderColor: COLORS.borderStrong },
                driverLaunch.isDriver && { flexShrink: 0 },
              ]}
              onPress={() =>
                setDriverLaunch((d) => ({ isDriver: !d.isDriver, driverId: d.driverId }))
              }
              accessibilityRole="button"
              accessibilityLabel={driverLaunch.isDriver ? 'Switch to rider app' : 'Open the driver console'}
            >
              <Ionicons
                name={driverLaunch.isDriver ? 'arrow-back' : 'bus-outline'}
                size={22}
                color={COLORS.primaryDark}
              />
            </Pressable>
            )}
          </View>
        </View>

        {hasBanner && <View style={{ height: OVERLAY.top }} />}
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

        <View
          style={[
            styles.content,
            {
              paddingTop: !hasBanner && (activeTab === 'voice' || activeTab === 'routes' || driverLaunch.isDriver) ? OVERLAY.top : 0,
              paddingBottom:
                !driverLaunch.isDriver && (activeTab === 'voice' || activeTab === 'routes')
                  ? OVERLAY.bottom
                  : 0,
            },
          ]}
        >
          {driverMounted && (
            <View style={{ flex: 1, display: driverLaunch.isDriver ? 'flex' : 'none' }}>
              <DriverScreen initialDriverId={driverLaunch.driverId} />
            </View>
          )}
          {driverLaunch.isDriver ? null : profileOpen ? (
            <ProfileScreen onOpenHelp={() => setActiveTab('safety')} />
          ) : (
            <>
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
                <SafetyAndProfileScreen
                  onOpenCityPicker={() => setCityModalOpen(true)}
                  onOpenDriver={() => setDriverLaunch((d) => ({ isDriver: true, driverId: d.driverId }))}
                />
              )}
            </>
          )}
        </View>

        {!driverLaunch.isDriver && (
          <View style={styles.navOverlay} pointerEvents="box-none">
            <TelegramBottomNav tabs={tabs} activeTab={activeTab} onSelect={setActiveTab} />
          </View>
        )}

        <CityPickerModal
          visible={cityModalOpen}
          cities={availableCities}
          selectedCityId={cityId}
          onSelect={setCityId}
          onDetectLocation={detectMyLocation}
          onSearchGlobalCity={selectGlobalCityByQuery}
          onClose={() => setCityModalOpen(false)}
        />
      </View>
    </SafeAreaView>
  );
}

export default function App() {
  // Show the entrance on every launch, and again when the app comes back after being away a while.
  const [introKey, setIntroKey] = useState(0);
  const leftAt = useRef(0);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') leftAt.current = Date.now();
      else if (state === 'active' && leftAt.current && Date.now() - leftAt.current > 60_000) {
        leftAt.current = 0;
        setIntroKey((k) => k + 1);
      }
    });
    return () => sub.remove();
  }, []);
  return (
    <AccessibilityProvider>
      <MainShell />
      <IntroSplash key={introKey} />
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
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 20,
    elevation: 20,
    backgroundColor: 'rgba(241,245,249,0.9)',
    paddingHorizontal: 16,
    paddingVertical: 12,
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
  topActions: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, justifyContent: 'flex-end' },
  iconBtn: { width: 48, height: 48, minHeight: 48, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 0 },
  cityPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.pill,
    paddingHorizontal: SPACE.md,
    minHeight: 48,
    flex: 1,
    minWidth: 0,
  },
  cityPillText: { fontSize: 13, fontWeight: '600', color: COLORS.text, flexShrink: 1, fontFamily: FONT.family },
  statusDot: { width: 8, height: 8, borderRadius: 999 },
  wakePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 12,
    minHeight: 48,
  },
  wakePillActive: {
    backgroundColor: COLORS.primaryLight,
    borderColor: COLORS.primary,
  },
  wakePillText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textMuted,
    fontFamily: FONT.family,
  },
  wakePillTextActive: {
    color: COLORS.primaryDark,
    fontWeight: '700',
  },
  loadingBanner: {
    backgroundColor: COLORS.accentLight,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  loadingBannerText: { color: COLORS.accent, fontWeight: '600', fontSize: 13 },
  errorBanner: {
    backgroundColor: COLORS.dangerLight,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.danger,
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 6,
  },
  errorBannerText: { color: COLORS.danger, fontWeight: '700', fontSize: 13 },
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
  cityPromptText: { fontSize: 13, fontWeight: '700', color: '#0C4A6E' },
  bannerActions: { flexDirection: 'row', gap: 6 },
  bannerBtn: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  bannerBtnText: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  bannerBtnPrimary: {
    backgroundColor: COLORS.primary,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  bannerBtnPrimaryText: { fontSize: 13, fontWeight: '700', color: COLORS.white },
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
  demoBannerText: { color: '#92400E', fontWeight: '700', fontSize: 13 },
  content: { flex: 1, minHeight: 0 },
  navOverlay: { position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 20, elevation: 20 },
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
  tabText: { color: COLORS.textMuted, fontSize: 13, fontWeight: '600' },
  tabSelectedText: { color: COLORS.primaryDark, fontSize: 13, fontWeight: '800' },
});
