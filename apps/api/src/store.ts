import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CityPackSchema,
  resolvePackCountryCode,
  SAMPLE_CITY_PACKS,
  type CityConfig,
  type CityPack,
  type GovernanceAdminUser,
  type GovernanceCity,
  type GovernanceCountry,
  type GovernanceSubdivision,
  type HazardReport,
  type RegisteredDriver,
  type RegisteredVehicle,
  type ServiceValidity,
  type StopAccessibility,
  type Voucher,
  type VoucherLedgerEntry,
} from '@inclusive-mobility/shared';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PACKS_DIR = path.resolve(__dirname, '../../../data/packs');
const FIXTURES_DIR = path.resolve(__dirname, '../../../data/fixtures');

export interface CityRegistryEntry extends CityConfig {
  packVersion: string;
  stopCount: number;
  routeCount: number;
  agencyCount: number;
  unknownStopCount: number;
  consolidationCandidateCount: number;
  serviceValidity?: ServiceValidity;
}

function summarizePackForRegistry(p: CityPack): CityRegistryEntry {
  const countryCode = resolvePackCountryCode(p);
  if (countryCode && !p.city.countryCode) p.city.countryCode = countryCode;
  return {
    ...p.city,
    ...(countryCode ? { countryCode } : {}),
    packVersion: p.city.packVersion ?? p.generatedAtIso,
    stopCount: p.stops.length,
    routeCount: p.routes.length,
    agencyCount: p.agencies?.length ?? new Set(p.routes.map((r) => r.operator)).size,
    unknownStopCount: p.stops.filter((s) => s.nameStatus === 'unknown').length,
    consolidationCandidateCount: p.stopConsolidationCandidates?.length ?? 0,
    ...(p.serviceValidity ? { serviceValidity: p.serviceValidity } : {}),
  };
}

/**
 * Indexes `data/packs/*.json` into lightweight CityRegistry metadata and a lazy
 * file-path map so external CityPacks are not all held in memory until requested.
 */
function indexExternalPacks(): {
  registry: Record<string, CityRegistryEntry>;
  packFiles: Record<string, string>;
} {
  const registry: Record<string, CityRegistryEntry> = {};
  const packFiles: Record<string, string> = {};

  for (const [id, pack] of Object.entries(SAMPLE_CITY_PACKS)) {
    registry[id] = summarizePackForRegistry(pack);
  }

  const scanDirs = [PACKS_DIR];
  if (process.env.NODE_ENV !== 'production' || process.env.IM_ENABLE_DEV_FIXTURES === '1') {
    scanDirs.push(FIXTURES_DIR);
  }

  for (const dir of scanDirs) {
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.json')) continue;
      const fullPath = path.join(dir, file);
      try {
        const raw = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
        const parsed = CityPackSchema.safeParse(raw);
        if (parsed.success) {
          registry[parsed.data.city.id] = summarizePackForRegistry(parsed.data);
          packFiles[parsed.data.city.id] = fullPath;
        }
      } catch {
        // Ignore malformed external pack
      }
    }
  }

  return { registry, packFiles };
}

export interface RiderAccount {
  riderId: string;
  name: string;
  phone: string;
  /** ISO 3166-1 alpha-2 country the rider registered in, for per-country usage and policy data. */
  countryCode: string;
  /** scrypt hash, hex. The password itself is never stored. */
  passwordHash: string;
  salt: string;
  profiles: string[];
  createdAtIso: string;
}

export interface PersistedApiState {
  cityPacks: Record<string, CityPack>;
  cityRegistry: Record<string, CityRegistryEntry>;
  packFiles: Record<string, string>;
  stopAudits: Record<string, Record<string, StopAccessibility>>;
  hazards: HazardReport[];
  extraAccessibleTrips: number;
  vouchers: Voucher[];
  voucherLedger: VoucherLedgerEntry[];
  registeredDrivers: RegisteredDriver[];
  riders: RiderAccount[];
  registeredCountries: GovernanceCountry[];
  adminUsers: GovernanceAdminUser[];
  subdivisions: GovernanceSubdivision[];
  /** Cities created through the governance portal; rebuilt into packs on load. */
  registeredCities: GovernanceCity[];
  /** cityId -> subdivisionId placement for every city (imported or created). */
  citySubdivisions: Record<string, string>;
  vehicles: RegisteredVehicle[];
}

