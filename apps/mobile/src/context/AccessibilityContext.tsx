import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  SAMPLE_CITY_PACKS,
  TRANSIT_I18N,
  type AccessibilityProfile,
  type CityConfig,
  type CityPack,
  type EtaEstimate,
  type HazardReport,
  type SupportedLanguage,
  type TransitTranslations,
} from '@inclusive-mobility/shared';
import {
  fetchCityPackOfflineFirst,
  fetchCityRegistryOfflineSafe,
  fetchLiveEtasOfflineFirst,
  getSavedCityId,
  saveSelectedCityId,
  submitCrowdBeacon,
  submitHazardReport,
} from '../services/TransitApiClient';
import type { WakeWordStatus } from '../services/wakeWord';

interface AccessibilityContextValue {
  profiles: AccessibilityProfile[];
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
}

const AccessibilityContext = createContext<AccessibilityContextValue | null>(null);

export function AccessibilityProvider({ children }: { children: React.ReactNode }) {
  const [profiles, setProfiles] = useState<AccessibilityProfile[]>(['voice_first']);
  const [language, setLanguage] = useState<SupportedLanguage>('en');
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

  useEffect(() => {
    void getSavedCityId().then((saved) => {
      if (saved) {
        setCityIdState(saved);
      } else {
        setNeedsCitySelection(true);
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
      if (prev.includes(profile)) {
        return prev.length > 1 ? prev.filter((p) => p !== profile) : prev;
      }
      return [...prev, profile];
    });
  };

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
    const saved = await submitHazardReport(hazard);
    setExtraHazards((prev) => [saved, ...prev]);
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
