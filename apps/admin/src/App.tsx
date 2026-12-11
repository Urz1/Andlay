import { VoiceProviderPanel } from './VoiceProviderPanel';
import { FleetMap } from './FleetMap';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Accessibility,
  ArrowDownUp,
  BadgeCheck,
  Building2,
  Bus,
  CheckCircle2,
  ExternalLink,
  Globe2,
  Inbox,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Monitor,
  RefreshCw,
  Route,
  Search,
  ShieldCheck,
  Ticket,
  Volume2,
  type LucideIcon,
} from 'lucide-react';
import { GroupedBars, RankBars, ScoreRing } from './charts';
import type {
  CityConfig,
  CityPack,
  CountryInclusivityOverview,
  DriverBoardingRequest,
  EligibilityTier,
  EtaEstimate,
  GovernanceRole,
  HazardReport,
  LiveBusMarker,
  RegionInclusivityOverview,
  RegisteredDriver,
  RegisteredVehicle,
  SdgImpactMetrics,
  SubdivisionInclusivityOverview,
  TransitStop,
  Voucher,
  VoucherLedgerEntry,
} from '@inclusive-mobility/shared';

const INITIAL_SDG_METRICS_FALLBACK: SdgImpactMetrics = {
  sdg11VerifiedAccessibleStopsPct: 0,
  sdg11AccessibleTripsCompleted: 0,
  sdg10ActiveUsersByProfile: {
    voice_first: 0,
    visual_haptic: 0,
    step_free: 0,
    cognitive: 0,
    simplified: 0,
  },
  sdg4StudentVoucherTrips: 0,
  sdg5SafetyRatedStopsPct: 0,
  sdg9HazardsReported: 0,
  sdg9HazardsResolved: 0,
};

function computeSseReconnectDelayMs(attempt: number): number {
  return Math.min(30_000, 1000 * Math.pow(2, Math.min(attempt, 5)));
}

import './admin.css';
import {
  applyOptimisticHazardUpdate,
  buildUssdSessionRequest,
  resolveHazardMutationFailure,
} from './commandCenterHelpers';

type AdminSection =
  | 'global'
  | 'regions'
  | 'overview'
  | 'fleet'
  | 'vehicles'
  | 'stops'
  | 'routes'
  | 'subsidies'
  | 'system';

interface AuthSessionUser {
  userId: string;
  name: string;
  organization: string;
  role: GovernanceRole;
  allowedCountryCodes: string[];
  allowedCityIds: string[];
  allowedSubdivisionIds?: string[];
}

type AdminVehicleRow = RegisteredVehicle & {
  accessibilitySource: 'verified' | 'operator_declared' | 'driver_declared' | 'unknown';
  assignedDriverIds?: string[];
};

const ACCESSIBILITY_SOURCE_LABEL: Record<string, { label: string; tone: string }> = {
  verified: { label: 'OPD verified', tone: 'green' },
  operator_declared: { label: 'Operator declared', tone: 'blue' },
  driver_declared: { label: 'Driver declared', tone: '' },
  unknown: { label: 'Unknown', tone: 'red' },
};

interface CountryPlaceCandidate {
  cityId: string;
  name: string;
  regionOrState: string;
  countryCode: string;
  lat: number;
  lon: number;
}

interface RegionalOperatorRow {
  userId: string;
  name: string;
  organization: string;
  role: GovernanceRole;
  allowedCityIds: string[];
  pin: string;
  active: boolean;
}

interface TenantTelemetrySummaryItem {
  cityId: string;
  spanCount: number;
  p95LatencyMs: number;
  offlineFallbackRatePct: number;
  activeProfiles: Record<string, number>;
  sseHealthy: boolean;
  piiIncluded: false;
}

interface VoucherDashboardState {
  vouchers: Voucher[];
  ledger: VoucherLedgerEntry[];
  metrics: {
    totalSubsidyEtb: number;
    totalRedeemedTrips: number;
    subsidyCostPerTripEtb: number;
    subsidyCostPerRiderPerMonthEtb: number;
  };
}

const shortCityName = (name: string) => name.replace(/\s*\(.*\)\s*$/, '');

function Logo({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" role="img" aria-label="Inclusive Mobility">
      <rect width="40" height="40" rx="9" fill="#FFC20E" />
      <circle cx="20" cy="9" r="3.5" fill="#0B1F3A" />
      <path d="M20 14v9m0 0l-5 9m5-9l6 9M12 18h16" stroke="#0B1F3A" strokeWidth="3" strokeLinecap="round" fill="none" />
    </svg>
  );
}

const API_BASE =
  (import.meta as unknown as { env?: { VITE_API_URL?: string } }).env
    ?.VITE_API_URL ?? ''; // same origin: the dev server and the proxy forward /v1 to the API

const SESSION_STORAGE_KEY = 'im_admin_session_v1';

const SECTION_META: Record<
  AdminSection,
  { title: string; subtitle: string; Icon: LucideIcon; roles: GovernanceRole[] }
> = {
  global: {
    title: 'Global Country Oversight',
    subtitle: 'UN / Global accessibility benchmarking & country registration',
    Icon: Globe2,
    roles: ['super_admin'],
  },
  regions: {
    title: 'Regions & Cities',
    subtitle: 'States / regions / counties, their cities and operators; compare inclusivity',
    Icon: Building2,
    roles: ['super_admin', 'country_admin', 'region_admin'],
  },
  overview: {
    title: 'City Overview & SDG',
    subtitle: 'Citywide accessibility readiness, network coverage & UN SDG metrics',
    Icon: LayoutDashboard,
    roles: ['super_admin', 'country_admin', 'region_admin', 'city_operator', 'opd_auditor'],
  },
  fleet: {
    title: 'Live Fleet & Dispatch',
    subtitle: 'Real-time bus telemetry, rider ramp requests & driver provisioning',
    Icon: Bus,
    roles: ['super_admin', 'country_admin', 'region_admin', 'city_operator'],
  },
  vehicles: {
    title: 'Vehicle Registry',
    subtitle: 'Registered buses, declared accessibility features & OPD verification',
    Icon: Accessibility,
    roles: ['super_admin', 'country_admin', 'region_admin', 'city_operator', 'opd_auditor'],
  },
  stops: {
    title: 'Stops & OPD Audits',
    subtitle: 'Verify curb ramps, tactile paving, and wheelchair boarding per stop',
    Icon: MapPin,
    roles: ['super_admin', 'country_admin', 'region_admin', 'city_operator', 'opd_auditor'],
  },
  routes: {
    title: 'Routes & Hazards',
    subtitle: 'Corridor schedules, vehicle accessibility & rider-reported barriers',
    Icon: Route,
    roles: ['super_admin', 'country_admin', 'region_admin', 'city_operator', 'opd_auditor'],
  },
  subsidies: {
    title: 'Subsidies & *889# USSD',
    subtitle: 'Simulated concession voucher ledger & feature-phone USSD tester',
    Icon: Ticket,
    roles: ['super_admin', 'country_admin', 'region_admin', 'city_operator'],
  },
  system: {
    title: 'System SLA & Security',
    subtitle: 'Service health and access',
    Icon: ShieldCheck,
    roles: ['super_admin', 'country_admin'],
  },
};

function defaultSectionForRole(role: GovernanceRole): AdminSection {
  if (role === 'super_admin') return 'global';
  if (role === 'country_admin' || role === 'region_admin') return 'regions';
  if (role === 'opd_auditor') return 'vehicles';
  return 'overview';
}