export interface OperationalStateSnapshot {
  stopAudits?: Record<string, Record<string, StopAccessibility>>;
  hazards?: HazardReport[];
  extraAccessibleTrips?: number;
  vouchers?: Voucher[];
  voucherLedger?: VoucherLedgerEntry[];
  registeredDrivers?: RegisteredDriver[];
  riders?: RiderAccount[];
  registeredCountries?: GovernanceCountry[];
  adminUsers?: GovernanceAdminUser[];
  subdivisions?: GovernanceSubdivision[];
  registeredCities?: GovernanceCity[];
  citySubdivisions?: Record<string, string>;
  vehicles?: RegisteredVehicle[];
}

const SEED_ISO = '2026-12-01T00:00:00.000Z';

const DEFAULT_GOVERNANCE_COUNTRIES: GovernanceCountry[] = [
  {
    countryCode: 'ET',
    subdivisionLabel: 'Region',
    countryName: 'Ethiopia',
    currency: 'ETB',
    distanceUnit: 'km',
    authorityName: 'Ethiopia Ministry of Transport & Logistics',
    status: 'active',
    registeredAtIso: SEED_ISO,
  },
  {
    countryCode: 'RW',
    subdivisionLabel: 'Province',
    countryName: 'Rwanda',
    currency: 'RWF',
    distanceUnit: 'km',
    authorityName: 'Rwanda Utilities Regulatory Authority (RURA)',
    status: 'active',
    registeredAtIso: SEED_ISO,
  },
  {
    countryCode: 'FI',
    subdivisionLabel: 'Region',
    countryName: 'Finland',
    currency: 'EUR',
    distanceUnit: 'km',
    authorityName: 'Finnish Transport and Communications Agency (Traficom)',
    status: 'active',
    registeredAtIso: SEED_ISO,
  },
  {
    countryCode: 'US',
    subdivisionLabel: 'State',
    countryName: 'United States',
    currency: 'USD',
    distanceUnit: 'miles',
    authorityName: 'U.S. Department of Transportation (FTA)',
    status: 'active',
    registeredAtIso: SEED_ISO,
  },
];

const DEFAULT_GOVERNANCE_ADMINS: GovernanceAdminUser[] = [
  {
    userId: 'UN-SUPER-01',
    name: 'Global Inclusive Mobility Oversight',
    organization: 'United Nations Transport Accessibility Secretariat',
    role: 'super_admin',
    pin: '9999',
    allowedCountryCodes: [],
    allowedCityIds: [],
    allowedSubdivisionIds: [],
    active: true,
    createdAtIso: SEED_ISO,
  },
  {
    userId: 'ET-ADMIN-01',
    name: 'Ethiopia National Transit Admin',
    organization: 'Ethiopia Ministry of Transport & Logistics',
    role: 'country_admin',
    pin: '4321',
    allowedCountryCodes: ['ET'],
    allowedCityIds: [],
    allowedSubdivisionIds: [],
    active: true,
    createdAtIso: SEED_ISO,
  },
  {
    userId: 'US-ADMIN-01',
    name: 'US National Transit Admin',
    organization: 'U.S. Department of Transportation (FTA)',
    role: 'country_admin',
    pin: '4321',
    allowedCountryCodes: ['US'],
    allowedCityIds: [],
    allowedSubdivisionIds: [],
    active: true,
    createdAtIso: SEED_ISO,
  },
  {
    userId: 'FI-ADMIN-01',
    name: 'Finland National Transit Admin',
    organization: 'Finnish Transport Agency (Traficom)',
    role: 'country_admin',
    pin: '4321',
    allowedCountryCodes: ['FI'],
    allowedCityIds: [],
    allowedSubdivisionIds: [],
    active: true,
    createdAtIso: SEED_ISO,
  },
  {
    userId: 'ADDIS-OP-01',
    name: 'Addis Ababa Central Spine Operator',
    organization: 'Addis Ababa Transport Bureau',
    role: 'city_operator',
    pin: '4321',
    allowedCountryCodes: ['ET'],
    allowedCityIds: ['addis-piassa-corridor', 'addis-central-spine'],
    allowedSubdivisionIds: [],
    active: true,
    createdAtIso: SEED_ISO,
  },
  {
    userId: 'ET-AA-ADMIN-01',
    name: 'Addis Ababa Regional Transport Admin',
    organization: 'Addis Ababa City Administration Transport Bureau',
    role: 'region_admin',
    pin: '4321',
    allowedCountryCodes: ['ET'],
    allowedCityIds: [],
    allowedSubdivisionIds: ['ET-AA'],
    active: true,
    createdAtIso: SEED_ISO,
  },
  {
    userId: 'US-OR-ADMIN-01',
    name: 'Oregon State Transit Admin',
    organization: 'Oregon Department of Transportation (Public Transportation Division)',
    role: 'region_admin',
    pin: '4321',
    allowedCountryCodes: ['US'],
    allowedCityIds: [],
    allowedSubdivisionIds: ['US-OR'],
    active: true,
    createdAtIso: SEED_ISO,
  },
  {
    userId: 'ET-OPD-01',
    name: 'Addis Ababa Accessibility Auditor',
    organization: 'Organisation of Persons with Disabilities (demo auditor)',
    role: 'opd_auditor',
    pin: '4321',
    allowedCountryCodes: ['ET'],
    allowedCityIds: ['addis-piassa-corridor', 'metro-corridor'],
    allowedSubdivisionIds: [],
    active: true,
    createdAtIso: SEED_ISO,
  },
];

