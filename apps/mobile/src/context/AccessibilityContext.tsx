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
  type CityPack,
  type EtaEstimate,
  type HazardReport,
  type SupportedLanguage,
  type TransitTranslations,
} from '@inclusive-mobility/shared';
import {
  fetchCityPackOfflineFirst,
  fetchLiveEtasOfflineFirst,
  submitCrowdBeacon,
  submitHazardReport,
} from '../services/TransitApiClient';

interface AccessibilityContextValue {
  profiles: AccessibilityProfile[];
  toggleProfile: (profile: AccessibilityProfile) => void;
  language: SupportedLanguage;
  setLanguage: (lang: SupportedLanguage) => void;
  t: TransitTranslations;
  cityId: string;
  setCityId: (id: string) => void;
  cityPack: CityPack;
  etas: EtaEstimate[];
  selectedStopId: string | null;
  setSelectedStopId: (stopId: string | null) => void;
  reportBusBeacon: (routeId: string, minutesAway: number) => Promise<boolean>;
  refreshData: () => Promise<void>;
  dataSource: 'live' | 'offline_cache';
  localHazards: HazardReport[];
  addHazard: (hazard: Omit<HazardReport, 'id' | 'status' | 'createdAtIso'>) => Promise<void>;
}

const AccessibilityContext = createContext<AccessibilityContextValue | null>(null);

export function AccessibilityProvider({ children }: { children: React.ReactNode }) {
  const [profiles, setProfiles] = useState<AccessibilityProfile[]>(['voice_first']);
  const [language, setLanguage] = useState<SupportedLanguage>('en');
  const [cityId, setCityId] = useState<string>('addis-piassa-corridor');
  const [cityPack, setCityPack] = useState<CityPack>(
    SAMPLE_CITY_PACKS['addis-piassa-corridor'],
  );
  const [etas, setEtas] = useState<EtaEstimate[]>([]);
  const [selectedStopId, setSelectedStopId] = useState<string | null>(null);
  const [dataSource, setDataSource] = useState<'live' | 'offline_cache'>('offline_cache');
  const [extraHazards, setExtraHazards] = useState<HazardReport[]>([]);

  const refreshData = useCallback(async () => {
    const { pack, source } = await fetchCityPackOfflineFirst(cityId);
    const liveEtas = await fetchLiveEtasOfflineFirst({ pack, profiles });
    setCityPack(pack);
    setEtas(liveEtas);
    setDataSource(source);
    setSelectedStopId((prev) =>
      prev && pack.stops.some((s) => s.id === prev)
        ? prev
        : (pack.stops[pack.stops.length - 1]?.id ?? null),
    );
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

  return (
    <AccessibilityContext.Provider
      value={{
        profiles,
        toggleProfile,
        language,
        setLanguage,
        t,
        cityId,
        setCityId,
        cityPack,
        etas,
        selectedStopId,
        setSelectedStopId,
        reportBusBeacon,
        refreshData,
        dataSource,
        localHazards,
        addHazard,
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