export function App() {
  const [sessionToken, setSessionToken] = useState<string | null>(() => {
    try {
      const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      return (JSON.parse(raw) as { token?: string }).token ?? null;
    } catch {
      return null;
    }
  });
  const [sessionUser, setSessionUser] = useState<AuthSessionUser | null>(() => {
    try {
      const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      return (JSON.parse(raw) as { user?: AuthSessionUser }).user ?? null;
    } catch {
      return null;
    }
  });

  const [loginUserId, setLoginUserId] = useState('UN-SUPER-01');
  const [loginPin, setLoginPin] = useState('9999');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [showAllRoutes, setShowAllRoutes] = useState(false);
  const [showAllStops, setShowAllStops] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);

  const defaultCityId = 'addis-central-spine';
  const initialCityConfig: CityConfig = {
    id: defaultCityId,
    name: 'Addis Ababa (Central Spine)',
    country: 'Ethiopia',
    countryCode: 'ET',
    languages: ['en', 'am'],
    enabledModes: ['bus', 'brt_lrt'],
    currency: 'ETB',
    distanceUnit: 'km',
    supportsLiveGtfsRt: true,
  };
  const [availableCities, setAvailableCities] = useState<CityConfig[]>([initialCityConfig]);
  const [cityId, setCityId] = useState<string>(defaultCityId);
  const [pack, setPack] = useState<CityPack>({
    city: initialCityConfig,
    stops: [],
    routes: [],
    hazards: [],
    generatedAtIso: new Date().toISOString(),
  });
  const [activeSection, setActiveSection] = useState<AdminSection>(() =>
    sessionUser ? defaultSectionForRole(sessionUser.role) : 'overview',
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [navOpen, setNavOpen] = useState<boolean>(false);

  // Governance data states
  const [countriesOverview, setCountriesOverview] = useState<CountryInclusivityOverview[]>([]);
  const [selectedCountryCode, setSelectedCountryCode] = useState<string>('ET');
  const [regionsOverview, setRegionsOverview] = useState<RegionInclusivityOverview[]>([]);
  const [regionalOperators, setRegionalOperators] = useState<RegionalOperatorRow[]>([]);
  const [placeSearchQuery, setPlaceSearchQuery] = useState<string>('');
  const [placeCandidates, setPlaceCandidates] = useState<CountryPlaceCandidate[]>([]);

  // Country registration form (Super Admin)
  const [newCountryCode, setNewCountryCode] = useState('');
  const [newCountryName, setNewCountryName] = useState('');
  const [newCountryAuthority, setNewCountryAuthority] = useState('');
  const [newCountryCurrency, setNewCountryCurrency] = useState('USD');
  const [newCountryUnit, setNewCountryUnit] = useState<'km' | 'miles'>('km');
  const [newCountryAdminId, setNewCountryAdminId] = useState('');
  const [newCountryAdminPin, setNewCountryAdminPin] = useState('4321');
  const [countryFormFeedback, setCountryFormFeedback] = useState<string | null>(null);

  // Region / City registration form (Country Admin)
  const [newRegionCityId, setNewRegionCityId] = useState('');
  const [newRegionCityName, setNewRegionCityName] = useState('');
  const [newRegionLat, setNewRegionLat] = useState('');
  const [newRegionLon, setNewRegionLon] = useState('');
  const [newRegionSubdivisionId, setNewRegionSubdivisionId] = useState('');
  const [subdivisionsOverview, setSubdivisionsOverview] = useState<SubdivisionInclusivityOverview[]>([]);
  const [subdivisionLabel, setSubdivisionLabel] = useState('Region');
  const [newSubdivisionName, setNewSubdivisionName] = useState('');
  const [newSubdivisionCode, setNewSubdivisionCode] = useState('');
  const [newSubdivisionAdminPin, setNewSubdivisionAdminPin] = useState('4321');
  const [subdivisionFeedback, setSubdivisionFeedback] = useState<string | null>(null);
  const [newCountrySubdivisionLabel, setNewCountrySubdivisionLabel] = useState('Region');
  const [vehicles, setVehicles] = useState<AdminVehicleRow[]>([]);
  const [vehiclePlateInput, setVehiclePlateInput] = useState('');
  const [vehicleOperatorInput, setVehicleOperatorInput] = useState('');
  const [vehicleCapacityInput, setVehicleCapacityInput] = useState('');
  const [vehicleFeatures, setVehicleFeatures] = useState({
    wheelchairRamp: false,
    lowFloor: false,
    audioAnnouncements: false,
    visualDisplay: false,
  });
  const [vehicleFeedback, setVehicleFeedback] = useState<string | null>(null);
  const [driverVehicleInput, setDriverVehicleInput] = useState('');
  const [newRegionOpName, setNewRegionOpName] = useState('');
  const [newRegionOpRole, setNewRegionOpRole] = useState<'city_operator' | 'opd_auditor'>('city_operator');
  const [newRegionOpPin, setNewRegionOpPin] = useState('4321');
  const [regionFormFeedback, setRegionFormFeedback] = useState<string | null>(null);

  const [stopSearch, setStopSearch] = useState<string>('');
  const [etas, setEtas] = useState<EtaEstimate[]>([]);
  const [metrics, setMetrics] = useState<SdgImpactMetrics>(INITIAL_SDG_METRICS_FALLBACK);
  const [apiConnected, setApiConnected] = useState<boolean>(false);
  const [sseStatus, setSseStatus] = useState<'connected' | 'reconnecting' | 'offline'>('offline');
  const [liveDrivers, setLiveDrivers] = useState<LiveBusMarker[]>([]);
  const [boardingRequests, setBoardingRequests] = useState<DriverBoardingRequest[]>([]);

  const [ussdOutput, setUssdOutput] = useState<string | null>(null);
  const [ussdSessionId, setUssdSessionId] = useState<string>(() => `sim-${Date.now()}`);
  const [ussdInput, setUssdInput] = useState<string>('');
  const [ussdMeta, setUssdMeta] = useState<{
    encoding?: string;
    pageIndex?: number;
    totalPages?: number;
    step?: string;
  } | null>(null);
  const [telemetrySummary, setTelemetrySummary] = useState<TenantTelemetrySummaryItem[]>([]);
  const [hazardConflictNotice, setHazardConflictNotice] = useState<string | null>(null);
  const [voucherState, setVoucherState] = useState<VoucherDashboardState>({
    vouchers: [],
    ledger: [],
    metrics: {
      totalSubsidyEtb: 0,
      totalRedeemedTrips: 0,
      subsidyCostPerTripEtb: 0,
      subsidyCostPerRiderPerMonthEtb: 0,
    },
  });
  const [riderIdInput, setRiderIdInput] = useState('rider-001');
  const [tierInput, setTierInput] = useState<EligibilityTier>('person_with_disability');
  const [amountInput, setAmountInput] = useState('200');
  const [adminToken, setAdminToken] = useState('');
  const [registeredDrivers, setRegisteredDrivers] = useState<RegisteredDriver[]>([]);
  const [driverNameInput, setDriverNameInput] = useState('');
  const [driverPhoneInput, setDriverPhoneInput] = useState('');
  const [driverPlateInput, setDriverPlateInput] = useState('');
  const [driverRouteInput, setDriverRouteInput] = useState('');
  const [driverPinInput, setDriverPinInput] = useState('1234');
  const [driverFeedback, setDriverFeedback] = useState<string | null>(null);

  const authHeaders = useCallback(
    (includeJson = true): Record<string, string> => {
      const headers: Record<string, string> = {};
      if (includeJson) headers['Content-Type'] = 'application/json';
      if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
      else if (adminToken.trim()) headers['x-admin-token'] = adminToken.trim();
      return headers;
    },
    [sessionToken, adminToken],
  );

  const handleLoginSubmit = async (overrideId?: string, overridePin?: string) => {
    const uid = (overrideId ?? loginUserId).trim();
    const pin = (overridePin ?? loginPin).trim();
    if (!uid || !pin) {
      setLoginError('Enter both User ID and PIN.');
      return;
    }
    setLoggingIn(true);
    setLoginError(null);
    try {
      const res = await fetch(`${API_BASE}/v1/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: uid, pin }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setLoginError(err.error ?? 'Authentication failed.');
        setLoggingIn(false);
        return;
      }
      const body = (await res.json()) as { token: string; user: AuthSessionUser };
      sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(body));
      setSessionToken(body.token);
      setSessionUser(body.user);
      setActiveSection(defaultSectionForRole(body.user.role));
      if (body.user.allowedCountryCodes[0]) {
        setSelectedCountryCode(body.user.allowedCountryCodes[0]);
      }
      if (body.user.allowedCityIds[0]) {
        setCityId(body.user.allowedCityIds[0]);
      } else {
        setCityId(body.user.role === 'super_admin' ? defaultCityId : '');
      }
    } catch {
      setLoginError('Cannot reach Inclusive Mobility API.');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleSignOut = () => {
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
    setSessionToken(null);
    setSessionUser(null);
    setCityId('');
    setAvailableCities([]);
    setLiveDrivers([]);
    setBoardingRequests([]);
    setCountriesOverview([]);
    setRegionsOverview([]);
    setRegionalOperators([]);
  };

  const effectiveCountryCode =
    sessionUser && sessionUser.role !== 'super_admin'
      ? (sessionUser.allowedCountryCodes[0] ?? '')
      : selectedCountryCode;
  const isGovernmentRole =
    sessionUser?.role === 'super_admin' ||
    sessionUser?.role === 'country_admin' ||
    sessionUser?.role === 'region_admin';

  const loadGovernanceData = useCallback(async () => {
    if (!sessionUser || !sessionToken || !effectiveCountryCode) return;
    const hdrs = authHeaders(false);
    const role = sessionUser.role;
    if (role !== 'super_admin' && role !== 'country_admin' && role !== 'region_admin') return;
    try {
      const national = role === 'super_admin' || role === 'country_admin';
      const [countriesRes, regionsRes, placesRes] = await Promise.all([
        national
          ? fetch(`${API_BASE}/v1/admin/governance/countries`, { headers: hdrs })
          : Promise.resolve(null),
        fetch(
          `${API_BASE}/v1/admin/governance/regions?countryCode=${encodeURIComponent(effectiveCountryCode)}`,
          { headers: hdrs },
        ),
        national
          ? fetch(
              `${API_BASE}/v1/admin/governance/country-places?countryCode=${encodeURIComponent(effectiveCountryCode)}&q=${encodeURIComponent(placeSearchQuery)}`,
              { headers: hdrs },
            )
          : Promise.resolve(null),
      ]);
      if (countriesRes?.ok) {
        const body = (await countriesRes.json()) as { countries: CountryInclusivityOverview[] };
        setCountriesOverview(body.countries);
      }
      if (regionsRes.ok) {
        const body = (await regionsRes.json()) as {
          regions: RegionInclusivityOverview[];
          operators: RegionalOperatorRow[];
          subdivisions?: SubdivisionInclusivityOverview[];
          subdivisionLabel?: string;
        };
        setRegionsOverview(body.regions);
        setRegionalOperators(body.operators);
        setSubdivisionsOverview(body.subdivisions ?? []);
        setSubdivisionLabel(body.subdivisionLabel ?? 'Region');
        setNewRegionSubdivisionId((prev) =>
          prev && (body.subdivisions ?? []).some((d) => d.subdivisionId === prev)
            ? prev
            : (body.subdivisions?.[0]?.subdivisionId ?? ''),
        );
      }
      if (placesRes?.ok) {
        const body = (await placesRes.json()) as { places: CountryPlaceCandidate[] };
        setPlaceCandidates(body.places);
      }
    } catch {
      // ignore governance fetch error when offline
    }
  }, [sessionUser, sessionToken, effectiveCountryCode, placeSearchQuery, authHeaders]);

  const loadData = useCallback(
    async (selectedCityId: string) => {
      if (!sessionUser || !sessionToken) return;
      const hdrs = authHeaders(false);
      try {
        const [citiesRes, sdgRes, voucherRes, telemetryRes] = await Promise.all([
          fetch(`${API_BASE}/v1/cities`, { headers: hdrs }),
          fetch(`${API_BASE}/v1/sdg/metrics`),
          fetch(`${API_BASE}/v1/vouchers`),
          fetch(`${API_BASE}/v1/admin/telemetry/summary`, { headers: hdrs }),
        ]);

        let activeCid = selectedCityId;
        if (citiesRes.ok) {
          const scopedCities = (await citiesRes.json()) as CityConfig[];
          setAvailableCities(scopedCities);
          if (scopedCities.length === 0) {
            activeCid = '';
            setCityId('');
          } else if (!scopedCities.some((c) => c.id === activeCid)) {
            activeCid = scopedCities[0].id;
            setCityId(activeCid);
          }
        }

        if (!activeCid) {
          if (sdgRes.ok) {
            setMetrics((await sdgRes.json()) as SdgImpactMetrics);
          }
          if (voucherRes.ok) {
            setVoucherState((await voucherRes.json()) as VoucherDashboardState);
          }
          if (telemetryRes.ok) {
            const summaryBody = (await telemetryRes.json()) as {
              tenants: TenantTelemetrySummaryItem[];
            };
            setTelemetrySummary(summaryBody.tenants);
          }
          setApiConnected(true);
          return;
        }

        const [packRes, etaRes, driversRes, liveDrvRes, reqRes, vehiclesRes] = await Promise.all([
          fetch(`${API_BASE}/v1/cities/${activeCid}/pack`),
          fetch(`${API_BASE}/v1/cities/${activeCid}/eta`),
          fetch(`${API_BASE}/v1/admin/drivers?cityId=${encodeURIComponent(activeCid)}`, {
            headers: hdrs,
          }),
          fetch(`${API_BASE}/v1/cities/${encodeURIComponent(activeCid)}/drivers`),
          fetch(`${API_BASE}/v1/drivers/boarding-requests?cityId=${encodeURIComponent(activeCid)}`),
          // Optional panel: a failure here must not take the whole dashboard offline.
          fetch(`${API_BASE}/v1/admin/vehicles?cityId=${encodeURIComponent(activeCid)}`, {
            headers: hdrs,
          }).catch(() => null),
        ]);

        if (packRes.ok && sdgRes.ok) {
          const loadedPack = (await packRes.json()) as CityPack;
          setPack(loadedPack);
          setDriverRouteInput((prev) =>
            prev && loadedPack.routes.some((r) => r.id === prev)
              ? prev
              : (loadedPack.routes[0]?.id ?? ''),
          );
          setMetrics((await sdgRes.json()) as SdgImpactMetrics);
          if (etaRes.ok) {
            const etaBody = (await etaRes.json()) as { etas: EtaEstimate[] };
            setEtas(etaBody.etas);
          }
          if (voucherRes.ok) {
            setVoucherState((await voucherRes.json()) as VoucherDashboardState);
          }
          if (driversRes.ok) {
            const drvBody = (await driversRes.json()) as { drivers?: RegisteredDriver[] };
            setRegisteredDrivers(drvBody.drivers ?? []);
          }
          if (vehiclesRes?.ok) {
            const vehBody = (await vehiclesRes.json()) as { vehicles?: AdminVehicleRow[] };
            const list = vehBody.vehicles ?? [];
            setVehicles(list);
            setDriverVehicleInput((prev) =>
              prev && list.some((v) => v.vehicleId === prev && v.active) ? prev : '',
            );
          } else {
            setVehicles([]);
          }
          if (liveDrvRes.ok) {
            const liveBody = (await liveDrvRes.json()) as { drivers?: LiveBusMarker[] };
            setLiveDrivers(liveBody.drivers ?? []);
          }
          if (reqRes.ok) {
            const reqBody = (await reqRes.json()) as { requests?: DriverBoardingRequest[] };
            setBoardingRequests(reqBody.requests ?? []);
          }
          if (telemetryRes.ok) {
            const telBody = (await telemetryRes.json()) as {
              tenants?: TenantTelemetrySummaryItem[];
            };
            setTelemetrySummary(telBody.tenants ?? []);
          }
          setApiConnected(true);
          return;
        }
      } catch {
        // Fallback when offline
      }
      try {
        const { SAMPLE_CITY_PACKS } = await import('@inclusive-mobility/shared');
        const fallback = SAMPLE_CITY_PACKS[selectedCityId] ?? SAMPLE_CITY_PACKS['addis-piassa-corridor'];
        if (fallback) setPack(fallback);
      } catch {
        // ignore offline fallback load error
      }
      setApiConnected(false);
    },
    [sessionUser, sessionToken, authHeaders],
  );

  useEffect(() => {
    if (!sessionUser || !sessionToken) return;
    void loadData(cityId);
    void loadGovernanceData();
  }, [sessionUser, sessionToken, cityId, loadData, loadGovernanceData]);

  // Live SSE feed scoped to caller's JWT
  useEffect(() => {
    if (!sessionUser || !sessionToken) return;
    let active = true;
    let attempt = 0;
    let lastEventId = '';
    let controller: AbortController | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const connectSse = async () => {
      if (!active) return;
      controller = new AbortController();
      try {
        const res = await fetch(`${API_BASE}/v1/admin/events`, {
          headers: {
            ...authHeaders(false),
            ...(lastEventId ? { 'Last-Event-ID': lastEventId } : {}),
          },
          signal: controller.signal,
        });
        if (!res.ok || !res.body) throw new Error(`SSE HTTP ${res.status}`);
        attempt = 0;
        if (active) setSseStatus('connected');

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (active) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';

          for (const frame of frames) {
            let evtId = '';
            let evtName = 'message';
            let evtData = '';
            for (const line of frame.split('\n')) {
              if (line.startsWith('id:')) evtId = line.slice(3).trim();
              else if (line.startsWith('event:')) evtName = line.slice(6).trim();
              else if (line.startsWith('data:')) evtData = line.slice(5).trim();
            }
            if (evtId) lastEventId = evtId;
            if (!evtData) continue;
            try {
              if (evtName === 'hazard_created' || evtName === 'hazard_updated') {
                const parsed = JSON.parse(evtData) as HazardReport;
                setPack((prev) => {
                  if (parsed.cityId !== prev.city.id) return prev;
                  const exists = prev.hazards.some((h) => h.id === parsed.id);
                  const nextHazards = exists
                    ? prev.hazards.map((h) => (h.id === parsed.id ? parsed : h))
                    : [parsed, ...prev.hazards];
                  return { ...prev, hazards: nextHazards };
                });
              } else if (evtName === 'driver_position') {
                const marker = JSON.parse(evtData) as LiveBusMarker;
                setLiveDrivers((prev) => [
                  marker,
                  ...prev.filter((d) => d.driverId !== marker.driverId),
                ]);
              } else if (evtName === 'driver_offline') {
                const off = JSON.parse(evtData) as { driverId: string };
                setLiveDrivers((prev) => prev.filter((d) => d.driverId !== off.driverId));
              } else if (evtName === 'boarding_request') {
                const reqItem = JSON.parse(evtData) as DriverBoardingRequest;
                setBoardingRequests((prev) =>
                  [reqItem, ...prev.filter((r) => r.id !== reqItem.id)].slice(0, 25),
                );
              }
            } catch {
              // ignore malformed SSE frame
            }
          }
        }
      } catch {
        // retry
      }
      if (!active) return;
      setSseStatus('reconnecting');
      const delayMs = computeSseReconnectDelayMs(attempt++);
      retryTimer = setTimeout(() => void connectSse(), delayMs);
    };

    void connectSse();
    return () => {
      active = false;
      controller?.abort();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [sessionUser, sessionToken, authHeaders]);

  const registerCountry = async () => {
    if (!newCountryCode.trim() || !newCountryName.trim() || !newCountryAuthority.trim()) {
      setCountryFormFeedback('Country code, name, and authority are required.');
      return;
    }
    const res = await fetch(`${API_BASE}/v1/admin/governance/countries`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        countryCode: newCountryCode.trim().toUpperCase(),
        countryName: newCountryName.trim(),
        authorityName: newCountryAuthority.trim(),
        currency: newCountryCurrency.trim().toUpperCase() || 'USD',
        distanceUnit: newCountryUnit,
        subdivisionLabel: newCountrySubdivisionLabel.trim() || 'Region',
        adminUserId: newCountryAdminId.trim() || undefined,
        adminPin: newCountryAdminPin.trim() || '4321',
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      error?: string;
      adminUser?: { userId: string; pin: string };
    };
    if (!res.ok) {
      setCountryFormFeedback(body.error ?? 'Failed to register country.');
      return;
    }
    setCountryFormFeedback(
      `Registered ${newCountryName.trim()} (${newCountryCode.trim().toUpperCase()}) · Country Admin: ${body.adminUser?.userId} (PIN ${body.adminUser?.pin})`,
    );
    setNewCountryCode('');
    setNewCountryName('');
    setNewCountryAuthority('');
    setNewCountryAdminId('');
    await loadGovernanceData();
  };

  const toggleCountryStatus = async (code: string, nextStatus: 'active' | 'suspended') => {
    await fetch(`${API_BASE}/v1/admin/governance/countries/${encodeURIComponent(code)}`, {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify({ status: nextStatus }),
    });
    await loadGovernanceData();
  };

  const registerRegionAndOperator = async () => {
    if (!newRegionCityName.trim()) {
      setRegionFormFeedback('Select or enter a city name.');
      return;
    }
    const latNum = Number.parseFloat(newRegionLat);
    const lonNum = Number.parseFloat(newRegionLon);
    const hasCoords = Number.isFinite(latNum) && Number.isFinite(lonNum);
    const res = await fetch(`${API_BASE}/v1/admin/governance/regions`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        countryCode: effectiveCountryCode,
        cityId: newRegionCityId.trim() || undefined,
        cityName: newRegionCityName.trim(),
        subdivisionId: newRegionSubdivisionId || undefined,
        ...(hasCoords ? { lat: latNum, lon: lonNum } : {}),
        operatorName: newRegionOpName.trim() || undefined,
        operatorRole: newRegionOpRole,
        operatorPin: newRegionOpPin.trim() || '4321',
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      error?: string;
      city?: CityConfig;
      operator?: { userId: string; pin: string; role: string };
    };
    if (!res.ok) {
      setRegionFormFeedback(body.error ?? 'Failed to register region.');
      return;
    }
    setRegionFormFeedback(
      `Provisioned ${body.city?.name} (${body.city?.id}) · Operator: ${body.operator?.userId} (${body.operator?.role}, PIN ${body.operator?.pin})`,
    );
    setNewRegionCityId('');
    setNewRegionCityName('');
    setNewRegionLat('');
    setNewRegionLon('');
    setNewRegionOpName('');
    await loadGovernanceData();
    await loadData(body.city?.id ?? cityId);
  };

  const toggleRegionOperator = async (userId: string, active: boolean) => {
    await fetch(`${API_BASE}/v1/admin/governance/operators/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify({ active }),
    });
    await loadGovernanceData();
  };

  const registerSubdivision = async () => {
    if (newSubdivisionName.trim().length < 2) {
      setSubdivisionFeedback(`Enter the ${subdivisionLabel.toLowerCase()} name.`);
      return;
    }
    const res = await fetch(`${API_BASE}/v1/admin/governance/subdivisions`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        countryCode: effectiveCountryCode,
        name: newSubdivisionName.trim(),
        subdivisionId: newSubdivisionCode.trim() || undefined,
        adminPin: newSubdivisionAdminPin.trim() || undefined,
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      error?: string;
      subdivision?: { subdivisionId: string; name: string };
      adminUser?: { userId: string; pin: string };
    };
    if (!res.ok) {
      setSubdivisionFeedback(body.error ?? `Failed to create ${subdivisionLabel.toLowerCase()}.`);
      return;
    }
    setSubdivisionFeedback(
      `Created ${body.subdivision?.name} (${body.subdivision?.subdivisionId}) · ${subdivisionLabel} Admin: ${body.adminUser?.userId} (PIN ${body.adminUser?.pin})`,
    );
    setNewSubdivisionName('');
    setNewSubdivisionCode('');
    await loadGovernanceData();
  };

  const toggleSubdivisionStatus = async (subdivisionId: string, nextStatus: 'active' | 'suspended') => {
    await fetch(`${API_BASE}/v1/admin/governance/subdivisions/${encodeURIComponent(subdivisionId)}`, {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify({ status: nextStatus }),
    });
    await loadGovernanceData();
  };

  const registerVehicle = async () => {
    if (!vehiclePlateInput.trim()) {
      setVehicleFeedback('Enter the vehicle plate number.');
      return;
    }
    const capacity = Number.parseInt(vehicleCapacityInput, 10);
    const res = await fetch(`${API_BASE}/v1/admin/vehicles`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        cityId,
        plate: vehiclePlateInput.trim(),
        operatorName: vehicleOperatorInput.trim() || undefined,
        ...(Number.isFinite(capacity) && capacity > 0 ? { capacity } : {}),
        accessibility: { ...vehicleFeatures, prioritySeatingAvailable: true },
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      error?: string;
      vehicle?: AdminVehicleRow;
    };
    if (!res.ok) {
      setVehicleFeedback(body.error ?? 'Failed to register vehicle.');
      return;
    }
    setVehicleFeedback(
      `Registered ${body.vehicle?.plate} as ${body.vehicle?.vehicleId}. Features are "operator declared" until an OPD auditor verifies them.`,
    );
    setVehiclePlateInput('');
    setVehicleOperatorInput('');
    setVehicleCapacityInput('');
    setVehicleFeatures({ wheelchairRamp: false, lowFloor: false, audioAnnouncements: false, visualDisplay: false });
    await loadData(cityId);
  };

  const verifyVehicle = async (vehicleId: string, verified: boolean) => {
    const res = await fetch(`${API_BASE}/v1/admin/vehicles/${encodeURIComponent(vehicleId)}/verify`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ verified }),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setVehicleFeedback(err.error ?? 'Verification failed.');
      return;
    }
    setVehicleFeedback(null);
    await loadData(cityId);
  };

  const toggleVehicleActive = async (vehicleId: string, active: boolean) => {
    await fetch(`${API_BASE}/v1/admin/vehicles/${encodeURIComponent(vehicleId)}`, {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify({ active }),
    });
    await loadData(cityId);
  };

  const registerDriver = async () => {
    if (!driverNameInput.trim()) {
      setDriverFeedback('Please enter the bus driver full name.');
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/v1/admin/drivers`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          name: driverNameInput.trim(),
          phone: driverPhoneInput.trim() || undefined,
          vehiclePlate: driverVehicleInput ? undefined : driverPlateInput.trim() || undefined,
          assignedVehicleId: driverVehicleInput || undefined,
          cityId,
          assignedRouteId: driverRouteInput || pack.routes[0]?.id,
          pin: driverPinInput.trim() || '1234',
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setDriverFeedback(err.error ?? 'Failed to register driver');
        return;
      }
      const created = (await res.json()) as { driver: RegisteredDriver };
      setDriverFeedback(
        `Registered ${created.driver.name} (${created.driver.driverId}) · PIN: ${created.driver.pin}`,
      );
      setDriverNameInput('');
      setDriverPhoneInput('');
      setDriverPlateInput('');
      await loadData(cityId);
    } catch {
      setDriverFeedback('Offline: could not register driver');
    }
  };

  const toggleDriverActive = async (driverId: string, active: boolean) => {
    await fetch(`${API_BASE}/v1/admin/drivers/${encodeURIComponent(driverId)}`, {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify({ active }),
    });
    await loadData(cityId);
  };

  const sendUssdCommand = async (overrideInput?: string, resetSession = false) => {
    const activeSid = resetSession ? `sim-${Date.now()}` : ussdSessionId;
    if (resetSession) setUssdSessionId(activeSid);
    const inputToSend = overrideInput !== undefined ? overrideInput : ussdInput;
    try {
      const res = await fetch(`${API_BASE}/v1/ussd`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(
          buildUssdSessionRequest({
            cityId,
            sessionId: activeSid,
            input: inputToSend,
          }),
        ),
      });
      if (res.ok) {
        const body = (await res.json()) as {
          ussdResponse: string;
          encoding?: string;
          pageIndex?: number;
          totalPages?: number;
          step?: string;
        };
        setUssdOutput(body.ussdResponse);
        setUssdMeta({
          encoding: body.encoding,
          pageIndex: body.pageIndex,
          totalPages: body.totalPages,
          step: body.step,
        });
        if (overrideInput === undefined) setUssdInput('');
      }
    } catch {
      setUssdOutput('Offline: USSD service unavailable');
    }
  };

  const cycleWheelchairBoarding = async (
    stopId: string,
    current: TransitStop['accessibility']['wheelchairBoarding'],
  ) => {
    const next =
      current === 'unaudited'
        ? 'full'
        : current === 'full'
          ? 'partial'
          : current === 'partial'
            ? 'none'
            : 'full';
    const res = await fetch(`${API_BASE}/v1/cities/${cityId}/stops/${stopId}`, {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify({ wheelchairBoarding: next, opdVerified: true }),
    });
    if (res.ok) await loadData(cityId);
  };

  const toggleCurbRamp = async (stopId: string, current: boolean) => {
    const res = await fetch(`${API_BASE}/v1/cities/${cityId}/stops/${stopId}`, {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify({ curbRampSlopeOk: !current, opdVerified: true }),
    });
    if (res.ok) await loadData(cityId);
  };

  const cycleTactilePaving = async (
    stopId: string,
    current: TransitStop['accessibility']['tactilePavingStatus'],
  ) => {
    const next =
      current === 'intact'
        ? 'degraded'
        : current === 'degraded'
          ? 'absent'
          : 'intact';
    const res = await fetch(`${API_BASE}/v1/cities/${cityId}/stops/${stopId}`, {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify({ tactilePavingStatus: next, opdVerified: true }),
    });
    if (res.ok) await loadData(cityId);
  };

  const updateHazardStatus = async (
    hazardId: string,
    status: HazardReport['status'],
  ) => {
    const previousPack = pack;
    if (previousPack) {
      setPack(applyOptimisticHazardUpdate(previousPack, hazardId, status));
    }
    try {
      const res = await fetch(`${API_BASE}/v1/hazards/${hazardId}`, {
        method: 'PATCH',
        headers: authHeaders(),
        body: JSON.stringify({ status }),
      });
      if (res.ok) {
        setHazardConflictNotice(null);
        await loadData(cityId);
      } else if (previousPack) {
        const rolledBack = resolveHazardMutationFailure({
          previousPack,
          hazardId,
          httpStatus: res.status,
        });
        setPack(rolledBack.pack);
        setHazardConflictNotice(rolledBack.conflictNotice);
      }
    } catch {
      if (previousPack) {
        const rolledBack = resolveHazardMutationFailure({ previousPack, hazardId });
        setPack(rolledBack.pack);
        setHazardConflictNotice(rolledBack.conflictNotice);
      }
    }
  };

  const issueVoucher = async () => {
    const amountEtb = Number(amountInput);
    if (!riderIdInput.trim() || !Number.isFinite(amountEtb) || amountEtb <= 0) return;
    const res = await fetch(`${API_BASE}/v1/vouchers/issue`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        cityId,
        riderId: riderIdInput.trim(),
        tier: tierInput,
        currency: pack.city.currency,
        amount: amountEtb,
        amountEtb,
      }),
    });
    if (res.ok) await loadData(cityId);
  };

  const redeemSampleTrip = async (riderId: string) => {
    const sampleFare = pack.routes[0]?.fareEstimateLocal ?? 0;
    const res = await fetch(`${API_BASE}/v1/vouchers/redeem`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ riderId, baseFare: sampleFare, baseFareEtb: sampleFare }),
    });
    if (res.ok) await loadData(cityId);
  };

  const cityLiveDrivers = useMemo(
    () => liveDrivers.filter((d) => d.cityId === cityId),
    [liveDrivers, cityId],
  );
  const cityBoardingRequests = useMemo(
    () => boardingRequests.filter((r) => r.cityId === cityId),
    [boardingRequests, cityId],
  );

  // Login Gate when unauthenticated. One sign-in lives at /admin/login (landing app);
  // the built-in form below is only used when the admin app runs alone on its dev port.
  if (!sessionUser || !sessionToken) {
    if (window.location.port !== '5173') {
      window.location.replace('/admin/login');
      return null;
    }
    return (
      <div className="login-shell">
        <div className="login-card">
          <div className="login-header">
            <Logo size={40} />
            <div>
              <h1 className="login-title">Inclusive Mobility Governance</h1>
              <div className="login-sub">
                UN → Country → Region → City Role-Based Access
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <label htmlFor="gov-uid" style={{ fontSize: 16, fontWeight: 700 }}>
              Governance User ID
            </label>
            <input autoComplete="off"
              id="gov-uid"
              className="input-field"
              value={loginUserId}
              onChange={(e) => setLoginUserId(e.target.value)}
              placeholder="e.g. UN-SUPER-01, ET-ADMIN-01, ET-AA-ADMIN-01"
            />
            <label htmlFor="gov-pin" style={{ fontSize: 16, fontWeight: 700 }}>
              PIN
            </label>
            <input autoComplete="off"
              id="gov-pin"
              type="password"
              className="input-field"
              value={loginPin}
              onChange={(e) => setLoginPin(e.target.value)}
              placeholder="Enter PIN"
            />
            {loginError && (
              <div className="badge red" style={{ padding: '8px 10px', borderRadius: 6 }}>
                {loginError}
              </div>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={loggingIn}
              onClick={() => void handleLoginSubmit()}
            >
              {loggingIn ? 'Signing in...' : 'Sign In to Governance Portal'}
            </button>
          </div>

          {import.meta.env.DEV && (
          <div className="demo-roles-box">
            <div className="kpi-label">Demo Governance Accounts (Click to Sign In)</div>
            <div className="demo-role-grid">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setLoginUserId('UN-SUPER-01');
                  setLoginPin('9999');
                  void handleLoginSubmit('UN-SUPER-01', '9999');
                }}
              >
                Global Super Admin (UN)
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setLoginUserId('ET-ADMIN-01');
                  setLoginPin('4321');
                  void handleLoginSubmit('ET-ADMIN-01', '4321');
                }}
              >
                Ethiopia Country Admin
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setLoginUserId('US-ADMIN-01');
                  setLoginPin('4321');
                  void handleLoginSubmit('US-ADMIN-01', '4321');
                }}
              >
                USA Country Admin
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setLoginUserId('ADDIS-OP-01');
                  setLoginPin('4321');
                  void handleLoginSubmit('ADDIS-OP-01', '4321');
                }}
              >
                Addis City Operator
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setLoginUserId('ET-AA-ADMIN-01');
                  setLoginPin('4321');
                  void handleLoginSubmit('ET-AA-ADMIN-01', '4321');
                }}
              >
                Addis Ababa Region Admin
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setLoginUserId('ET-OPD-01');
                  setLoginPin('4321');
                  void handleLoginSubmit('ET-OPD-01', '4321');
                }}
              >
                OPD Accessibility Auditor
              </button>
            </div>
          </div>
          )}
        </div>
      </div>
    );
  }

  const visibleSections = (Object.keys(SECTION_META) as AdminSection[]).filter((key) =>
    SECTION_META[key].roles.includes(sessionUser.role),
  );
  const etaByRoute = new Map(etas.map((e) => [e.routeId, e]));
  const totalStops = pack.stops.length || 1;
  const verifiedStopsCount = pack.stops.filter((s) => s.accessibility.opdVerified).length;
  const auditedStopPct = Math.round((verifiedStopsCount / totalStops) * 100);
  const geoLocatedStopsCount = pack.stops.filter(
    (s) => s.lat !== null && s.lon !== null,
  ).length;
  const patternCount = pack.routes.reduce(
    (sum, r) => sum + (r.patterns?.length || 1),
    0,
  );
  const filteredStops = pack.stops
    .filter(
      (s) =>
        !stopSearch.trim() ||
        s.name.toLowerCase().includes(stopSearch.trim().toLowerCase()),
    )
    .slice(0, 25);

  const activeSectionInfo = SECTION_META[activeSection];
  const sampleStopName = pack.stops[0]?.name.split('(')[0].trim() || 'Central';
  const showCitySelector =
    sessionUser.role === 'super_admin' ||
    ((sessionUser.role === 'country_admin' || sessionUser.role === 'region_admin') &&
      availableCities.length > 0) ||
    availableCities.length > 1;
  const canVerifyVehicles = sessionUser.role === 'super_admin' || sessionUser.role === 'opd_auditor';
  // Drivers and vehicles are registered by region and city operators; UN and country admins oversee.
  const canManageVehicles = sessionUser.role === 'region_admin' || sessionUser.role === 'city_operator';
  const isOversight = sessionUser.role === 'super_admin' || sessionUser.role === 'country_admin';
  const activeVehicles = vehicles.filter((v) => v.active);

  return (
    <div className="admin-shell">
      {navOpen && <div className="nav-backdrop" onClick={() => setNavOpen(false)} aria-hidden="true" />}
      <a className="skip-link" href="#main">Skip to main content</a>
      <aside className={`admin-sidebar${sidebarCollapsed ? ' collapsed' : ''}${navOpen ? ' open' : ''}`} aria-label="Admin navigation">
        <div className="sidebar-brand">
          <div className="brand-mark">
            <Logo size={40} />
          </div>
          {!sidebarCollapsed && (
            <div>
              <div className="brand-title">Inclusive Mobility</div>
              <div className="brand-sub">{sessionUser.organization}</div>
            </div>
          )}
        </div>

        {visibleSections.map((key) => {
          const item = SECTION_META[key];
          const IconComponent = item.Icon;
          const active = activeSection === key;
          const badge =
            key === 'global'
              ? String(countriesOverview.length)
              : key === 'regions'
                ? String(regionsOverview.length)
                : key === 'vehicles'
                  ? String(vehicles.length)
                  : key === 'fleet'
                  ? cityLiveDrivers.length > 0
                    ? `${cityLiveDrivers.length} live`
                    : String(registeredDrivers.length)
                  : key === 'stops'
                    ? String(pack.stops.length)
                    : key === 'routes'
                      ? String(pack.hazards.length)
                      : null;
          return (
            <button
              key={key}
              type="button"
              className={`nav-item${active ? ' active' : ''}`}
              onClick={() => {
                setActiveSection(key);
                setNavOpen(false);
              }}
              title={item.title}
              aria-current={active ? 'page' : undefined}
            >
              <IconComponent size={17} strokeWidth={2} aria-hidden="true" />
              {!sidebarCollapsed && <span>{item.title}</span>}
              {!sidebarCollapsed && badge !== null && badge !== '0' && (
                <span
                  className={`nav-badge${
                    key === 'fleet' && cityLiveDrivers.length > 0 ? ' live' : ''
                  }`}
                >
                  {badge}
                </span>
              )}
            </button>
          );
        })}

        <button
          type="button"
          className="nav-item collapse-btn"
          onClick={() => setSidebarCollapsed((c) => !c)}
          aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {sidebarCollapsed ? (
            <PanelLeftOpen size={17} strokeWidth={2} aria-hidden="true" />
          ) : (
            <PanelLeftClose size={17} strokeWidth={2} aria-hidden="true" />
          )}
          {!sidebarCollapsed && <span>Collapse</span>}
        </button>
      </aside>

      <div className="admin-main">
        <header className="admin-topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="menu-toggle-btn"
              onClick={() => setNavOpen((o) => !o)}
              aria-label="Open navigation"
              aria-expanded={navOpen}
            >
              <Menu size={18} strokeWidth={2} aria-hidden="true" />
            </button>
            <div>
              <h1 className="topbar-title">{activeSectionInfo.title}</h1>
              <div className="topbar-sub">
                {sessionUser.role.replace(/_/g, ' ')} · {pack.city.name.split('(')[0].trim()}
              </div>
            </div>
          </div>

          <div className="topbar-right">
            {showCitySelector ? (
              <select
                aria-label="Jurisdiction City Selector"
                className="city-select"
                value={cityId}
                onChange={(e) => setCityId(e.target.value)}
              >
                {availableCities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.countryCode ?? c.country})
                  </option>
                ))}
              </select>
            ) : (
              <span className="badge blue">
                Locked: {pack.city.name} ({pack.city.countryCode ?? pack.city.country})
              </span>
            )}

            <span className={`status-pill ${apiConnected ? 'ok' : 'warn'}`}>
              <span className="status-dot" aria-hidden="true" />
              {apiConnected ? 'Live API' : 'Offline'} · SSE: {sseStatus}
            </span>

            <button
              type="button"
              className="btn"
              onClick={() => {
                void loadData(cityId);
                void loadGovernanceData();
              }}
            >
              <RefreshCw size={14} strokeWidth={2} aria-hidden="true" />
              Refresh
            </button>

            <button type="button" className="btn" onClick={handleSignOut}>
              <LogOut size={14} strokeWidth={2} aria-hidden="true" />
              Sign Out
            </button>
          </div>
        </header>

        <main className="admin-content" id="main">
          {activeSection === 'global' && sessionUser.role === 'super_admin' && (
            <>
              <section className="panel-card">
                <div className="panel-header">
                  <h2 className="panel-title">Global Inclusivity Oversight (UN / Multi-Country)</h2>
                  <span className="badge green">
                    {countriesOverview.length} Registered Nations
                  </span>
                </div>
                <div className="overview-row">
                  <ScoreRing
                    label="Average score"
                    caption={`${countriesOverview.length} registered ${countriesOverview.length === 1 ? 'country' : 'countries'}`}
                    value={
                      countriesOverview.length > 0
                        ? Math.round(countriesOverview.reduce((t, c) => t + c.inclusivityScore, 0) / countriesOverview.length)
                        : 0
                    }
                  />
                <div className="kpi-grid">
                  <div className="kpi-card">
                    <div className="kpi-label">Registered Countries</div>
                    <div className="kpi-value">{countriesOverview.length}</div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Total Cities / Regions</div>
                    <div className="kpi-value">
                      {countriesOverview.reduce((s, c) => s + c.registeredCityCount, 0)}
                    </div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Total Mapped Stops</div>
                    <div className="kpi-value">
                      {countriesOverview.reduce((s, c) => s + c.totalStops, 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Avg Inclusivity Score</div>
                    <div className="kpi-value">
                      {countriesOverview.length > 0
                        ? Math.round(
                            countriesOverview.reduce((s, c) => s + c.inclusivityScore, 0) /
                              countriesOverview.length,
                          )
                        : 0}
                      /100
                    </div>
                  </div>
                </div>
                </div>
              </section>

              <section className="panel-card">
                <div className="panel-header">
                  <h2 className="panel-title">Country benchmark</h2>
                  <span className="badge blue">Policy &amp; funding view</span>
                </div>
                {countriesOverview.length === 0 ? (
                  <div className="empty-state"><Inbox size={16} aria-hidden="true" /><span>No countries registered yet.</span></div>
                ) : (
                  <div className="chart-grid">
                    <div>
                      <h3 className="chart-title">Inclusivity score, out of 100</h3>
                      <RankBars
                        rows={countriesOverview.map((c) => ({
                          key: c.countryCode,
                          label: c.countryName,
                          sub: `${c.registeredCityCount} ${c.registeredCityCount === 1 ? 'city' : 'cities'} · ${c.totalStops.toLocaleString()} stops`,
                          value: c.inclusivityScore,
                        }))}
                      />
                    </div>
                    <div>
                      <h3 className="chart-title">Where each country stands</h3>
                      <GroupedBars
                        aLabel="Step-free fleet"
                        bLabel="Stops verified by an auditor"
                        rows={countriesOverview.map((c) => ({
                          key: c.countryCode,
                          label: c.countryName,
                          a: c.accessibleVehiclesPct ?? 0,
                          b: c.verifiedStopsPct,
                        }))}
                      />
                    </div>
                  </div>
                )}
              </section>

              <section className="panel-card">
                <div className="panel-header">
                  <h2 className="panel-title">Register Country &amp; National Authority</h2>
                </div>
                <div className="form-row" style={{ marginBottom: 12 }}>
                  <input autoComplete="off"
                    aria-label="Country Code"
                    className="input-field"
                    value={newCountryCode}
                    onChange={(e) => setNewCountryCode(e.target.value)}
                    placeholder="Code (KE)"
                    style={{ width: 95 }}
                  />
                  <input autoComplete="off"
                    aria-label="Country Name"
                    className="input-field"
                    value={newCountryName}
                    onChange={(e) => setNewCountryName(e.target.value)}
                    placeholder="Country Name (Kenya)"
                  />
                  <input autoComplete="off"
                    aria-label="National Authority"
                    className="input-field"
                    value={newCountryAuthority}
                    onChange={(e) => setNewCountryAuthority(e.target.value)}
                    placeholder="National Transport Authority"
                    style={{ minWidth: 220 }}
                  />
                  <input autoComplete="off"
                    aria-label="Currency"
                    className="input-field"
                    value={newCountryCurrency}
                    onChange={(e) => setNewCountryCurrency(e.target.value)}
                    placeholder="Currency (KES)"
                    style={{ width: 100 }}
                  />
                  <select
                    aria-label="Distance Unit"
                    className="input-field"
                    value={newCountryUnit}
                    onChange={(e) => setNewCountryUnit(e.target.value as 'km' | 'miles')}
                  >
                    <option value="km">km</option>
                    <option value="miles">miles</option>
                  </select>
                  <input autoComplete="off"
                    aria-label="Subdivision Label"
                    className="input-field"
                    value={newCountrySubdivisionLabel}
                    onChange={(e) => setNewCountrySubdivisionLabel(e.target.value)}
                    placeholder="State / Region / County"
                    title="What this country calls its first-level subdivision"
                    style={{ width: 150 }}
                  />
                  <input autoComplete="off"
                    aria-label="National Admin ID"
                    className="input-field"
                    value={newCountryAdminId}
                    onChange={(e) => setNewCountryAdminId(e.target.value)}
                    placeholder="Admin ID (KE-ADMIN-01)"
                    style={{ width: 170 }}
                  />
                  <input autoComplete="off"
                    aria-label="National Admin PIN"
                    className="input-field"
                    value={newCountryAdminPin}
                    onChange={(e) => setNewCountryAdminPin(e.target.value)}
                    placeholder="PIN"
                    style={{ width: 80 }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void registerCountry()}
                  >
                    Register Country
                  </button>
                </div>
                {countryFormFeedback && (
                  <div className="badge green" style={{ padding: '8px 12px', borderRadius: 6, marginBottom: 12 }}>
                    {countryFormFeedback}
                  </div>
                )}
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Country</th>
                        <th>Authority</th>
                        <th>Subdivisions</th>
                        <th>Cities</th>
                        <th>Stops (Verified %)</th>
                        <th>Fleet (Step-free %)</th>
                        <th>Hazards Resolved</th>
                        <th>Status</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {countriesOverview.map((cnt) => (
                        <tr key={cnt.countryCode}>
                          <td>
                            <strong>{cnt.countryName}</strong> ({cnt.countryCode})
                          </td>
                          <td>{cnt.authorityName}</td>
                          <td>
                            {cnt.subdivisionCount ?? 0}{' '}
                            {(cnt.subdivisionLabel ?? 'Region').toLowerCase()}(s)
                          </td>
                          <td>{cnt.registeredCityCount}</td>
                          <td>
                            {cnt.totalStops.toLocaleString()} ({cnt.verifiedStopsPct}%)
                          </td>
                          <td>
                            {cnt.registeredVehiclesCount ?? 0} ({cnt.accessibleVehiclesPct ?? 0}%)
                          </td>
                          <td>{cnt.hazardsResolvedPct}%</td>
                          <td>
                            <span className={`badge ${cnt.status === 'active' ? 'green' : 'red'}`}>
                              {cnt.status}
                            </span>
                          </td>
                          <td className="form-row">
                            <button
                              type="button"
                              className="btn"
                              onClick={() => {
                                setSelectedCountryCode(cnt.countryCode);
                                setActiveSection('regions');
                              }}
                            >
                              Inspect Regions
                            </button>
                            <button
                              type="button"
                              className="btn"
                              onClick={() =>
                                void toggleCountryStatus(
                                  cnt.countryCode,
                                  cnt.status === 'active' ? 'suspended' : 'active',
                                )
                              }
                            >
                              {cnt.status === 'active' ? 'Suspend' : 'Activate'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          {activeSection === 'regions' && isGovernmentRole && (
              <>
                {sessionUser.role === 'super_admin' && countriesOverview.length > 0 && (
                  <div className="form-row" style={{ marginBottom: 12 }}>
                    <label htmlFor="country-scope-select" style={{ fontWeight: 600 }}>
                      Country
                    </label>
                    <select
                      id="country-scope-select"
                      className="input-field"
                      value={selectedCountryCode}
                      onChange={(e) => setSelectedCountryCode(e.target.value)}
                    >
                      {countriesOverview.map((c) => (
                        <option key={c.countryCode} value={c.countryCode}>
                          {c.countryName} ({c.countryCode})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <section className="panel-card">
                  <div className="panel-header">
                    <h2 className="panel-title">
                      {subdivisionLabel}s in {effectiveCountryCode} ({subdivisionsOverview.length})
                    </h2>
                    <span className="badge blue">Country → {subdivisionLabel} → City</span>
                  </div>
                  {subdivisionsOverview.length === 0 ? (
                    <div className="empty-state">
                      <Inbox size={16} aria-hidden="true" />
                      <span>
                        No {subdivisionLabel.toLowerCase()}s yet. Create one below, then add its
                        cities and operators.
                      </span>
                    </div>
                  ) : (
                    <div className="table-wrap" style={{ marginBottom: 12 }}>
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>{subdivisionLabel}</th>
                            <th>Cities</th>
                            <th>Stops (OPD Verified)</th>
                            <th>Vehicles (Step-free / Verified)</th>
                            <th>Drivers</th>
                            <th>Open Hazards</th>
                            <th>Admins</th>
                            <th>Status</th>
                            {sessionUser.role !== 'region_admin' && <th>Action</th>}
                          </tr>
                        </thead>
                        <tbody>
                          {subdivisionsOverview.map((sub) => (
                            <tr key={sub.subdivisionId}>
                              <td>
                                <strong>{sub.name}</strong>
                                <br />
                                <span style={{ fontSize: 16, color: '#64748b' }}>{sub.subdivisionId}</span>
                              </td>
                              <td>{sub.cityCount}</td>
                              <td>
                                {sub.totalStops} ({sub.verifiedStopsPct}%)
                              </td>
                              <td>
                                {sub.registeredVehiclesCount} ({sub.accessibleVehiclesPct}% /{' '}
                                {sub.verifiedVehiclesPct}%)
                              </td>
                              <td>{sub.registeredDriversCount}</td>
                              <td>{sub.openHazardsCount}</td>
                              <td>{sub.adminCount}</td>
                              <td>
                                <span className={`badge ${sub.status === 'active' ? 'green' : 'red'}`}>
                                  {sub.status}
                                </span>
                              </td>
                              {sessionUser.role !== 'region_admin' && (
                                <td>
                                  <button
                                    type="button"
                                    className="btn"
                                    onClick={() =>
                                      void toggleSubdivisionStatus(
                                        sub.subdivisionId,
                                        sub.status === 'active' ? 'suspended' : 'active',
                                      )
                                    }
                                  >
                                    {sub.status === 'active' ? 'Suspend' : 'Activate'}
                                  </button>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {sessionUser.role !== 'region_admin' && (
                    <>
                      <div className="form-row">
                        <input autoComplete="off"
                          aria-label={`${subdivisionLabel} Name`}
                          className="input-field"
                          value={newSubdivisionName}
                          onChange={(e) => setNewSubdivisionName(e.target.value)}
                          placeholder={`${subdivisionLabel} name`}
                          style={{ minWidth: 200 }}
                        />
                        <input autoComplete="off"
                          aria-label={`${subdivisionLabel} Code`}
                          className="input-field"
                          value={newSubdivisionCode}
                          onChange={(e) => setNewSubdivisionCode(e.target.value)}
                          placeholder={`Code (${effectiveCountryCode}-XX, optional)`}
                          style={{ width: 190 }}
                        />
                        <input autoComplete="off"
                          aria-label={`${subdivisionLabel} Admin PIN`}
                          className="input-field"
                          value={newSubdivisionAdminPin}
                          onChange={(e) => setNewSubdivisionAdminPin(e.target.value)}
                          placeholder="Admin PIN"
                          style={{ width: 100 }}
                        />
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => void registerSubdivision()}
                        >
                          Create {subdivisionLabel} &amp; Admin
                        </button>
                      </div>
                      {subdivisionFeedback && (
                        <div
                          className="badge green"
                          style={{ padding: '8px 12px', borderRadius: 6, marginTop: 12 }}
                        >
                          {subdivisionFeedback}
                        </div>
                      )}
                    </>
                  )}
                </section>

                <section className="panel-card">
                  <div className="panel-header">
                    <h2 className="panel-title">
                      City Inclusivity Comparison ({effectiveCountryCode})
                    </h2>
                    <span className="badge blue">
                      {regionsOverview.length} Registered Cities
                    </span>
                  </div>
                  {regionsOverview.length === 0 ? (
                    <div className="empty-state">
                      <Inbox size={16} aria-hidden="true" />
                      <span>
                        No cities registered yet in your jurisdiction. Register the first one
                        below.
                      </span>
                    </div>
                  ) : (
                    <div className="chart-grid">
                      <div>
                        <h3 className="chart-title">Stops verified by an auditor</h3>
                        <RankBars
                          unit="%"
                          rows={regionsOverview.map((reg) => ({
                            key: reg.cityId,
                            label: shortCityName(reg.cityName),
                            sub: `${reg.totalStops} stops${reg.subdivisionName ? ` · ${reg.subdivisionName}` : ''}`,
                            value: reg.verifiedStopsPct,
                          }))}
                        />
                      </div>
                      <div>
                        <h3 className="chart-title">Fleet and drivers</h3>
                        <GroupedBars
                          aLabel="Step-free vehicles"
                          bLabel="Stops verified"
                          rows={regionsOverview.map((reg) => ({
                            key: reg.cityId,
                            label:
                              regionsOverview.filter((r) => shortCityName(r.cityName) === shortCityName(reg.cityName)).length > 1
                                ? `${shortCityName(reg.cityName)} (${reg.totalStops} stops)`
                                : shortCityName(reg.cityName),
                            a: reg.accessibleVehiclesPct,
                            b: reg.verifiedStopsPct,
                          }))}
                        />
                        <p className="chart-foot">
                          {regionsOverview.reduce((t, r) => t + r.registeredDriversCount, 0)} drivers ·{' '}
                          {regionsOverview.reduce((t, r) => t + r.openHazardsCount, 0)} open hazards across these cities.
                        </p>
                      </div>
                    </div>
                  )}
                </section>

                <section className="panel-card">
                  <div className="panel-header">
                    <h2 className="panel-title">
                      Register City &amp; Operator ({effectiveCountryCode} Only)
                    </h2>
                  </div>
                  <div style={{ marginBottom: 12 }}>
                    <div className="form-row">
                      <Search size={16} aria-hidden="true" />
                      <input autoComplete="off"
                        aria-label="Search states or cities within country"
                        className="input-field"
                        value={placeSearchQuery}
                        onChange={(e) => setPlaceSearchQuery(e.target.value)}
                        placeholder={`Search cities or states inside ${effectiveCountryCode} only...`}
                        style={{ flex: 1, minWidth: 260 }}
                      />
                    </div>
                    {placeCandidates.length > 0 && (
                      <div className="place-results">
                        {placeCandidates.map((p) => (
                          <button
                            key={p.cityId}
                            type="button"
                            className={`place-chip${newRegionCityId === p.cityId ? ' selected' : ''}`}
                            onClick={() => {
                              setNewRegionCityId(p.cityId);
                              setNewRegionCityName(`${p.name}, ${p.regionOrState}`);
                              setNewRegionLat(String(p.lat));
                              setNewRegionLon(String(p.lon));
                            }}
                          >
                            <MapPin size={12} aria-hidden="true" />
                            {p.name} ({p.regionOrState})
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="form-row" style={{ marginBottom: 12 }}>
                    <input autoComplete="off"
                      aria-label="Region City Name"
                      className="input-field"
                      value={newRegionCityName}
                      onChange={(e) => setNewRegionCityName(e.target.value)}
                      placeholder="City name"
                      style={{ minWidth: 220 }}
                    />
                    <select
                      aria-label={`City ${subdivisionLabel}`}
                      className="input-field"
                      value={newRegionSubdivisionId}
                      onChange={(e) => setNewRegionSubdivisionId(e.target.value)}
                    >
                      {sessionUser.role !== 'region_admin' && (
                        <option value="">No {subdivisionLabel.toLowerCase()}</option>
                      )}
                      {subdivisionsOverview.map((sub) => (
                        <option key={sub.subdivisionId} value={sub.subdivisionId}>
                          {sub.name}
                        </option>
                      ))}
                    </select>
                    <input autoComplete="off"
                      aria-label="City Latitude"
                      className="input-field"
                      value={newRegionLat}
                      onChange={(e) => setNewRegionLat(e.target.value)}
                      placeholder="Lat (optional)"
                      style={{ width: 110 }}
                    />
                    <input autoComplete="off"
                      aria-label="City Longitude"
                      className="input-field"
                      value={newRegionLon}
                      onChange={(e) => setNewRegionLon(e.target.value)}
                      placeholder="Lon (optional)"
                      style={{ width: 110 }}
                    />
                    <input autoComplete="off"
                      aria-label="Operator Name"
                      className="input-field"
                      value={newRegionOpName}
                      onChange={(e) => setNewRegionOpName(e.target.value)}
                      placeholder="Operator Name"
                    />
                    <select
                      aria-label="Operator Role"
                      className="input-field"
                      value={newRegionOpRole}
                      onChange={(e) =>
                        setNewRegionOpRole(e.target.value as 'city_operator' | 'opd_auditor')
                      }
                    >
                      <option value="city_operator">City Operator</option>
                      <option value="opd_auditor">OPD Auditor</option>
                    </select>
                    <input autoComplete="off"
                      aria-label="Operator PIN"
                      className="input-field"
                      value={newRegionOpPin}
                      onChange={(e) => setNewRegionOpPin(e.target.value)}
                      placeholder="PIN"
                      style={{ width: 80 }}
                    />
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => void registerRegionAndOperator()}
                    >
                      Register City &amp; Operator
                    </button>
                  </div>
                  {regionFormFeedback && (
                    <div
                      className="badge green"
                      style={{ padding: '8px 12px', borderRadius: 6, marginBottom: 12 }}
                    >
                      {regionFormFeedback}
                    </div>
                  )}

                  {regionsOverview.length > 0 && (
                    <div className="table-wrap" style={{ marginBottom: 16 }}>
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>City</th>
                            <th>{subdivisionLabel}</th>
                            <th>Stops (OPD Verified)</th>
                            <th>Routes</th>
                            <th>Vehicles (Step-free)</th>
                            <th>Drivers</th>
                            <th>Operators</th>
                            <th>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {regionsOverview.map((reg) => (
                            <tr key={reg.cityId}>
                              <td>
                                <strong>{reg.cityName}</strong>
                                <br />
                                <span style={{ fontSize: 16, color: '#64748b' }}>
                                  {reg.cityId}
                                </span>
                              </td>
                              <td>{reg.subdivisionName ?? '—'}</td>
                              <td>
                                {reg.totalStops} ({reg.verifiedStopsPct}%)
                              </td>
                              <td>{reg.totalRoutes}</td>
                              <td>
                                {reg.registeredVehiclesCount ?? 0} ({reg.accessibleVehiclesPct ?? 0}%)
                              </td>
                              <td>{reg.registeredDriversCount}</td>
                              <td>{reg.operatorCount}</td>
                              <td>
                                <button
                                  type="button"
                                  className="btn"
                                  onClick={() => {
                                    setCityId(reg.cityId);
                                    setActiveSection('overview');
                                  }}
                                >
                                  Inspect City
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {regionalOperators.length > 0 && (
                    <div className="table-wrap">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Operator ID</th>
                            <th>Name</th>
                            <th>Role</th>
                            <th>Jurisdiction Cities</th>
                            <th>PIN</th>
                            <th>Status</th>
                            <th>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {regionalOperators.map((op) => (
                            <tr key={op.userId}>
                              <td><strong>{op.userId}</strong></td>
                              <td>{op.name}</td>
                              <td>{op.role}</td>
                              <td>{op.allowedCityIds.join(', ')}</td>
                              <td><code>{op.pin}</code></td>
                              <td>
                                <span className={`badge ${op.active ? 'green' : 'red'}`}>
                                  {op.active ? 'Active' : 'Suspended'}
                                </span>
                              </td>
                              <td>
                                <button
                                  type="button"
                                  className="btn"
                                  onClick={() => void toggleRegionOperator(op.userId, !op.active)}
                                >
                                  {op.active ? 'Suspend' : 'Activate'}
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </>
            )}

          {activeSection === 'overview' && (
            <>
              <section className="panel-card">
                <div className="panel-header">
                  <h2 className="panel-title">
                    Network Coverage &amp; Data Quality ({pack.city.name})
                  </h2>
                  <span className="badge blue">
                    Source: {pack.city.attribution ?? pack.sourceProvenance?.source ?? 'GTFS'}
                  </span>
                </div>
                <div className="kpi-grid">
                  <div className="kpi-card">
                    <div className="kpi-label">Operators / Agencies</div>
                    <div className="kpi-value">{pack.agencies?.[0]?.name ?? 'Transit Agency'}</div>
                    <div className="kpi-sub">Calendar: active</div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Stops &amp; Coordinates</div>
                    <div className="kpi-value">
                      {geoLocatedStopsCount} / {pack.stops.length}
                    </div>
                    <div className="kpi-sub">{verifiedStopsCount} OPD-verified</div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Routes &amp; Patterns</div>
                    <div className="kpi-value">{pack.routes.length} routes</div>
                    <div className="kpi-sub">{patternCount} directional patterns</div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Live Drivers Online</div>
                    <div className="kpi-value">{cityLiveDrivers.length}</div>
                    <div className="kpi-sub">{registeredDrivers.length} registered in city</div>
                  </div>
                </div>
              </section>

              <section className="panel-card">
                <div className="panel-header">
                  <h2 className="panel-title">UN SDG Impact Summary</h2>
                  <span className="badge green">City-Scoped + Network Metrics</span>
                </div>
                <div className="kpi-grid">
                  <div className="kpi-card">
                    <div className="kpi-label">SDG 11.2 Accessible Stops</div>
                    <div className="kpi-value">{auditedStopPct}% verified</div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">SDG 11 Accessible Trips</div>
                    <div className="kpi-value">
                      {(metrics.sdg11AccessibleTripsCompleted ?? 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">SDG 4 Student Vouchers</div>
                    <div className="kpi-value">{metrics.sdg4StudentVoucherTrips ?? 0} trips</div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">SDG 9 Hazards Resolved</div>
                    <div className="kpi-value">
                      {metrics.sdg9HazardsResolved ?? 0} / {metrics.sdg9HazardsReported ?? 0}
                    </div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">SDG 10 Active Profiles</div>
                    <div className="kpi-value" style={{ fontSize: 16 }}>
                      Voice {metrics.sdg10ActiveUsersByProfile?.voice_first ?? 0} · Visual{' '}
                      {metrics.sdg10ActiveUsersByProfile?.visual_haptic ?? 0} · Step-Free{' '}
                      {metrics.sdg10ActiveUsersByProfile?.step_free ?? 0}
                    </div>
                  </div>
                </div>
              </section>
            </>
          )}

          {activeSection === 'fleet' && (
            <>
              <section className="panel-card">
                <div className="panel-header">
                  <h2 className="panel-title">Live Active Buses ({cityLiveDrivers.length})</h2>
                  <span className={`badge ${cityLiveDrivers.length > 0 ? 'green' : ''}`}>
                    {cityLiveDrivers.length > 0 ? 'Streaming Live SSE' : 'Waiting for Drivers'}
                  </span>
                </div>
                <FleetMap
                  cityName={pack.city.name}
                  stops={pack.stops}
                  buses={cityLiveDrivers}
                  requests={cityBoardingRequests}
                />
                {cityLiveDrivers.length === 0 ? (
                  <div className="empty-state">
                    <Inbox size={16} aria-hidden="true" />
                    <span>
                      No drivers are currently broadcasting in {pack.city.name}. Launch any
                      registered driver&apos;s phone console below to stream live GPS &amp;
                      accessibility capabilities.
                    </span>
                  </div>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Driver</th>
                          <th>Route</th>
                          <th>Speed / Heading</th>
                          <th>Vehicle Accessibility</th>
                          <th>Last GPS</th>
                        </tr>
                      </thead>
                      <tbody>
                        {cityLiveDrivers.map((drv) => (
                          <tr key={drv.driverId}>
                            <td>
                              <strong>{drv.driverId}</strong>
                              {drv.vehiclePlate && (
                                <>
                                  <br />
                                  <span style={{ fontSize: 16, color: '#64748b' }}>{drv.vehiclePlate}</span>
                                </>
                              )}
                            </td>
                            <td>
                              <span className="badge blue">{drv.routeCode}</span>{' '}
                              {drv.headsign ?? ''}
                            </td>
                            <td>
                              {Math.round(drv.speedKmh)} km/h · {Math.round(drv.headingDeg)}°
                            </td>
                            <td>
                              {drv.accessibility?.wheelchairRamp && (
                                <span className="badge green">
                                  <Accessibility size={12} aria-hidden="true" />
                                  Ramp
                                </span>
                              )}{' '}
                              {drv.accessibility?.lowFloor && (
                                <span className="badge blue">
                                  <ArrowDownUp size={12} aria-hidden="true" />
                                  Low-Floor
                                </span>
                              )}{' '}
                              {drv.accessibility?.audioAnnouncements && (
                                <span className="badge">
                                  <Volume2 size={12} aria-hidden="true" />
                                  Audio
                                </span>
                              )}{' '}
                              {drv.accessibility?.visualDisplay && (
                                <span className="badge">
                                  <Monitor size={12} aria-hidden="true" />
                                  Visual
                                </span>
                              )}
                              <br />
                              <span
                                className={`badge ${ACCESSIBILITY_SOURCE_LABEL[drv.accessibilitySource ?? 'unknown'].tone}`}
                                style={{ marginTop: 4 }}
                              >
                                {ACCESSIBILITY_SOURCE_LABEL[drv.accessibilitySource ?? 'unknown'].label}
                              </span>
                            </td>
                            <td>{new Date(drv.updatedAtIso).toLocaleTimeString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="panel-card">
                <div className="panel-header">
                  <h2 className="panel-title">
                    Incoming Rider Boarding Requests ({cityBoardingRequests.length})
                  </h2>
                </div>
                {cityBoardingRequests.length === 0 ? (
                  <div className="empty-state">
                    <Inbox size={16} aria-hidden="true" />
                    <span>No active ramp or boarding assistance requests in {pack.city.name}.</span>
                  </div>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Stop</th>
                          <th>Driver</th>
                          <th>Profiles</th>
                          <th>Note</th>
                          <th>Time</th>
                        </tr>
                      </thead>
                      <tbody>
                        {cityBoardingRequests.map((req) => (
                          <tr key={req.id}>
                            <td><strong>{req.stopName}</strong></td>
                            <td>{req.driverId ?? 'Nearest Bus'}</td>
                            <td>{req.profiles.join(', ')}</td>
                            <td>{req.note ?? '—'}</td>
                            <td>{new Date(req.createdAtIso).toLocaleTimeString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="panel-card">
                <div className="panel-header">
                  <h2 className="panel-title">
                    Bus Driver Registry ({registeredDrivers.length} in {pack.city.name})
                  </h2>
                </div>
                {canManageVehicles ? (
                <div className="form-row" style={{ marginBottom: 14 }}>
                  <input autoComplete="off"
                    aria-label="Driver Name"
                    className="input-field"
                    value={driverNameInput}
                    onChange={(e) => setDriverNameInput(e.target.value)}
                    placeholder="Driver Full Name"
                  />
                  <input autoComplete="off"
                    aria-label="Driver Phone"
                    className="input-field"
                    value={driverPhoneInput}
                    onChange={(e) => setDriverPhoneInput(e.target.value)}
                    placeholder="Phone (optional)"
                    style={{ width: 140 }}
                  />
                  <select
                    aria-label="Assigned Vehicle"
                    className="input-field"
                    value={driverVehicleInput}
                    onChange={(e) => setDriverVehicleInput(e.target.value)}
                  >
                    <option value="">No registered vehicle</option>
                    {activeVehicles.map((v) => (
                      <option key={v.vehicleId} value={v.vehicleId}>
                        {v.plate}
                        {v.accessibility.wheelchairRamp || v.accessibility.lowFloor ? ' · step-free' : ''}
                        {v.accessibilitySource === 'verified' ? ' (verified)' : ''}
                      </option>
                    ))}
                  </select>
                  {!driverVehicleInput && (
                    <input autoComplete="off"
                      aria-label="Vehicle Plate"
                      className="input-field"
                      value={driverPlateInput}
                      onChange={(e) => setDriverPlateInput(e.target.value)}
                      placeholder="Plate (unregistered)"
                      style={{ width: 150 }}
                    />
                  )}
                  <select
                    aria-label="Assigned Route"
                    className="input-field"
                    value={driverRouteInput}
                    onChange={(e) => setDriverRouteInput(e.target.value)}
                  >
                    {pack.routes.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.code} — {r.name}
                      </option>
                    ))}
                  </select>
                  <input autoComplete="off"
                    aria-label="Driver PIN"
                    className="input-field"
                    value={driverPinInput}
                    onChange={(e) => setDriverPinInput(e.target.value)}
                    placeholder="PIN"
                    style={{ width: 80 }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!apiConnected}
                    onClick={() => void registerDriver()}
                  >
                    Register Bus Driver
                  </button>
                </div>
                ) : (
                  <p className="role-note">
                    Read-only. Operators register drivers.
                  </p>
                )}
                {driverFeedback && (
                  <div
                    className="badge green"
                    style={{ padding: '8px 12px', borderRadius: 6, marginBottom: 12 }}
                  >
                    {driverFeedback}
                  </div>
                )}
                {registeredDrivers.length === 0 ? (
                  <div className="empty-state">
                    <Inbox size={16} aria-hidden="true" />
                    <span>No drivers registered for {pack.city.name} yet.</span>
                  </div>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Driver ID</th>
                          <th>Name</th>
                          <th>Vehicle</th>
                          <th>Assigned Route</th>
                          <th>Status</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {registeredDrivers.map((drv) => {
                          const routeObj = pack.routes.find((r) => r.id === drv.assignedRouteId);
                          const driverPortalUrl = `http://localhost:8081/?mode=driver&driverId=${encodeURIComponent(drv.driverId)}`;
                          return (
                            <tr key={drv.driverId}>
                              <td><strong>{drv.driverId}</strong></td>
                              <td>{drv.name}</td>
                              <td>
                                {drv.vehiclePlate ?? '—'}
                                {drv.assignedVehicleId ? (
                                  <>
                                    <br />
                                    <span style={{ fontSize: 16, color: '#64748b' }}>
                                      {drv.assignedVehicleId}
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <br />
                                    <span className="badge" style={{ fontSize: 16 }}>not in registry</span>
                                  </>
                                )}
                              </td>
                              <td>
                                {routeObj
                                  ? `${routeObj.code} · ${routeObj.name}`
                                  : (drv.assignedRouteId ?? 'Unassigned')}
                              </td>
                              <td>
                                <span className={`badge ${drv.active ? 'green' : 'red'}`}>
                                  {drv.active ? 'Active' : 'Suspended'}
                                </span>
                              </td>
                              <td style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                                <button
                                  type="button"
                                  className="btn"
                                  onClick={() => void toggleDriverActive(drv.driverId, !drv.active)}
                                >
                                  {drv.active ? 'Suspend' : 'Activate'}
                                </button>
                                <a
                                  href={driverPortalUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="link-action"
                                >
                                  Open Driver Phone
                                  <ExternalLink size={12} aria-hidden="true" />
                                </a>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}

          {activeSection === 'vehicles' && (
            <section className="panel-card">
              <div className="panel-header">
                <h2 className="panel-title">
                  Vehicle Registry ({vehicles.length} in {pack.city.name})
                </h2>
                <span className="badge blue">
                  {vehicles.filter((v) => v.accessibilitySource === 'verified').length} OPD verified
                </span>
              </div>
              <p style={{ marginTop: 0, color: '#475569', fontSize: 16 }}>
                Riders see ramps from this list. Features stay “operator declared” until an auditor checks the bus.
              </p>
              {isOversight && (
                <p className="role-note">
                  Read-only. Operators register, auditors verify.
                </p>
              )}
              {canManageVehicles && (
                <>
                  <div className="form-row" style={{ marginBottom: 10 }}>
                    <input autoComplete="off"
                      aria-label="New Vehicle Plate"
                      className="input-field"
                      value={vehiclePlateInput}
                      onChange={(e) => setVehiclePlateInput(e.target.value)}
                      placeholder="Plate number"
                      style={{ width: 150 }}
                    />
                    <input autoComplete="off"
                      aria-label="Vehicle Operator"
                      className="input-field"
                      value={vehicleOperatorInput}
                      onChange={(e) => setVehicleOperatorInput(e.target.value)}
                      placeholder="Operator (optional)"
                    />
                    <input autoComplete="off"
                      aria-label="Vehicle Capacity"
                      className="input-field"
                      value={vehicleCapacityInput}
                      onChange={(e) => setVehicleCapacityInput(e.target.value)}
                      placeholder="Capacity"
                      style={{ width: 90 }}
                    />
                    {(
                      [
                        ['wheelchairRamp', 'Wheelchair ramp'],
                        ['lowFloor', 'Low floor'],
                        ['audioAnnouncements', 'Audio announcements'],
                        ['visualDisplay', 'Visual display'],
                      ] as const
                    ).map(([key, label]) => (
                      <label key={key} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                        <input autoComplete="off"
                          type="checkbox"
                          checked={vehicleFeatures[key]}
                          onChange={(e) =>
                            setVehicleFeatures((prev) => ({ ...prev, [key]: e.target.checked }))
                          }
                        />
                        {label}
                      </label>
                    ))}
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={!apiConnected || !cityId}
                      onClick={() => void registerVehicle()}
                    >
                      Register Vehicle
                    </button>
                  </div>
                </>
              )}
              {vehicleFeedback && (
                <div
                  className="badge green"
                  style={{ padding: '8px 12px', borderRadius: 6, marginBottom: 12 }}
                >
                  {vehicleFeedback}
                </div>
              )}
              {vehicles.length === 0 ? (
                <div className="empty-state">
                  <Inbox size={16} aria-hidden="true" />
                  <span>No vehicles registered for {pack.city.name} yet.</span>
                </div>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Vehicle</th>
                        <th>Operator</th>
                        <th>Features</th>
                        <th>Accessibility Status</th>
                        <th>Drivers</th>
                        <th>Status</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {vehicles.map((v) => {
                        const source = ACCESSIBILITY_SOURCE_LABEL[v.accessibilitySource];
                        return (
                          <tr key={v.vehicleId}>
                            <td>
                              <strong>{v.plate}</strong>
                              <br />
                              <span style={{ fontSize: 16, color: '#64748b' }}>{v.vehicleId}</span>
                            </td>
                            <td>
                              {v.operatorName ?? '—'}
                              {v.capacity ? ` · ${v.capacity} seats` : ''}
                            </td>
                            <td>
                              {v.accessibility.wheelchairRamp && (
                                <span className="badge green">
                                  <Accessibility size={12} aria-hidden="true" />
                                  Ramp
                                </span>
                              )}{' '}
                              {v.accessibility.lowFloor && (
                                <span className="badge blue">
                                  <ArrowDownUp size={12} aria-hidden="true" />
                                  Low-Floor
                                </span>
                              )}{' '}
                              {v.accessibility.audioAnnouncements && (
                                <span className="badge">
                                  <Volume2 size={12} aria-hidden="true" />
                                  Audio
                                </span>
                              )}{' '}
                              {v.accessibility.visualDisplay && (
                                <span className="badge">
                                  <Monitor size={12} aria-hidden="true" />
                                  Visual
                                </span>
                              )}
                              {!v.accessibility.wheelchairRamp && !v.accessibility.lowFloor && (
                                <span className="badge red">Not step-free</span>
                              )}
                            </td>
                            <td>
                              <span className={`badge ${source.tone}`}>
                                {v.accessibilitySource === 'verified' && (
                                  <BadgeCheck size={12} aria-hidden="true" />
                                )}
                                {source.label}
                              </span>
                              {v.verification && (
                                <div style={{ fontSize: 16, color: '#64748b', marginTop: 4 }}>
                                  by {v.verification.verifiedBy} ·{' '}
                                  {new Date(v.verification.verifiedAtIso).toLocaleDateString()}
                                </div>
                              )}
                            </td>
                            <td>{v.assignedDriverIds?.length ? v.assignedDriverIds.join(', ') : '—'}</td>
                            <td>
                              <span className={`badge ${v.active ? 'green' : 'red'}`}>
                                {v.active ? 'Active' : 'Retired'}
                              </span>
                            </td>
                            <td style={{ display: 'flex', gap: 8 }}>
                              {canVerifyVehicles && (
                                <button
                                  type="button"
                                  className="btn"
                                  onClick={() =>
                                    void verifyVehicle(v.vehicleId, v.accessibilitySource !== 'verified')
                                  }
                                >
                                  <ShieldCheck size={14} aria-hidden="true" />
                                  {v.accessibilitySource === 'verified' ? 'Revoke' : 'Verify'}
                                </button>
                              )}
                              {canManageVehicles && (
                                <button
                                  type="button"
                                  className="btn"
                                  onClick={() => void toggleVehicleActive(v.vehicleId, !v.active)}
                                >
                                  {v.active ? 'Retire' : 'Reactivate'}
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {activeSection === 'stops' && (
            <section className="panel-card">
              <div className="panel-header">
                <h2 className="panel-title">
                  Stops ({pack.stops.length})
                </h2>
                <input autoComplete="off"
                  aria-label="Filter stops"
                  className="input-field"
                  value={stopSearch}
                  onChange={(e) => setStopSearch(e.target.value)}
                  placeholder="Search stops by name…"
                  style={{ width: 260 }}
                />
              </div>
              {(() => {
                const n = pack.stops.length || 1;
                const verified = pack.stops.filter((x) => x.accessibility.opdVerified).length;
                const ramp = pack.stops.filter((x) => x.accessibility.curbRampSlopeOk).length;
                const tactile = pack.stops.filter((x) => x.accessibility.tactilePavingStatus === 'intact').length;
                const pct = (c: number) => Math.round((c / n) * 100);
                return (
                  <div className="overview-row" style={{ marginBottom: 20 }}>
                    <ScoreRing value={pct(verified)} label="Verified" caption={`${verified} of ${pack.stops.length}`} />
                    <RankBars
                      unit="%"
                      rows={[
                        { key: 'v', label: 'Checked by an auditor', sub: `${verified} stops`, value: pct(verified) },
                        { key: 'r', label: 'Curb ramp passes', sub: `${ramp} stops`, value: pct(ramp) },
                        { key: 't', label: 'Tactile paving', sub: `${tactile} stops`, value: pct(tactile) },
                      ]}
                    />
                  </div>
                );
              })()}
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Stop</th>
                      <th>Wheelchair</th>
                      <th>Ramp</th>
                      <th>Tactile</th>
                      <th>Edit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredStops.slice(0, showAllStops ? 200 : 10).map((stop) => (
                      <tr key={stop.id}>
                        <td>
                          <strong>{stop.name}</strong>
                        </td>
                        <td>
                          <span
                            className={`badge ${
                              stop.accessibility.wheelchairBoarding === 'full'
                                ? 'green'
                                : stop.accessibility.wheelchairBoarding === 'unaudited'
                                  ? 'amber'
                                  : ''
                            }`}
                          >
                            {stop.accessibility.wheelchairBoarding}
                          </span>
                        </td>
                        <td>
                          {stop.accessibility.curbRampSlopeOk ? 'Pass' : '–'}
                        </td>
                        <td>{stop.accessibility.tactilePavingStatus}</td>
                        <td>
                          <div className="form-row">
                            <button
                              type="button"
                              className="btn"
                              onClick={() =>
                                void toggleCurbRamp(
                                  stop.id,
                                  stop.accessibility.curbRampSlopeOk === true,
                                )
                              }
                            >
                              Ramp
                            </button>
                            <button
                              type="button"
                              className="btn"
                              onClick={() =>
                                void cycleTactilePaving(
                                  stop.id,
                                  stop.accessibility.tactilePavingStatus,
                                )
                              }
                            >
                              Tactile
                            </button>
                            <button
                              type="button"
                              className="btn"
                              onClick={() =>
                                void cycleWheelchairBoarding(
                                  stop.id,
                                  stop.accessibility.wheelchairBoarding,
                                )
                              }
                            >
                              Wheelchair
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {filteredStops.length > 10 && (
                <button type="button" className="btn" style={{ marginTop: 12 }} onClick={() => setShowAllStops((v) => !v)}>
                  {showAllStops ? 'Show fewer' : `Show more (${Math.min(filteredStops.length, 200)})`}
                </button>
              )}
            </section>
          )}

          {activeSection === 'routes' && (
            <>
              <section className="panel-card">
                <div className="panel-header">
                  <h2 className="panel-title">
                    Reported Accessibility Hazards ({pack.hazards.length})
                  </h2>
                </div>
                {hazardConflictNotice && (
                  <div role="alert" className="badge amber" style={{ padding: 10, marginBottom: 12 }}>
                    {hazardConflictNotice}
                  </div>
                )}
                {pack.hazards.length === 0 ? (
                  <div className="empty-state">
                    <CheckCircle2 size={16} aria-hidden="true" />
                    <span>No hazards reported.</span>
                  </div>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Category</th>
                          <th>Description</th>
                          <th>Status</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pack.hazards.map((h) => (
                          <tr key={h.id}>
                            <td><strong>{h.category.replace(/_/g, ' ')}</strong></td>
                            <td>{h.description}</td>
                            <td>
                              <span className={`badge ${h.status === 'resolved' ? 'green' : 'amber'}`}>
                                {h.status}
                              </span>
                            </td>
                            <td>
                              <div className="form-row">
                                <button
                                  type="button"
                                  className="btn"
                                  onClick={() => void updateHazardStatus(h.id, 'opd_verified')}
                                >
                                  Verify
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-primary"
                                  onClick={() => void updateHazardStatus(h.id, 'resolved')}
                                >
                                  Resolve
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="panel-card">
                <div className="panel-header">
                  <h2 className="panel-title">Routes ({pack.routes.length})</h2>
                </div>
                {(() => {
                  const stepFree = pack.routes.filter(
                    (r) => r.vehicleAccessibility.rampOrLift || r.vehicleAccessibility.floorType === 'low_floor_kneeling',
                  ).length;
                  const audio = pack.routes.filter((r) => r.vehicleAccessibility.audioStopAnnouncements).length;
                  const pct = (n: number) => (pack.routes.length ? Math.round((n / pack.routes.length) * 100) : 0);
                  return (
                    <div className="overview-row" style={{ marginBottom: 20 }}>
                      <ScoreRing value={pct(stepFree)} label="Step-free" caption={`${stepFree} of ${pack.routes.length}`} />
                      <RankBars
                        unit="%"
                        rows={[
                          { key: 'sf', label: 'Ramp or low floor', sub: `${stepFree} routes`, value: pct(stepFree) },
                          { key: 'au', label: 'Spoken stops', sub: `${audio} routes`, value: pct(audio) },
                        ]}
                      />
                    </div>
                  );
                })()}
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Route</th>
                        <th>Between</th>
                        <th>Bus</th>
                        <th>Next</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pack.routes.slice(0, showAllRoutes ? 80 : 8).map((route) => {
                        const eta = etaByRoute.get(route.id);
                        const va = route.vehicleAccessibility;
                        return (
                          <tr key={route.id}>
                            <td><strong>{route.code}</strong></td>
                            <td>{route.name}</td>
                            <td>
                              <span className="badge">
                                {va.rampOrLift ? 'Ramp' : va.floorType === 'low_floor_kneeling' ? 'Low floor' : 'Steps'}
                              </span>
                            </td>
                            <td>{eta ? `${eta.minutesAway} min` : '–'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {pack.routes.length > 8 && (
                  <button type="button" className="btn" style={{ marginTop: 12 }} onClick={() => setShowAllRoutes((v) => !v)}>
                    {showAllRoutes ? 'Show fewer' : `Show all ${Math.min(pack.routes.length, 80)}`}
                  </button>
                )}
              </section>
            </>
          )}

          {activeSection === 'subsidies' && (
            <>
              <section className="panel-card">
                <div className="panel-header">
                  <h2 className="panel-title">
                    Simulated Payments &amp; Voucher Ledger ({pack.city.currency})
                  </h2>
                  <span className="badge amber">SimulatedProvider</span>
                </div>
                <div className="kpi-grid" style={{ marginBottom: 14 }}>
                  <div className="kpi-card">
                    <div className="kpi-label">Subsidy Cost / Trip</div>
                    <div className="kpi-value">
                      {voucherState.metrics.subsidyCostPerTripEtb} {pack.city.currency}
                    </div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Subsidy Cost / Rider / Mo</div>
                    <div className="kpi-value">
                      {voucherState.metrics.subsidyCostPerRiderPerMonthEtb} {pack.city.currency}
                    </div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">Total Redeemed Trips</div>
                    <div className="kpi-value">{voucherState.metrics.totalRedeemedTrips}</div>
                  </div>
                </div>
                <div className="form-row" style={{ marginBottom: 12 }}>
                  <input autoComplete="off"
                    aria-label="Voucher Rider ID"
                    className="input-field"
                    value={riderIdInput}
                    onChange={(e) => setRiderIdInput(e.target.value)}
                    placeholder="Rider ID"
                  />
                  <select
                    aria-label="Eligibility Tier"
                    className="input-field"
                    value={tierInput}
                    onChange={(e) => setTierInput(e.target.value as EligibilityTier)}
                  >
                    <option value="person_with_disability">person_with_disability (75%)</option>
                    <option value="elderly">elderly (50%)</option>
                    <option value="student">student (50%)</option>
                    <option value="general">general (0%)</option>
                  </select>
                  <input autoComplete="off"
                    aria-label="Voucher Amount"
                    className="input-field"
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    style={{ width: 90 }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void issueVoucher()}
                  >
                    Issue Simulated Voucher
                  </button>
                </div>
                {voucherState.vouchers.length > 0 && (
                  <div className="table-wrap" style={{ marginBottom: 12 }}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Rider</th>
                          <th>Tier</th>
                          <th>Balance</th>
                          <th>Monthly Cap</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {voucherState.vouchers.map((v) => (
                          <tr key={v.id}>
                            <td>{v.riderId}</td>
                            <td>{v.tier}</td>
                            <td>{v.balanceEtb} {pack.city.currency}</td>
                            <td>{v.subsidyUsedThisMonthEtb} / {v.monthlyCapEtb}</td>
                            <td>
                              <button
                                type="button"
                                className="btn"
                                onClick={() => void redeemSampleTrip(v.riderId)}
                              >
                                Simulate Trip Redemption
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {voucherState.ledger.length === 0 ? (
                  <div className="empty-state">
                    <Inbox size={16} aria-hidden="true" />
                    <span>No voucher ledger entries recorded yet.</span>
                  </div>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Type</th>
                          <th>Rider</th>
                          <th>Subsidy</th>
                          <th>Net</th>
                        </tr>
                      </thead>
                      <tbody>
                        {voucherState.ledger.map((l) => (
                          <tr key={l.id}>
                            <td>{l.type}</td>
                            <td>{l.riderId}</td>
                            <td>{l.subsidyEtb} {pack.city.currency}</td>
                            <td>{l.riderPaidEtb} {pack.city.currency}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="panel-card">
                <div className="panel-header">
                  <h2 className="panel-title">
                    Interactive 3GPP USSD Simulator ({pack.city.name})
                  </h2>
                  <span className="badge blue">
                    {ussdMeta
                      ? `${ussdMeta.encoding ?? 'GSM-7'} · Page ${(ussdMeta.pageIndex ?? 0) + 1}/${ussdMeta.totalPages ?? 1} · ${ussdMeta.step ?? ''}`
                      : 'GSM-7 / UCS-2'}
                  </span>
                </div>
                <pre
                  style={{
                    background: 'var(--bg-canvas)',
                    border: '1px solid var(--border-hairline)',
                    padding: 14,
                    borderRadius: 'var(--radius-sm)',
                    whiteSpace: 'pre-wrap',
                    minHeight: 72,
                    color: 'var(--ink-primary)',
                    fontFamily: 'var(--font-mono)',
                    fontSize: 16,
                    margin: '0 0 12px',
                  }}
                >
                  {ussdOutput ?? `Click "Dial *889#" to test ${pack.city.name} USSD menus.`}
                </pre>
                <div className="form-row">
                  <input autoComplete="off"
                    aria-label="USSD reply input"
                    className="input-field"
                    value={ussdInput}
                    onChange={(e) => setUssdInput(e.target.value)}
                    placeholder={`Enter 1/2/3 or stop (e.g. ${sampleStopName})`}
                    style={{ flex: 1, minWidth: 200 }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void sendUssdCommand(undefined, false)}
                  >
                    Send
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void sendUssdCommand('', true)}
                  >
                    Dial *889# (USSD)
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void sendUssdCommand('1', false)}
                  >
                    1: Route
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void sendUssdCommand('9', false)}
                  >
                    9: Next Page
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void sendUssdCommand('0', true)}
                  >
                    Reset
                  </button>
                </div>
              </section>
            </>
          )}

          {activeSection === 'system' && (
            <>
              {sessionUser?.role === 'super_admin' && (
                <VoiceProviderPanel apiBase={API_BASE} authHeaders={authHeaders} />
              )}
              <section className="panel-card">
                <div className="panel-header">
                  <h2 className="panel-title">Admin Security &amp; Session Scope</h2>
                </div>
                <div className="form-row">
                  <label htmlFor="admin-token-input" style={{ fontSize: 16, fontWeight: 700 }}>
                    Override Token (Optional):
                  </label>
                  <input autoComplete="off"
                    id="admin-token-input"
                    type="password"
                    className="input-field"
                    value={adminToken}
                    onChange={(e) => setAdminToken(e.target.value)}
                    placeholder="Optional IM_ADMIN_TOKEN"
                    style={{ width: 240 }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void loadData(cityId)}
                  >
                    Verify &amp; Refresh Live Data
                  </button>
                </div>
                
              </section>

              {telemetrySummary.length > 0 && (
                <section className="panel-card">
                  <div className="panel-header">
                    <h2 className="panel-title">
                      Service health
                    </h2>
                  </div>
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr><th>City</th><th>Live feed</th><th>p95 (ms)</th><th>Offline use</th></tr>
                      </thead>
                      <tbody>
                        {telemetrySummary.map((tenant) => (
                          <tr key={tenant.cityId}>
                            <td><strong>{tenant.cityId}</strong></td>
                            <td><span className={`badge ${tenant.sseHealthy ? 'green' : 'amber'}`}>{tenant.sseHealthy ? 'Healthy' : 'Degraded'}</span></td>
                            <td>{tenant.p95LatencyMs}</td>
                            <td>{tenant.offlineFallbackRatePct}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

export default App;