const DEFAULT_SUBDIVISIONS: GovernanceSubdivision[] = [
  { subdivisionId: 'ET-AA', countryCode: 'ET', name: 'Addis Ababa', status: 'active', createdAtIso: SEED_ISO },
  { subdivisionId: 'ET-OR', countryCode: 'ET', name: 'Oromia', status: 'active', createdAtIso: SEED_ISO },
  { subdivisionId: 'ET-AM', countryCode: 'ET', name: 'Amhara', status: 'active', createdAtIso: SEED_ISO },
  { subdivisionId: 'US-OR', countryCode: 'US', name: 'Oregon', status: 'active', createdAtIso: SEED_ISO },
  { subdivisionId: 'US-WA', countryCode: 'US', name: 'Washington', status: 'active', createdAtIso: SEED_ISO },
  { subdivisionId: 'FI-18', countryCode: 'FI', name: 'Uusimaa', status: 'active', createdAtIso: SEED_ISO },
  { subdivisionId: 'FI-11', countryCode: 'FI', name: 'Pirkanmaa', status: 'active', createdAtIso: SEED_ISO },
  { subdivisionId: 'RW-01', countryCode: 'RW', name: 'Kigali City', status: 'active', createdAtIso: SEED_ISO },
];

const DEFAULT_CITY_SUBDIVISIONS: Record<string, string> = {
  'addis-piassa-corridor': 'ET-AA',
  'addis-central-spine': 'ET-AA',
  'metro-corridor': 'ET-AA',
  'regional-hub': 'ET-OR',
  'portland-transit-mall': 'US-OR',
  'helsinki-central': 'FI-18',
  'kigali-green-corridor': 'RW-01',
  'kigali-dry-gtfs': 'RW-01',
};

const STEP_FREE_BUS = {
  wheelchairRamp: true,
  lowFloor: true,
  audioAnnouncements: true,
  visualDisplay: true,
  prioritySeatingAvailable: true,
};

/**
 * Demo fleet: one OPD-verified step-free bus, one undeclared minibus, so the
 * wheelchair flow can show both "verified ramp" and "not accessible" cases.
 */
const DEFAULT_VEHICLES: RegisteredVehicle[] = [
  {
    vehicleId: 'VEH-ET-AA-001',
    plate: 'AA-3-10421',
    countryCode: 'ET',
    subdivisionId: 'ET-AA',
    cityId: 'addis-piassa-corridor',
    operatorName: 'Anbessa City Bus (demo)',
    capacity: 90,
    accessibility: STEP_FREE_BUS,
    verification: {
      verifiedBy: 'ET-OPD-01',
      verifiedAtIso: SEED_ISO,
      note: 'Ramp deployed and measured on site (demo seed).',
    },
    active: true,
    createdAtIso: SEED_ISO,
  },
  {
    vehicleId: 'VEH-ET-AA-002',
    plate: 'AA-3-20877',
    countryCode: 'ET',
    subdivisionId: 'ET-AA',
    cityId: 'addis-piassa-corridor',
    operatorName: 'Sheger Bus (demo)',
    capacity: 60,
    accessibility: {
      wheelchairRamp: false,
      lowFloor: false,
      audioAnnouncements: false,
      visualDisplay: true,
      prioritySeatingAvailable: true,
    },
    active: true,
    createdAtIso: SEED_ISO,
  },
  {
    vehicleId: 'VEH-US-OR-001',
    plate: 'OR-TRM-4410',
    countryCode: 'US',
    subdivisionId: 'US-OR',
    cityId: 'portland-transit-mall',
    operatorName: 'Portland Transit (demo)',
    capacity: 70,
    accessibility: STEP_FREE_BUS,
    verification: { verifiedBy: 'UN-SUPER-01', verifiedAtIso: SEED_ISO },
    active: true,
    createdAtIso: SEED_ISO,
  },
  {
    vehicleId: 'VEH-RW-01-001',
    plate: 'RAD-512-K',
    countryCode: 'RW',
    subdivisionId: 'RW-01',
    cityId: 'kigali-green-corridor',
    operatorName: 'Kigali Bus Services (demo)',
    capacity: 70,
    accessibility: STEP_FREE_BUS,
    active: true,
    createdAtIso: SEED_ISO,
  },
];

