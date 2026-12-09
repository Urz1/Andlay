import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  getAccessibilityRoutineConfig,
  SAMPLE_CITY_PACKS,
  TRANSIT_I18N,
  type AccessibilityProfile,
  type AccessibilityRoutineConfig,
  type CityConfig,
  type CityPack,
  type DetectedCountryInfo,
  type EtaEstimate,
  type HazardReport,
  type SupportedLanguage,
  type TransitTranslations,
} from '@inclusive-mobility/shared';
import {
  detectLocationAndCountryOfflineFirst,
  fetchCityPackOfflineFirst,
  fetchCityRegistryOfflineSafe,
  fetchLiveEtasOfflineFirst,
  getSavedCityId,
  saveSelectedCityId,
  searchAndResolveGlobalCity,
  submitCrowdBeacon,
  submitHazardReport,
} from '../services/TransitApiClient';
import type { WakeWordStatus } from '../services/wakeWord';

interface AccessibilityContextValue {
  profiles: AccessibilityProfile[];
  routineConfig: AccessibilityRoutineConfig;
  toggleProfile: (profile: AccessibilityProfile) => void;
  language: SupportedLanguage;
  setLanguage: (lang: SupportedLanguage) => void;
  t: TransitTranslations;
  availableCities: CityConfig[];
  cityId: string;
  setCityId: (id: string) => void;
  needsCitySelection: boolean;
  dismissCitySelection: () => void;
  cityPack: CityPack;
  etas: EtaEstimate[];
  selectedStopId: string | null;
  setSelectedStopId: (stopId: string | null) => void;
  reportBusBeacon: (routeId: string, minutesAway: number) => Promise<boolean>;
  refreshData: () => Promise<void>;
  dataSource: 'live' | 'offline_cache';
  loadingCity: boolean;
  cityLoadError: string | null;
  localHazards: HazardReport[];
  addHazard: (hazard: Omit<HazardReport, 'id' | 'status' | 'createdAtIso'>) => Promise<void>;
  wakeWordEnabled: boolean;
  setWakeWordEnabled: (enabled: boolean) => void;
  wakePhrase: string;
  setWakePhrase: (phrase: string) => void;
  wakeStatus: WakeWordStatus;
  setWakeStatus: (status: WakeWordStatus) => void;
  isDictating: boolean;
  setIsDictating: (dictating: boolean) => void;
  pendingVoiceCommand: string | null;
  setPendingVoiceCommand: (cmd: string | null) => void;
  pendingDictationTick: number;
  requestVoiceDictation: () => void;
  userCoords: { lat: number; lon: number } | null;
  detectedCountry: DetectedCountryInfo | null;
  detectMyLocation: () => Promise<void>;
  selectGlobalCityByQuery: (query: string) => Promise<boolean>;
}

const AccessibilityContext = createContext<AccessibilityContextValue | null>(null);

