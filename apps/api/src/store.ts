import fs from 'node:fs';
import path from 'node:path';
import {
  SAMPLE_CITY_PACKS,
  type CityPack,
  type HazardReport,
  type Voucher,
  type VoucherLedgerEntry,
} from '@inclusive-mobility/shared';

export interface PersistedApiState {
  cityPacks: Record<string, CityPack>;
  hazards: HazardReport[];
  extraAccessibleTrips: number;
  vouchers: Voucher[];
  voucherLedger: VoucherLedgerEntry[];
}

export function loadApiState(filePath?: string): PersistedApiState {
  if (filePath && fs.existsSync(filePath)) {
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedApiState>;
      return {
        cityPacks: parsed.cityPacks ?? structuredClone(SAMPLE_CITY_PACKS),
        hazards: parsed.hazards ?? [],
        extraAccessibleTrips: parsed.extraAccessibleTrips ?? 0,
        vouchers: parsed.vouchers ?? [],
        voucherLedger: parsed.voucherLedger ?? [],
      };
    } catch {
      // Fall back to defaults if file is corrupted
    }
  }

  const cityPacks = structuredClone(SAMPLE_CITY_PACKS);
  const hazards = Object.values(cityPacks).flatMap((p) => p.hazards);
  return {
    cityPacks,
    hazards,
    extraAccessibleTrips: 0,
    vouchers: [],
    voucherLedger: [],
  };
}

export function saveApiState(
  state: PersistedApiState,
  filePath?: string,
): void {
  if (!filePath) return;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
}
