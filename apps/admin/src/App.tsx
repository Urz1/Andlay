import { useCallback, useEffect, useState } from 'react';
import {
  INITIAL_SDG_METRICS,
  SAMPLE_CITY_PACKS,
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
  const [cityId, setCityId] = useState<string>('addis-piassa-corridor');
  const [pack, setPack] = useState<CityPack>(
    SAMPLE_CITY_PACKS['addis-piassa-corridor'],
  );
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

  const testUssd = async () => {
    try {
      const res = await fetch(`${API_BASE}/v1/ussd`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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
      const [packRes, sdgRes, etaRes, voucherRes] = await Promise.all([
        fetch(`${API_BASE}/v1/cities/${selectedCityId}/pack`),
        fetch(`${API_BASE}/v1/sdg/metrics`),
        fetch(`${API_BASE}/v1/cities/${selectedCityId}/eta`),
        fetch(`${API_BASE}/v1/vouchers`),
      ]);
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

  const toggleCurbRamp = async (stopId: string, current: boolean) => {
    try {
      const res = await fetch(`${API_BASE}/v1/cities/${cityId}/stops/${stopId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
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
        headers: { 'Content-Type': 'application/json' },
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
    try {
      const res = await fetch(`${API_BASE}/v1/hazards/${hazardId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      if (res.ok) {
        await loadData(cityId);
      }
    } catch {
      // Offline mode
    }
  };

  const issueVoucher = async () => {
    const amountEtb = Number(amountInput);
    if (!riderIdInput.trim() || !Number.isFinite(amountEtb) || amountEtb <= 0) return;
    try {
      const res = await fetch(`${API_BASE}/v1/vouchers/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          riderId: riderIdInput.trim(),
          tier: tierInput,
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
    try {
      const res = await fetch(`${API_BASE}/v1/vouchers/redeem`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ riderId, baseFareEtb: 10 }),
      });
      if (res.ok) {
        await loadData(cityId);
      }
    } catch {
      // Offline mode
    }
  };

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 960, margin: '0 auto', padding: 24 }}>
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
        {Object.values(SAMPLE_CITY_PACKS).map((p) => (
          <option key={p.city.id} value={p.city.id}>
            {p.city.name} ({p.city.country})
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
          {pack.stops.map((stop) => {
            const prov = stop.accessibility.provenance?.wheelchairBoarding ??
              stop.accessibility.provenance?.coordinates;
            const isAudited = Boolean(prov?.audited ?? stop.accessibility.opdVerified);
            const curbText =
              stop.accessibility.curbRampSlopeOk === 'unaudited'
                ? 'unaudited'
                : stop.accessibility.curbRampSlopeOk
                  ? 'OK'
                  : 'Needs Fix';
            const issueVoucher = async () => {
    const amountEtb = Number(amountInput);
    if (!riderIdInput.trim() || !Number.isFinite(amountEtb) || amountEtb <= 0) return;
    try {
      const res = await fetch(`${API_BASE}/v1/vouchers/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          riderId: riderIdInput.trim(),
          tier: tierInput,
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
    try {
      const res = await fetch(`${API_BASE}/v1/vouchers/redeem`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ riderId, baseFareEtb: 10 }),
      });
      if (res.ok) {
        await loadData(cityId);
      }
    } catch {
      // Offline mode
    }
  };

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
                  >
                    Cycle Tactile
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
            <th style={{ padding: 8 }}>Floor</th>
            <th style={{ padding: 8 }}>Audio Alerts</th>
            <th style={{ padding: 8 }}>Live ETA</th>
          </tr>
        </thead>
        <tbody>
          {pack.routes.map((route) => {
            const eta = etas.find((e) => e.routeId === route.id);
            const issueVoucher = async () => {
    const amountEtb = Number(amountInput);
    if (!riderIdInput.trim() || !Number.isFinite(amountEtb) || amountEtb <= 0) return;
    try {
      const res = await fetch(`${API_BASE}/v1/vouchers/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          riderId: riderIdInput.trim(),
          tier: tierInput,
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
    try {
      const res = await fetch(`${API_BASE}/v1/vouchers/redeem`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ riderId, baseFareEtb: 10 }),
      });
      if (res.ok) {
        await loadData(cityId);
      }
    } catch {
      // Offline mode
    }
  };

  return (
              <tr key={route.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={{ padding: 8, fontWeight: 700 }}>{route.code}</td>
                <td style={{ padding: 8 }}>{route.name}</td>
                <td style={{ padding: 8 }}>{route.mode}</td>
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
          <div>{voucherState.metrics.subsidyCostPerTripEtb} ETB</div>
        </div>
        <div style={{ padding: 12, border: '1px solid #cbd5e1', borderRadius: 8 }}>
          <strong>Subsidy Cost / Rider / Month</strong>
          <div>{voucherState.metrics.subsidyCostPerRiderPerMonthEtb} ETB</div>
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
          aria-label="Voucher Amount ETB"
          value={amountInput}
          onChange={(e) => setAmountInput(e.target.value)}
          placeholder="ETB"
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
                <td style={{ padding: 8 }}>{v.balanceEtb} ETB</td>
                <td style={{ padding: 8 }}>
                  {v.subsidyUsedThisMonthEtb} / {v.monthlyCapEtb} ETB
                </td>
                <td style={{ padding: 8 }}>
                  <button
                    type="button"
                    disabled={!apiConnected}
                    onClick={() => void redeemSampleTrip(v.riderId)}
                  >
                    Simulate 10 ETB Trip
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
          [{entry.type}] {entry.riderId} ({entry.tier}) · Amount: {entry.amountEtb} ETB ·
          Subsidy: {entry.subsidyEtb} ETB · Rider paid: {entry.riderPaidEtb} ETB ·{' '}
          <em>{entry.provider}</em>
        </div>
      ))}
    </main>
  );
}
