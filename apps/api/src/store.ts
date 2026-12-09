import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CityPackSchema,
  SAMPLE_CITY_PACKS,
  type CityConfig,
  type CityPack,
  type GovernanceAdminUser,
  type GovernanceCountry,
  type HazardReport,
  type RegisteredDriver,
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
  return {
    ...p.city,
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
  registeredCountries: GovernanceCountry[];
  adminUsers: GovernanceAdminUser[];
}

interface OperationalStateSnapshot {
  stopAudits?: Record<string, Record<string, StopAccessibility>>;
  hazards?: HazardReport[];
  extraAccessibleTrips?: number;
  vouchers?: Voucher[];
  voucherLedger?: VoucherLedgerEntry[];
  registeredDrivers?: RegisteredDriver[];
  registeredCountries?: GovernanceCountry[];
  adminUsers?: GovernanceAdminUser[];
}

const DEFAULT_GOVERNANCE_COUNTRIES: GovernanceCountry[] = [
  {
    countryCode: 'ET',
    countryName: 'Ethiopia',
    currency: 'ETB',
    distanceUnit: 'km',
    authorityName: 'Ethiopia Ministry of Transport & Logistics',
    status: 'active',
    registeredAtIso: '2026-12-01T00:00:00.000Z',
  },
  {
    countryCode: 'RW',
    countryName: 'Rwanda',
    currency: 'RWF',
    distanceUnit: 'km',
    authorityName: 'Rwanda Utilities Regulatory Authority (RURA)',
    status: 'active',
    registeredAtIso: '2026-12-01T00:00:00.000Z',
  },
  {
    countryCode: 'FI',
    countryName: 'Finland',
    currency: 'EUR',
    distanceUnit: 'km',
    authorityName: 'Finnish Transport and Communications Agency (Traficom)',
    status: 'active',
    registeredAtIso: '2026-12-01T00:00:00.000Z',
  },
  {
    countryCode: 'US',
    countryName: 'United States',
    currency: 'USD',
    distanceUnit: 'miles',
    authorityName: 'U.S. Department of Transportation (FTA)',
    status: 'active',
    registeredAtIso: '2026-12-01T00:00:00.000Z',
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
    active: true,
    createdAtIso: '2026-12-01T00:00:00.000Z',
  },
  {
    userId: 'ET-ADMIN-01',
    name: 'Ethiopia National Transit Admin',
    organization: 'Ethiopia Ministry of Transport & Logistics',
    role: 'country_admin',
    pin: '4321',
    allowedCountryCodes: ['ET'],
    allowedCityIds: [],
    active: true,
    createdAtIso: '2026-12-01T00:00:00.000Z',
  },
  {
    userId: 'US-ADMIN-01',
    name: 'US National Transit Admin',
    organization: 'U.S. Department of Transportation (FTA)',
    role: 'country_admin',
    pin: '4321',
    allowedCountryCodes: ['US'],
    allowedCityIds: [],
    active: true,
    createdAtIso: '2026-12-01T00:00:00.000Z',
  },
  {
    userId: 'FI-ADMIN-01',
    name: 'Finland National Transit Admin',
    organization: 'Finnish Transport Agency (Traficom)',
    role: 'country_admin',
    pin: '4321',
    allowedCountryCodes: ['FI'],
    allowedCityIds: [],
    active: true,
    createdAtIso: '2026-12-01T00:00:00.000Z',
  },
  {
    userId: 'ADDIS-OP-01',
    name: 'Addis Ababa Central Spine Operator',
    organization: 'Addis Ababa Transport Bureau',
    role: 'city_operator',
    pin: '4321',
    allowedCountryCodes: ['ET'],
    allowedCityIds: ['addis-central-spine'],
    active: true,
    createdAtIso: '2026-12-01T00:00:00.000Z',
  },
];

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
    return parsed.data;
  } catch {
    return undefined;
  }
}

export function loadApiState(filePath?: string): PersistedApiState {
  const basePacks = structuredClone(SAMPLE_CITY_PACKS);
  const { registry, packFiles } = indexExternalPacks();

  if (filePath && fs.existsSync(filePath)) {
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw) as OperationalStateSnapshot;
      const stopAudits = parsed.stopAudits ?? {};

      for (const [cityId, pack] of Object.entries(basePacks)) {
        applyStopAuditsToPack(pack, stopAudits[cityId]);
      }

      return {
        cityPacks: basePacks,
        cityRegistry: registry,
        packFiles,
        stopAudits,
        hazards: parsed.hazards ?? [],
        extraAccessibleTrips: parsed.extraAccessibleTrips ?? 0,
        vouchers: parsed.vouchers ?? [],
        voucherLedger: parsed.voucherLedger ?? [],
        registeredDrivers: parsed.registeredDrivers ?? [],
        registeredCountries:
          parsed.registeredCountries && parsed.registeredCountries.length > 0
            ? parsed.registeredCountries
            : DEFAULT_GOVERNANCE_COUNTRIES,
        adminUsers:
          parsed.adminUsers && parsed.adminUsers.length > 0
            ? parsed.adminUsers
            : DEFAULT_GOVERNANCE_ADMINS,
      };
    } catch {
      // Fall back to defaults if file is corrupted
    }
  }

  const hazards = Object.values(basePacks).flatMap((p) => p.hazards);
  return {
    cityPacks: basePacks,
    cityRegistry: registry,
    packFiles,
    stopAudits: {},
    hazards,
    extraAccessibleTrips: 0,
    vouchers: [],
    voucherLedger: [],
    registeredDrivers: [],
    registeredCountries: DEFAULT_GOVERNANCE_COUNTRIES,
    adminUsers: DEFAULT_GOVERNANCE_ADMINS,
  };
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
): void {
  if (!filePath) return;
  const operationalSnapshot: OperationalStateSnapshot = {
    stopAudits: state.stopAudits,
    hazards: state.hazards,
    extraAccessibleTrips: state.extraAccessibleTrips,
    vouchers: state.vouchers,
    voucherLedger: state.voucherLedger,
    registeredDrivers: state.registeredDrivers,
    registeredCountries: state.registeredCountries,
    adminUsers: state.adminUsers,
  };
  atomicWriteFileSync(filePath, JSON.stringify(operationalSnapshot, null, 2));
}
