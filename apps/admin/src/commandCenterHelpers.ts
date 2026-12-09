import type { CityPack, HazardReport } from '@inclusive-mobility/shared';

export function applyOptimisticHazardUpdate(
  pack: CityPack,
  hazardId: string,
  status: HazardReport['status'],
): CityPack {
  return {
    ...pack,
    hazards: pack.hazards.map((h) => (h.id === hazardId ? { ...h, status } : h)),
  };
}

export function resolveHazardMutationFailure(params: {
  previousPack: CityPack;
  hazardId: string;
  httpStatus?: number;
}): { pack: CityPack; conflictNotice: string } {
  const { previousPack, hazardId, httpStatus } = params;
  return {
    pack: previousPack,
    conflictNotice:
      httpStatus === 409
        ? `409 Conflict on hazard ${hazardId}: optimistic UI state rolled back.`
        : httpStatus !== undefined
          ? `Hazard update failed (${httpStatus}): rolled back.`
          : `Network error updating hazard ${hazardId}: rolled back.`,
  };
}

export function buildUssdSessionRequest(params: {
  cityId: string;
  sessionId: string;
  input: string;
}): { cityId: string; sessionId: string; input: string } {
  return {
    cityId: params.cityId,
    sessionId: params.sessionId,
    input: params.input.trim(),
  };
}