/** Stable, pre-registered drivers used by `pnpm demo:replay`. PINs are demo-only. */
export const DEMO_REPLAY_DRIVERS: Record<string, string> = {
  'addis-piassa-corridor': 'DEMO-ADDIS-01',
  'portland-transit-mall': 'DEMO-PDX-01',
  'kigali-green-corridor': 'DEMO-KGL-01',
};

const DEFAULT_DRIVERS: RegisteredDriver[] = [
  {
    driverId: 'DEMO-ADDIS-01',
    name: 'Demo Driver (Addis)',
    vehiclePlate: 'AA-3-10421',
    cityId: 'addis-piassa-corridor',
    countryCode: 'ET',
    subdivisionId: 'ET-AA',
    assignedVehicleId: 'VEH-ET-AA-001',
    pin: '1234',
    active: true,
    createdAtIso: SEED_ISO,
  },
  {
    driverId: 'DEMO-PDX-01',
    name: 'Demo Driver (Portland)',
    vehiclePlate: 'OR-TRM-4410',
    cityId: 'portland-transit-mall',
    countryCode: 'US',
    subdivisionId: 'US-OR',
    assignedVehicleId: 'VEH-US-OR-001',
    pin: '1234',
    active: true,
    createdAtIso: SEED_ISO,
  },
  {
    driverId: 'DEMO-KGL-01',
    name: 'Demo Driver (Kigali)',
    vehiclePlate: 'RAD-512-K',
    cityId: 'kigali-green-corridor',
    countryCode: 'RW',
    subdivisionId: 'RW-01',
    assignedVehicleId: 'VEH-RW-01-001',
    pin: '1234',
    active: true,
    createdAtIso: SEED_ISO,
  },
];

/** Adds seed records whose key is missing, never overwriting persisted ones. */
function mergeMissingById<T>(persisted: T[] | undefined, defaults: T[], key: (item: T) => string): T[] {
  const list = persisted ? [...persisted] : [];
  const seen = new Set(list.map((x) => key(x).toLowerCase()));
  for (const d of defaults) {
    if (!seen.has(key(d).toLowerCase())) list.push(structuredClone(d));
  }
  return list;
}

/** Applies subdivision placement onto registry entries and loaded packs. */
export function applyCityPlacement(state: PersistedApiState, cityId: string): void {
  const subdivisionId = state.citySubdivisions[cityId];
  const entry = state.cityRegistry[cityId];
  if (entry) {
    if (subdivisionId) entry.subdivisionId = subdivisionId;
    else delete entry.subdivisionId;
  }
  const pack = state.cityPacks[cityId];
  if (pack) {
    if (subdivisionId) pack.city.subdivisionId = subdivisionId;
    if (!pack.city.countryCode && entry?.countryCode) pack.city.countryCode = entry.countryCode;
  }
}

function applyStopAuditsToPack(
  pack: CityPack,
  auditsByStop: Record<string, StopAccessibility> | undefined,
): void {
  if (!auditsByStop) return;
  for (const stop of pack.stops) {
    if (auditsByStop[stop.id]) {
      stop.accessibility = { ...stop.accessibility, ...auditsByStop[stop.id] };
    }
  }
}

/**
 * Lazily retrieves (and caches) a CityPack by ID from memory or `packFiles`.
 */
export function getCityPack(state: PersistedApiState, cityId: string): CityPack | undefined {
  if (state.cityPacks[cityId]) {
    return state.cityPacks[cityId];
  }
  const filePath = state.packFiles[cityId];
  if (!filePath || !fs.existsSync(filePath)) return undefined;
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const parsed = CityPackSchema.safeParse(raw);
    if (!parsed.success) return undefined;
    applyStopAuditsToPack(parsed.data, state.stopAudits[cityId]);
    state.cityPacks[cityId] = parsed.data;
    applyCityPlacement(state, cityId);
    return parsed.data;
  } catch {
    return undefined;
  }
}