export function AccessibilityProvider({ children }: { children: React.ReactNode }) {
  const [profiles, setProfiles] = useState<AccessibilityProfile[]>(['voice_first']);
  const [language, setLanguage] = useState<SupportedLanguage>('en');

  useEffect(() => {
    void AsyncStorage.getItem('@im_accessibility_profiles_v1').then((raw) => {
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw) as AccessibilityProfile[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          setProfiles(parsed);
        }
      } catch {
        // ignore corrupt storage
      }
    });
  }, []);
  const defaultCityId = Object.keys(SAMPLE_CITY_PACKS)[0] ?? 'addis-central-spine';
  const [availableCities, setAvailableCities] = useState<CityConfig[]>(() =>
    Object.values(SAMPLE_CITY_PACKS).map((p) => p.city),
  );
  const [cityId, setCityIdState] = useState<string>(defaultCityId);
  const [needsCitySelection, setNeedsCitySelection] = useState<boolean>(false);
  const [cityPack, setCityPack] = useState<CityPack>(
    SAMPLE_CITY_PACKS[defaultCityId],
  );
  const [etas, setEtas] = useState<EtaEstimate[]>([]);
  const [selectedStopId, setSelectedStopId] = useState<string | null>(null);
  const [dataSource, setDataSource] = useState<'live' | 'offline_cache'>('offline_cache');
  const [loadingCity, setLoadingCity] = useState<boolean>(false);
  const [cityLoadError, setCityLoadError] = useState<string | null>(null);
  const [extraHazards, setExtraHazards] = useState<HazardReport[]>([]);
  const [wakeWordEnabled, setWakeWordEnabled] = useState<boolean>(false);
  const [wakePhrase, setWakePhrase] = useState<string>('Inclusive');
  const [wakeStatus, setWakeStatus] = useState<WakeWordStatus>('off');
  const [isDictating, setIsDictating] = useState<boolean>(false);
  const [pendingVoiceCommand, setPendingVoiceCommand] = useState<string | null>(null);
  const [pendingDictationTick, setPendingDictationTick] = useState<number>(0);
  const [userCoords, setUserCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [detectedCountry, setDetectedCountry] = useState<DetectedCountryInfo | null>(null);
  const requestVoiceDictation = useCallback(() => {
    setPendingDictationTick((n) => n + 1);
  }, []);

  const detectMyLocation = useCallback(async () => {
    const detected = await detectLocationAndCountryOfflineFirst(SAMPLE_CITY_PACKS);
    if (!detected) return;
    setUserCoords(detected.coords);
    setDetectedCountry(detected.country);
    setCityPack(detected.pack);
    setCityIdState(detected.pack.city.id);
    setNeedsCitySelection(false);
    setAvailableCities((prev) =>
      prev.some((c) => c.id === detected.pack.city.id)
        ? prev
        : [detected.pack.city, ...prev],
    );
    const liveEtas = await fetchLiveEtasOfflineFirst({ pack: detected.pack, profiles });
    setEtas(liveEtas);
    setCityLoadError(null);
    void saveSelectedCityId(detected.pack.city.id);
  }, [profiles]);

  const selectGlobalCityByQuery = useCallback(
    async (query: string): Promise<boolean> => {
      const found = await searchAndResolveGlobalCity(query, SAMPLE_CITY_PACKS);
      if (!found) return false;
      setUserCoords(found.coords);
      setDetectedCountry(found.country);
      setCityPack(found.pack);
      setCityIdState(found.pack.city.id);
      setNeedsCitySelection(false);
      setAvailableCities((prev) =>
        prev.some((c) => c.id === found.pack.city.id)
          ? prev
          : [found.pack.city, ...prev],
      );
      const liveEtas = await fetchLiveEtasOfflineFirst({ pack: found.pack, profiles });
      setEtas(liveEtas);
      setCityLoadError(null);
      void saveSelectedCityId(found.pack.city.id);
      return true;
    },
    [profiles],
  );

  useEffect(() => {
    void getSavedCityId().then((saved) => {
      if (saved && !saved.startsWith('global-')) {
        setCityIdState(saved);
      } else {
        setNeedsCitySelection(true);
        void detectMyLocation();
      }
    });
  }, []);

  const setCityId = useCallback((nextCityId: string) => {
    setCityIdState(nextCityId);
    setNeedsCitySelection(false);
    void saveSelectedCityId(nextCityId);
  }, []);

  const dismissCitySelection = useCallback(() => {
    setNeedsCitySelection(false);
    void saveSelectedCityId(cityId);
  }, [cityId]);

  const refreshData = useCallback(async () => {
    if (cityId.startsWith('global-') && cityPack.city.id === cityId) {
      return;
    }
    setLoadingCity(true);
    try {
      const [registry, packRes] = await Promise.all([
        fetchCityRegistryOfflineSafe(),
        fetchCityPackOfflineFirst(cityId),
      ]);
      setAvailableCities(registry);
      if (!packRes.pack) {
        setCityLoadError(packRes.error ?? `City "${cityId}" is unavailable offline.`);
        return;
      }
      setCityLoadError(null);
      const { pack, source } = packRes;
      const liveEtas = await fetchLiveEtasOfflineFirst({ pack, profiles });
      setCityPack(pack);
      setEtas(liveEtas);
      setDataSource(source === 'live' ? 'live' : 'offline_cache');
      if (source === 'live') {
        setExtraHazards((prev) => prev.filter((h) => !h.id.startsWith('haz-local-')));
      }
      setSelectedStopId((prev) =>
        prev && pack.stops.some((s) => s.id === prev)
          ? prev
          : (pack.stops[pack.stops.length - 1]?.id ?? null),
      );
    } finally {
      setLoadingCity(false);
    }
  }, [cityId, profiles]);

  const reportBusBeacon = useCallback(
    async (routeId: string, minutesAway: number) => {
      const ok = await submitCrowdBeacon({
        cityId: cityPack.city.id,
        routeId,
        minutesAway,
      });
      if (ok) {
        await refreshData();
      }
      return ok;
    },
    [cityPack.city.id, refreshData],
  );

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const toggleProfile = (profile: AccessibilityProfile) => {
    setProfiles((prev) => {
      const next = prev.includes(profile)
        ? prev.length > 1
          ? prev.filter((p) => p !== profile)
          : prev
        : [profile, ...prev];
      void AsyncStorage.setItem('@im_accessibility_profiles_v1', JSON.stringify(next));
      return next;
    });
  };

  const routineConfig = useMemo(
    () => getAccessibilityRoutineConfig(profiles, cityPack.city),
    [profiles, cityPack.city],
  );

  const t = useMemo(() => TRANSIT_I18N[language], [language]);

  const localHazards = useMemo(() => {
    const byId = new Map<string, HazardReport>();
    for (const h of extraHazards) {
      if (h.cityId === cityPack.city.id) byId.set(h.id, h);
    }
    for (const h of cityPack.hazards) {
      byId.set(h.id, h);
    }
    return Array.from(byId.values());
  }, [extraHazards, cityPack]);

  const addHazard = async (
    hazard: Omit<HazardReport, 'id' | 'status' | 'createdAtIso'>,
  ) => {
    // Flag hazard locally immediately so <50ms deterministic rerouting runs without waiting on network
    const optimisticId = `haz-local-${Date.now()}`;
    const optimisticHazard: HazardReport = {
      ...hazard,
      id: optimisticId,
      status: 'reported',
      createdAtIso: new Date().toISOString(),
    };
    setExtraHazards((prev) => [optimisticHazard, ...prev]);

    const saved = await submitHazardReport(hazard);
    setExtraHazards((prev) =>
      prev.map((item) => (item.id === optimisticId ? saved : item)),
    );
  };

  const cityPackWithHazards = useMemo(
    () => ({
      ...cityPack,
      hazards: localHazards,
    }),
    [cityPack, localHazards],
  );

  return (
    <AccessibilityContext.Provider
      value={{
        profiles,
        routineConfig,
        toggleProfile,
        language,
        setLanguage,
        t,
        availableCities,
        cityId,
        setCityId,
        needsCitySelection,
        dismissCitySelection,
        cityPack: cityPackWithHazards,
        etas,
        selectedStopId,
        setSelectedStopId,
        reportBusBeacon,
        refreshData,
        dataSource,
        loadingCity,
        cityLoadError,
        localHazards,
        addHazard,
        wakeWordEnabled,
        setWakeWordEnabled,
        wakePhrase,
        setWakePhrase,
        wakeStatus,
        setWakeStatus,
        isDictating,
        setIsDictating,
        pendingVoiceCommand,
        setPendingVoiceCommand,
        pendingDictationTick,
        requestVoiceDictation,
        userCoords,
        detectedCountry,
        detectMyLocation,
        selectGlobalCityByQuery,
      }}
    >
      {children}
    </AccessibilityContext.Provider>
  );
}

export function useAccessibility(): AccessibilityContextValue {
  const ctx = useContext(AccessibilityContext);
  if (!ctx) {
    throw new Error('useAccessibility must be used inside AccessibilityProvider');
  }
  return ctx;
}
