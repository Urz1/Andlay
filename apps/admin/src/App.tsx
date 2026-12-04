import { useCallback, useEffect, useState } from 'react';
import {
  INITIAL_SDG_METRICS,
  SAMPLE_CITY_PACKS,
  type CityConfig,
  type CityPack,
  type EligibilityTier,
  type EtaEstimate,
  type HazardReport,
  type SdgImpactMetrics,
  type TransitStop,
  type Voucher,
  type VoucherLedgerEntry,
} from '@inclusive-mobility/shared';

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

const API_BASE =
  (import.meta as unknown as { env?: { VITE_API_URL?: string } }).env
    ?.VITE_API_URL ?? 'http://localhost:4000';

export function App() {
  const defaultCityId = Object.keys(SAMPLE_CITY_PACKS)[0] ?? 'addis-central-spine';
  const [availableCities, setAvailableCities] = useState<CityConfig[]>(() =>
    Object.values(SAMPLE_CITY_PACKS).map((p) => p.city),
  );
  const [cityId, setCityId] = useState<string>(defaultCityId);
  const [pack, setPack] = useState<CityPack>(
    SAMPLE_CITY_PACKS[defaultCityId],
  );
  const [stopSearch, setStopSearch] = useState<string>('');
  const [etas, setEtas] = useState<EtaEstimate[]>([]);
  const [metrics, setMetrics] = useState<SdgImpactMetrics>(INITIAL_SDG_METRICS);
  const [apiConnected, setApiConnected] = useState<boolean>(false);
  const [ussdOutput, setUssdOutput] = useState<string | null>(null);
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
  const adminHeaders = (): Record<string, string> => ({
    'Content-Type': 'application/json',
    ...(adminToken.trim() ? { 'x-admin-token': adminToken.trim() } : {}),
  });

  const testUssd = async () => {
    try {
      const res = await fetch(`${API_BASE}/v1/ussd`, {
        method: 'POST',
        headers: adminHeaders(),
        body: JSON.stringify({ cityId }),
      });
      if (res.ok) {
        const body = (await res.json()) as { ussdResponse: string };
        setUssdOutput(body.ussdResponse);
      }
    } catch {
      setUssdOutput('Offline: USSD service unavailable');
    }
  };

  const loadData = useCallback(async (selectedCityId: string) => {
    try {
      const [citiesRes, packRes, sdgRes, etaRes, voucherRes] = await Promise.all([
        fetch(`${API_BASE}/v1/cities`),
        fetch(`${API_BASE}/v1/cities/${selectedCityId}/pack`),
        fetch(`${API_BASE}/v1/sdg/metrics`),
        fetch(`${API_BASE}/v1/cities/${selectedCityId}/eta`),
        fetch(`${API_BASE}/v1/vouchers`),
      ]);
      if (citiesRes.ok) {
        setAvailableCities((await citiesRes.json()) as CityConfig[]);
      }
      if (packRes.ok && sdgRes.ok) {
        setPack((await packRes.json()) as CityPack);
        setMetrics((await sdgRes.json()) as SdgImpactMetrics);
        if (etaRes.ok) {
          const etaBody = (await etaRes.json()) as { etas: EtaEstimate[] };
          setEtas(etaBody.etas);
        }
        if (voucherRes.ok) {
          setVoucherState((await voucherRes.json()) as VoucherDashboardState);
        }
        setApiConnected(true);
        return;
      }
    } catch {
      // Fallback to bundled sample pack when API is offline
    }
    setPack(
      SAMPLE_CITY_PACKS[selectedCityId] ??
        SAMPLE_CITY_PACKS['addis-piassa-corridor'],
    );
    setEtas([]);
    setApiConnected(false);
  }, []);

  useEffect(() => {
    void loadData(cityId);
  }, [cityId, loadData]);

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
    try {
      const res = await fetch(`${API_BASE}/v1/cities/${cityId}/stops/${stopId}`, {
        method: 'PATCH',
        headers: adminHeaders(),
        body: JSON.stringify({ wheelchairBoarding: next, opdVerified: true }),
      });
      if (res.ok) {
        await loadData(cityId);
      }
    } catch {
      // Offline mode
    }
  };

  const toggleCurbRamp = async (stopId: string, current: boolean) => {
    try {
      const res = await fetch(`${API_BASE}/v1/cities/${cityId}/stops/${stopId}`, {
        method: 'PATCH',
        headers: adminHeaders(),
        body: JSON.stringify({ curbRampSlopeOk: !current, opdVerified: true }),
      });
      if (res.ok) {
        await loadData(cityId);
      }
    } catch {
      // Offline mode
    }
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
    try {
      const res = await fetch(`${API_BASE}/v1/cities/${cityId}/stops/${stopId}`, {
        method: 'PATCH',
        headers: adminHeaders(),
        body: JSON.stringify({ tactilePavingStatus: next, opdVerified: true }),
      });
      if (res.ok) {
        await loadData(cityId);
      }
    } catch {
      // Offline mode
    }
  };

  const updateHazardStatus = async (
    hazardId: string,
    status: HazardReport['status'],
  ) => {
    const previousPack = pack;
    if (previousPack) {
      setPack({
        ...previousPack,
        hazards: previousPack.hazards.map((h) =>
          h.id === hazardId ? { ...h, status } : h,
        ),
      });
    }
    try {
      const res = await fetch(`${API_BASE}/v1/hazards/${hazardId}`, {
        method: 'PATCH',
        headers: adminHeaders(),
        body: JSON.stringify({ status }),
      });
      if (res.ok) {
        await loadData(cityId);
      } else if (previousPack) {
        setPack(previousPack);
      }
    } catch {
      if (previousPack) {
        setPack(previousPack);
      }
    }
  };

  const issueVoucher = async () => {
    const amountEtb = Number(amountInput);
    if (!riderIdInput.trim() || !Number.isFinite(amountEtb) || amountEtb <= 0) return;
    try {
      const res = await fetch(`${API_BASE}/v1/vouchers/issue`, {
        method: 'POST',
        headers: adminHeaders(),
        body: JSON.stringify({
          cityId,
          riderId: riderIdInput.trim(),
          tier: tierInput,
          currency: pack.city.currency,
          amount: amountEtb,
          amountEtb,
        }),
      });
      if (res.ok) {
        await loadData(cityId);
      }
    } catch {
      // Offline mode
    }
  };

  const redeemSampleTrip = async (riderId: string) => {
    const sampleFare = pack.routes[0]?.fareEstimateLocal ?? 0;
    try {
      const res = await fetch(`${API_BASE}/v1/vouchers/redeem`, {
        method: 'POST',
        headers: adminHeaders(),
        body: JSON.stringify({ riderId, baseFare: sampleFare, baseFareEtb: sampleFare }),
      });
      if (res.ok) {
        await loadData(cityId);
      }
    } catch {
      // Offline mode
    }
  };

  return (
    <main style={{ fontFamily: 'Inter, system-ui, -apple-system, sans-serif', maxWidth: 1020, margin: '0 auto', padding: 24, color: '#111827' }}>
      <h1>Inclusive Mobility — OPD Audit &amp; SDG Impact Portal</h1>
      {pack.city.demo && (
        <div
          role="alert"
          style={{
            background: '#fef3c7',
            border: '1px solid #f59e0b',
            color: '#92400e',
            padding: '10px 14px',
            borderRadius: 8,
            fontWeight: 700,
            marginBottom: 16,
          }}
        >
          Demo data active — {pack.city.name} uses simulated sample routes, stops, and ETAs.
        </div>
      )}
      <p>
        Multi-city GTFS + Accessibility management aligned with UN SDGs 4, 5, 8, 9, 10, and 11.{' '}
        <strong>({apiConnected ? 'Live API Connected' : 'Offline Sample Mode'})</strong>
      </p>
      {pack.serviceValidity &&
        (pack.serviceValidity.status === 'historical' || pack.serviceValidity.status === 'partial') && (
          <div
            role="alert"
            style={{
              background: '#FEE2E2',
              border: '1px solid #DC2626',
              color: '#991B1B',
              padding: '10px 14px',
              borderRadius: 8,
              fontWeight: 700,
              marginBottom: 16,
            }}
          >
            Historical GTFS Service Calendar ({pack.serviceValidity.status}) — valid{' '}
            {pack.serviceValidity.earliestStartDate ?? '?'} to {pack.serviceValidity.latestEndDate ?? '?'}; do
            not present as current live schedules.
          </div>
        )}
      {pack.city.attribution && (
        <p style={{ fontSize: 12, color: '#475569', marginTop: -8 }}>
          Data attribution: {pack.city.attribution} · Currency: <strong>{pack.city.currency}</strong> · Pack:{' '}
          <code>{pack.city.packVersion ?? pack.generatedAtIso}</code>
          {pack.sourceProvenance ? ` · Source: ${pack.sourceProvenance.source}` : ''}
        </p>
      )}

      <section aria-label="Network Data Quality and Coverage" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 16 }}>
        <div style={{ padding: 12, border: '1px solid #cbd5e1', borderRadius: 8, background: '#f8fafc' }}>
          <strong>Operators / Agencies</strong>
          <div>
            {Array.from(
              new Set(
                (pack.agencies && pack.agencies.length > 0
                  ? pack.agencies.map((a) => a.name)
                  : pack.routes.map((r) => r.operator)),
              ),
            ).join(', ') || 'None'}
          </div>
          <div style={{ fontSize: 12, color: '#475569' }}>
            Calendar: {pack.serviceValidity?.status ?? 'unknown'}
          </div>
        </div>
        <div style={{ padding: 12, border: '1px solid #cbd5e1', borderRadius: 8, background: '#f8fafc' }}>
          <strong>Stops &amp; Coordinates</strong>
          <div>
            {pack.stops.filter((s) => s.lat !== null && s.lon !== null).length} / {pack.stops.length} geo-located
          </div>
          <div style={{ fontSize: 12, color: '#475569' }}>
            {pack.stops.filter((s) => s.accessibility.opdVerified).length} OPD-verified
          </div>
        </div>
        <div style={{ padding: 12, border: '1px solid #cbd5e1', borderRadius: 8, background: '#f8fafc' }}>
          <strong>Routes &amp; Patterns</strong>
          <div>{pack.routes.length} routes</div>
          <div style={{ fontSize: 12, color: '#475569' }}>
            {pack.routes.reduce((sum, r) => sum + (r.patterns?.length ?? 1), 0)} directional patterns
          </div>
        </div>
        <div style={{ padding: 12, border: '1px solid #cbd5e1', borderRadius: 8, background: '#f8fafc' }}>
          <strong>Transfer Candidates</strong>
          <div>{pack.transfers?.length ?? 0} links</div>
          <div style={{ fontSize: 12, color: '#475569' }}>Walking transfers marked unaudited</div>
        </div>
        <div style={{ padding: 12, border: '1px solid #cbd5e1', borderRadius: 8, background: '#f8fafc' }}>
          <strong>Last-Mile / Underserved</strong>
          <div>{pack.lastMileServices?.length ?? 0} feeder service(s)</div>
          <div style={{ fontSize: 12, color: '#475569' }}>
            {(pack.lastMileServices ?? []).map((s) => s.coverageAreaName).join(', ') || 'None configured'}
          </div>
        </div>
      </section>

      <section aria-label="SDG Impact Summary" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 24 }}>
        <div style={{ padding: 14, border: '1px solid #cbd5e1', borderRadius: 8 }}>
          <strong>SDG 11.2 Accessible Stops</strong>
          <div>{metrics.sdg11VerifiedAccessibleStopsPct}% verified</div>
        </div>
        <div style={{ padding: 14, border: '1px solid #cbd5e1', borderRadius: 8 }}>
          <strong>SDG 11 Accessible Trips</strong>
          <div>{metrics.sdg11AccessibleTripsCompleted.toLocaleString()}</div>
        </div>
        <div style={{ padding: 14, border: '1px solid #cbd5e1', borderRadius: 8 }}>
          <strong>SDG 4 Student Vouchers</strong>
          <div>{metrics.sdg4StudentVoucherTrips.toLocaleString()} trips</div>
        </div>
        <div style={{ padding: 14, border: '1px solid #cbd5e1', borderRadius: 8 }}>
          <strong>SDG 9 Hazards Resolved</strong>
          <div>
            {metrics.sdg9HazardsResolved} / {metrics.sdg9HazardsReported}
          </div>
        </div>
        <div style={{ padding: 14, border: '1px solid #cbd5e1', borderRadius: 8 }}>
          <strong>SDG 5 Safety-Rated Stops</strong>
          <div>{metrics.sdg5SafetyRatedStopsPct}% rated</div>
        </div>
        <div style={{ padding: 14, border: '1px solid #cbd5e1', borderRadius: 8 }}>
          <strong>SDG 10 Active Profiles</strong>
          <div style={{ fontSize: 13 }}>
            Voice: {metrics.sdg10ActiveUsersByProfile.voice_first} · Visual:{' '}
            {metrics.sdg10ActiveUsersByProfile.visual_haptic} · Step-Free:{' '}
            {metrics.sdg10ActiveUsersByProfile.step_free}
          </div>
        </div>
      </section>

      <label htmlFor="city-select" style={{ fontWeight: 600 }}>
        Select City Pack:{' '}
      </label>
      <select
        id="city-select"
        value={cityId}
        onChange={(e) => setCityId(e.target.value)}
        style={{ padding: 6, marginBottom: 16, marginRight: 12 }}
      >
        {availableCities.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name} ({c.country} · {c.currency})
          </option>
        ))}
      </select>
      <button
        type="button"
        onClick={() => void loadData(cityId)}
        style={{ padding: '6px 12px', marginRight: 8 }}
      >
        Refresh Live Data
      </button>
      <label htmlFor="admin-token-input" style={{ fontSize: 13, marginLeft: 8, marginRight: 6 }}>
        Admin Token:
      </label>
      <input
        id="admin-token-input"
        type="password"
        value={adminToken}
        onChange={(e) => setAdminToken(e.target.value)}
        placeholder="Optional IM_ADMIN_TOKEN"
        style={{ padding: '5px 8px', width: 170, marginRight: 8 }}
      />
      <button
        type="button"
        disabled={!apiConnected}
        onClick={() => void testUssd()}
        style={{ padding: '6px 12px' }}
      >
        Test Feature-Phone USSD
      </button>
      {ussdOutput && (
        <pre
          style={{
            background: '#0f172a',
            color: '#f8fafc',
            padding: 12,
            borderRadius: 8,
            marginBottom: 16,
          }}
        >
          {ussdOutput}
        </pre>
      )}

      <h2>Audited Transit Stops ({pack.stops.length})</h2>
      <div style={{ marginBottom: 12, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <input
          aria-label="Filter stops by name"
          value={stopSearch}
          onChange={(e) => setStopSearch(e.target.value)}
          placeholder="Search stops by name..."
          style={{ padding: '6px 10px', minWidth: 280 }}
        />
        <span style={{ fontSize: 13, color: '#475569' }}>
          Showing up to 25 matching stops
        </span>
      </div>
      <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', marginBottom: 24 }}>
        <thead>
          <tr style={{ borderBottom: '2px solid #0f172a' }}>
            <th style={{ padding: 8 }}>Stop</th>
            <th style={{ padding: 8 }}>Wheelchair</th>
            <th style={{ padding: 8 }}>Curb Ramp</th>
            <th style={{ padding: 8 }}>Tactile Paving</th>
            <th style={{ padding: 8 }}>Safety</th>
            <th style={{ padding: 8 }}>Provenance &amp; Audited</th>
            <th style={{ padding: 8 }}>OPD Action</th>
          </tr>
        </thead>
        <tbody>
          {pack.stops
            .filter((s) =>
              !stopSearch.trim() ||
              s.name.toLowerCase().includes(stopSearch.trim().toLowerCase()),
            )
            .slice(0, 25)
            .map((stop) => {
            const prov = stop.accessibility.provenance?.wheelchairBoarding ??
              stop.accessibility.provenance?.coordinates;
            const isAudited = Boolean(prov?.audited ?? stop.accessibility.opdVerified);
            const curbText =
              stop.accessibility.curbRampSlopeOk === 'unaudited'
                ? 'unaudited'
                : stop.accessibility.curbRampSlopeOk
                  ? 'OK'
                  : 'Needs Fix';
            return (
              <tr key={stop.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={{ padding: 8 }}>{stop.name}</td>
                <td style={{ padding: 8 }}>{stop.accessibility.wheelchairBoarding}</td>
                <td style={{ padding: 8 }}>{curbText}</td>
                <td style={{ padding: 8 }}>{stop.accessibility.tactilePavingStatus}</td>
                <td style={{ padding: 8 }}>
                  {stop.accessibility.safetyRating === 'unaudited'
                    ? 'unaudited'
                    : `${stop.accessibility.safetyRating} / 5`}
                </td>
                <td style={{ padding: 8, fontSize: 12 }}>
                  <strong>{isAudited ? 'Audited' : 'Unaudited'}</strong>
                  <div>
                    {prov
                      ? `${prov.source} (${prov.date}, ${prov.confidence})`
                      : `${stop.dataSource ?? 'unknown'}`}
                  </div>
                </td>
                <td style={{ padding: 8 }}>
                  <button
                    type="button"
                    disabled={!apiConnected}
                    onClick={() =>
                      void toggleCurbRamp(
                        stop.id,
                        stop.accessibility.curbRampSlopeOk === true,
                      )
                    }
                    style={{ marginRight: 6 }}
                  >
                    Toggle Curb Ramp
                  </button>
                  <button
                    type="button"
                    disabled={!apiConnected}
                    onClick={() =>
                      void cycleTactilePaving(stop.id, stop.accessibility.tactilePavingStatus)
                    }
                    style={{ marginRight: 6 }}
                  >
                    Cycle Tactile
                  </button>
                  <button
                    type="button"
                    disabled={!apiConnected}
                    onClick={() =>
                      void cycleWheelchairBoarding(stop.id, stop.accessibility.wheelchairBoarding)
                    }
                  >
                    Cycle Wheelchair
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <h2>Transit Routes &amp; Live ETAs ({pack.routes.length})</h2>
      <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', marginBottom: 24 }}>
        <thead>
          <tr style={{ borderBottom: '2px solid #0f172a' }}>
            <th style={{ padding: 8 }}>Code</th>
            <th style={{ padding: 8 }}>Route</th>
            <th style={{ padding: 8 }}>Mode</th>
            <th style={{ padding: 8 }}>Directions</th>
            <th style={{ padding: 8 }}>Floor</th>
            <th style={{ padding: 8 }}>Audio Alerts</th>
            <th style={{ padding: 8 }}>Live ETA</th>
          </tr>
        </thead>
        <tbody>
          {pack.routes.slice(0, 25).map((route) => {
            const eta = etas.find((e) => e.routeId === route.id);
            return (
              <tr key={route.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={{ padding: 8, fontWeight: 700 }}>{route.code}</td>
                <td style={{ padding: 8 }}>{route.name}</td>
                <td style={{ padding: 8 }}>{route.mode}</td>
                <td style={{ padding: 8 }}>{route.patterns?.length ?? 1}</td>
                <td style={{ padding: 8 }}>{route.vehicleAccessibility.floorType}</td>
                <td style={{ padding: 8 }}>
                  {route.vehicleAccessibility.audioStopAnnouncements ? 'Yes' : 'App-assisted'}
                </td>
                <td style={{ padding: 8 }}>
                  {eta ? `${eta.minutesAway} min (${eta.confidence})` : `${route.headwayMinutes}m headway`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <h2>Reported Accessibility Hazards ({pack.hazards.length})</h2>
      {pack.hazards.map((hazard) => (
        <div key={hazard.id} style={{ padding: 12, border: '1px solid #e2e8f0', borderRadius: 8, marginBottom: 8 }}>
          <strong>{hazard.category.replace('_', ' ')}</strong> — {hazard.status}
          <p style={{ margin: '4px 0 8px' }}>{hazard.description}</p>
          <button
            type="button"
            disabled={!apiConnected}
            onClick={() => void updateHazardStatus(hazard.id, 'opd_verified')}
            style={{ marginRight: 8 }}
          >
            Verify (OPD)
          </button>
          <button
            type="button"
            disabled={!apiConnected}
            onClick={() => void updateHazardStatus(hazard.id, 'resolved')}
          >
            Mark Resolved
          </button>
        </div>
      ))}

      <h2>Simulated Payments &amp; Voucher Ledger (Simulated payments)</h2>
      <p style={{ fontSize: 13, color: '#475569' }}>
        <strong>Simulated payments:</strong> Uses <code>SimulatedProvider</code> only (no live Telebirr or bank transfers). Concession rates and monthly caps are ASSUMPTION values.
      </p>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        <div style={{ padding: 12, border: '1px solid #cbd5e1', borderRadius: 8 }}>
          <strong>Subsidy Cost / Trip</strong>
          <div>{voucherState.metrics.subsidyCostPerTripEtb} {pack.city.currency}</div>
        </div>
        <div style={{ padding: 12, border: '1px solid #cbd5e1', borderRadius: 8 }}>
          <strong>Subsidy Cost / Rider / Month</strong>
          <div>{voucherState.metrics.subsidyCostPerRiderPerMonthEtb} {pack.city.currency}</div>
        </div>
        <div style={{ padding: 12, border: '1px solid #cbd5e1', borderRadius: 8 }}>
          <strong>Total Redeemed Trips</strong>
          <div>{voucherState.metrics.totalRedeemedTrips}</div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
        <input
          aria-label="Rider ID"
          value={riderIdInput}
          onChange={(e) => setRiderIdInput(e.target.value)}
          placeholder="Rider ID"
          style={{ padding: 6 }}
        />
        <select
          aria-label="Eligibility Tier"
          value={tierInput}
          onChange={(e) => setTierInput(e.target.value as EligibilityTier)}
          style={{ padding: 6 }}
        >
          <option value="person_with_disability">person_with_disability (75% ASSUMPTION)</option>
          <option value="student">student (50% ASSUMPTION)</option>
          <option value="caregiver_companion">caregiver_companion (100% ASSUMPTION)</option>
        </select>
        <input
          aria-label={`Voucher Amount ${pack.city.currency}`}
          value={amountInput}
          onChange={(e) => setAmountInput(e.target.value)}
          placeholder={pack.city.currency}
          style={{ padding: 6, width: 90 }}
        />
        <button
          type="button"
          disabled={!apiConnected}
          onClick={() => void issueVoucher()}
          style={{ padding: '6px 12px' }}
        >
          Issue Simulated Voucher
        </button>
      </div>

      {voucherState.vouchers.length > 0 && (
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', marginBottom: 16 }}>
          <thead>
            <tr style={{ borderBottom: '2px solid #0f172a' }}>
              <th style={{ padding: 8 }}>Rider</th>
              <th style={{ padding: 8 }}>Tier</th>
              <th style={{ padding: 8 }}>Balance</th>
              <th style={{ padding: 8 }}>Monthly Cap Used</th>
              <th style={{ padding: 8 }}>Action</th>
            </tr>
          </thead>
          <tbody>
            {voucherState.vouchers.map((v) => (
              <tr key={v.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={{ padding: 8 }}>{v.riderId}</td>
                <td style={{ padding: 8 }}>{v.tier}</td>
                <td style={{ padding: 8 }}>{v.balanceEtb} {v.currency ?? pack.city.currency}</td>
                <td style={{ padding: 8 }}>
                  {v.subsidyUsedThisMonthEtb} / {v.monthlyCapEtb} {v.currency ?? pack.city.currency}
                </td>
                <td style={{ padding: 8 }}>
                  <button
                    type="button"
                    disabled={!apiConnected}
                    onClick={() => void redeemSampleTrip(v.riderId)}
                  >
                    Simulate 10 {v.currency ?? pack.city.currency} Trip
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h3>Ledger Entries ({voucherState.ledger.length})</h3>
      {voucherState.ledger.slice(0, 10).map((entry) => (
        <div key={entry.id} style={{ fontSize: 13, padding: '6px 0', borderBottom: '1px solid #f1f5f9' }}>
          [{entry.type}] {entry.riderId} ({entry.tier}) · Amount: {entry.amountEtb} {entry.currency ?? pack.city.currency} ·
          Subsidy: {entry.subsidyEtb} {entry.currency ?? pack.city.currency} · Rider paid: {entry.riderPaidEtb} {entry.currency ?? pack.city.currency} ·{' '}
          <em>{entry.provider}</em>
        </div>
      ))}
    </main>
  );
}