export function loadApiState(filePath?: string, snapshot?: OperationalStateSnapshot): PersistedApiState {
  const basePacks = structuredClone(SAMPLE_CITY_PACKS);
  const { registry, packFiles } = indexExternalPacks();
  for (const pack of Object.values(basePacks)) {
    const cc = registry[pack.city.id]?.countryCode;
    if (cc && !pack.city.countryCode) pack.city.countryCode = cc;
  }

  let parsed: OperationalStateSnapshot | undefined = snapshot;
  if (!parsed && filePath && fs.existsSync(filePath)) {
    try {
      parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as OperationalStateSnapshot;
    } catch {
      // Corrupted file: fall back to seeded defaults
      parsed = undefined;
    }
  }

  const stopAudits = parsed?.stopAudits ?? {};
  for (const [cityId, pack] of Object.entries(basePacks)) {
    applyStopAuditsToPack(pack, stopAudits[cityId]);
  }

  const state: PersistedApiState = {
    cityPacks: basePacks,
    cityRegistry: registry,
    packFiles,
    stopAudits,
    hazards: parsed ? parsed.hazards ?? [] : Object.values(basePacks).flatMap((p) => p.hazards),
    extraAccessibleTrips: parsed?.extraAccessibleTrips ?? 0,
    vouchers: parsed?.vouchers ?? [],
    voucherLedger: parsed?.voucherLedger ?? [],
    registeredDrivers: mergeMissingById(parsed?.registeredDrivers, DEFAULT_DRIVERS, (d) => d.driverId),
    riders: (parsed?.riders ?? []).map((r) => ({ ...r, countryCode: r.countryCode ?? 'XX' })),
    registeredCountries: mergeMissingById(
      parsed?.registeredCountries,
      DEFAULT_GOVERNANCE_COUNTRIES,
      (c) => c.countryCode,
    ).map((c) => ({ ...c, subdivisionLabel: c.subdivisionLabel ?? 'Region' })),
    adminUsers: mergeMissingById(parsed?.adminUsers, DEFAULT_GOVERNANCE_ADMINS, (u) => u.userId).map(
      (u) => ({ ...u, allowedSubdivisionIds: u.allowedSubdivisionIds ?? [] }),
    ),
    subdivisions: mergeMissingById(parsed?.subdivisions, DEFAULT_SUBDIVISIONS, (d) => d.subdivisionId),
    registeredCities: parsed?.registeredCities ?? [],
    citySubdivisions: { ...DEFAULT_CITY_SUBDIVISIONS, ...(parsed?.citySubdivisions ?? {}) },
    vehicles: mergeMissingById(parsed?.vehicles, DEFAULT_VEHICLES, (v) => v.vehicleId),
  };

  // Deployments replace the published demo PINs: set IM_SEED_ADMIN_PIN / IM_SEED_DRIVER_PIN (4 to 8 digits).
  const adminPin = process.env.IM_SEED_ADMIN_PIN?.trim();
  if (adminPin && /^\d{4,8}$/.test(adminPin)) {
    const defaults = new Set(DEFAULT_GOVERNANCE_ADMINS.map((u) => u.pin));
    for (const u of state.adminUsers) if (defaults.has(u.pin)) u.pin = adminPin;
  }
  const driverPin = process.env.IM_SEED_DRIVER_PIN?.trim();
  if (driverPin && /^\d{4,8}$/.test(driverPin)) {
    const defaults = new Set(DEFAULT_DRIVERS.map((d) => d.pin));
    for (const d of state.registeredDrivers) if (defaults.has(d.pin)) d.pin = driverPin;
  }

  for (const cityId of Object.keys(state.cityRegistry)) {
    applyCityPlacement(state, cityId);
  }
  return state;
}

/**
 * Persists only mutable operational state (stop audits, hazards, trips, vouchers, ledger),
 * never rewriting or duplicating static CityPack transit datasets.
 */
export function atomicWriteFileSync(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  const fd = fs.openSync(tmpPath, 'w');
  try {
    fs.writeFileSync(fd, content, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, filePath);
}

export function saveApiState(
  state: PersistedApiState,
  filePath?: string,
  sink?: (snapshot: OperationalStateSnapshot) => void,
): void {
  if (!filePath && !sink) return;
  const operationalSnapshot: OperationalStateSnapshot = {
    stopAudits: state.stopAudits,
    hazards: state.hazards,
    extraAccessibleTrips: state.extraAccessibleTrips,
    vouchers: state.vouchers,
    voucherLedger: state.voucherLedger,
    registeredDrivers: state.registeredDrivers,
    riders: state.riders,
    registeredCountries: state.registeredCountries,
    adminUsers: state.adminUsers,
    subdivisions: state.subdivisions,
    registeredCities: state.registeredCities,
    citySubdivisions: state.citySubdivisions,
    vehicles: state.vehicles,
  };
  sink?.(operationalSnapshot);
  if (filePath) atomicWriteFileSync(filePath, JSON.stringify(operationalSnapshot, null, 2));
}
