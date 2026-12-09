import { expect, test, type Page } from '@playwright/test';

const FIXED_ISO = '2026-12-08T12:00:00.000Z';

const MOCK_CITIES = [
  {
    id: 'addis-central-spine',
    name: 'Addis Ababa (Central Spine)',
    country: 'Ethiopia',
    countryCode: 'ET',
    languages: ['en', 'am'],
    enabledModes: ['bus', 'brt_lrt'],
    currency: 'ETB',
    distanceUnit: 'km',
    supportsLiveGtfsRt: true,
    packVersion: '2026-12-08-fixture',
    attribution: 'AddisMapTransit GTFS',
  },
];

const MOCK_PACK = {
  city: MOCK_CITIES[0],
  stops: [
    {
      id: 'stop-piassa',
      name: 'Piassa Arada',
      lat: 9.0331,
      lon: 38.7501,
      accessibility: {
        wheelchairBoarding: 'full',
        curbRampSlopeOk: true,
        tactilePavingStatus: 'intact',
        safetyRating: 5,
        opdVerified: true,
      },
    },
    {
      id: 'stop-megenagna',
      name: 'Megenagna Hub',
      lat: 9.0205,
      lon: 38.8012,
      accessibility: {
        wheelchairBoarding: 'unaudited',
        curbRampSlopeOk: 'unaudited',
        tactilePavingStatus: 'unaudited',
        safetyRating: 'unaudited',
        opdVerified: false,
      },
    },
  ],
  routes: [
    {
      id: 'route-sh016',
      code: 'SH016',
      name: 'Piassa Arada ↔ Megenagna',
      mode: 'bus',
      operator: 'Addis Ababa Transport',
      stopIds: ['stop-piassa', 'stop-megenagna'],
      fareEstimateLocal: 15,
      currency: 'ETB',
      headwayMinutes: 10,
      vehicleAccessibility: {
        floorType: 'low_floor_kneeling',
        rampOrLift: true,
        audioStopAnnouncements: true,
        visualStopDisplays: true,
        crowdingLevel: 'low',
      },
    },
  ],
  hazards: [],
  agencies: [{ id: 'ag-1', name: 'Addis Ababa Transport' }],
  generatedAtIso: FIXED_ISO,
};

const MOCK_SDG = {
  sdg11VerifiedAccessibleStopsPct: 50,
  sdg11AccessibleTripsCompleted: 1424,
  sdg10ActiveUsersByProfile: {
    voice_first: 510,
    visual_haptic: 280,
    step_free: 340,
    cognitive: 190,
    simplified: 410,
  },
  sdg4StudentVoucherTrips: 390,
  sdg5SafetyRatedStopsPct: 50,
  sdg9HazardsReported: 1,
  sdg9HazardsResolved: 0,
};

const MOCK_DRIVERS = [
  {
    driverId: 'DRV-101',
    name: 'Abebe Kebede',
    vehiclePlate: 'AA-4512',
    cityId: 'addis-central-spine',
    assignedRouteId: 'route-sh016',
    pin: '4321',
    active: true,
    createdAtIso: FIXED_ISO,
  },
];

const MOCK_COUNTRIES = [
  {
    countryCode: 'ET',
    countryName: 'Ethiopia',
    authorityName: 'Ethiopia Ministry of Transport & Logistics',
    currency: 'ETB',
    distanceUnit: 'km',
    status: 'active',
    registeredCityCount: 2,
    totalStops: 804,
    verifiedStopsPct: 12,
    totalRoutes: 79,
    activeDriversCount: 5,
    hazardsResolvedPct: 100,
    inclusivityScore: 52,
  },
];

const MOCK_REGIONS = [
  {
    cityId: 'addis-central-spine',
    cityName: 'Addis Ababa (Central Spine)',
    countryCode: 'ET',
    currency: 'ETB',
    distanceUnit: 'km',
    totalStops: 798,
    verifiedStopsPct: 12,
    totalRoutes: 78,
    registeredDriversCount: 5,
    openHazardsCount: 0,
    resolvedHazardsCount: 1,
    operatorCount: 1,
  },
];

const SSE_FIXTURE_BODY = [
  `id: 1\nevent: driver_position\ndata: ${JSON.stringify({
    driverId: 'DRV-101',
    cityId: 'addis-central-spine',
    routeId: 'route-sh016',
    routeCode: 'SH016',
    directionId: '0',
    headsign: 'Megenagna Hub',
    lat: 9.028,
    lon: 38.775,
    headingDeg: 95,
    speedKmh: 28,
    headingTowardRider: true,
    updatedAtIso: FIXED_ISO,
    accessibility: {
      wheelchairRamp: true,
      lowFloor: true,
      audioAnnouncements: true,
      visualDisplay: true,
      prioritySeatingAvailable: true,
    },
  })}\n\n`,
  `id: 2\nevent: boarding_request\ndata: ${JSON.stringify({
    id: 'req-fixed-1',
    cityId: 'addis-central-spine',
    driverId: 'DRV-101',
    routeId: 'route-sh016',
    stopId: 'stop-megenagna',
    stopName: 'Megenagna Hub',
    profiles: ['step_free'],
    note: 'Wheelchair ramp requested',
    createdAtIso: FIXED_ISO,
  })}\n\n`,
  `id: 3\nevent: hazard_created\ndata: ${JSON.stringify({
    id: 'haz-fixed-1',
    cityId: 'addis-central-spine',
    stopId: 'stop-piassa',
    category: 'blocked_sidewalk',
    description: 'Construction barrier near north curb cut',
    status: 'reported',
    createdAtIso: FIXED_ISO,
  })}\n\n`,
].join('');

async function setupDeterministicAdminMocks(page: Page) {
  await page.clock.install({ time: new Date(FIXED_ISO) });
  await page.addInitScript(() => {
    sessionStorage.setItem(
      'im_admin_session_v1',
      JSON.stringify({
        token: 'fixture-jwt-token',
        user: {
          userId: 'UN-SUPER-01',
          name: 'Global Inclusive Mobility Oversight',
          organization: 'United Nations Transport Accessibility Secretariat',
          role: 'super_admin',
          allowedCountryCodes: [],
          allowedCityIds: [],
        },
      }),
    );
  });

  await page.route('**/v1/cities', (route) => route.fulfill({ json: MOCK_CITIES }));
  await page.route('**/v1/cities/*/pack', (route) => route.fulfill({ json: MOCK_PACK }));
  await page.route('**/v1/sdg/metrics', (route) => route.fulfill({ json: MOCK_SDG }));
  await page.route('**/v1/cities/*/eta', (route) =>
    route.fulfill({
      json: {
        etas: [
          {
            routeId: 'route-sh016',
            stopId: 'stop-piassa',
            minutesAway: 6,
            confidence: 'live_agency',
            dataSource: 'live_agency',
            dataQuality: 'high',
            vehicleAccessibility: MOCK_PACK.routes[0].vehicleAccessibility,
            updatedAtIso: FIXED_ISO,
          },
        ],
      },
    }),
  );
  await page.route('**/v1/vouchers', (route) =>
    route.fulfill({
      json: {
        vouchers: [],
        ledger: [],
        metrics: {
          totalSubsidyEtb: 0,
          totalRedeemedTrips: 0,
          subsidyCostPerTripEtb: 0,
          subsidyCostPerRiderPerMonthEtb: 0,
        },
      },
    }),
  );
  await page.route('**/v1/admin/vehicles*', (route) =>
    route.fulfill({ json: { vehicles: [] } }),
  );
  await page.route('**/v1/admin/drivers*', (route) =>
    route.fulfill({ json: { drivers: MOCK_DRIVERS } }),
  );
  await page.route('**/v1/cities/*/drivers', (route) =>
    route.fulfill({ json: { drivers: [] } }),
  );
  await page.route('**/v1/drivers/boarding-requests*', (route) =>
    route.fulfill({ json: { requests: [] } }),
  );
  await page.route('**/v1/admin/governance/countries', (route) =>
    route.fulfill({ json: { countries: MOCK_COUNTRIES } }),
  );
  await page.route('**/v1/admin/governance/regions*', (route) =>
    route.fulfill({ json: { countryCode: 'ET', regions: MOCK_REGIONS, operators: [] } }),
  );
  await page.route('**/v1/admin/governance/country-places*', (route) =>
    route.fulfill({ json: { countryCode: 'ET', places: [] } }),
  );
  await page.route('**/v1/admin/telemetry/summary', (route) =>
    route.fulfill({
      json: {
        tenants: [
          {
            cityId: 'addis-central-spine',
            spanCount: 42,
            p95LatencyMs: 18,
            offlineFallbackRatePct: 0,
            activeProfiles: MOCK_SDG.sdg10ActiveUsersByProfile,
            sseHealthy: true,
            piiIncluded: false,
          },
        ],
      },
    }),
  );
  await page.route('**/v1/admin/events', (route) =>
    route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
      body: SSE_FIXTURE_BODY,
    }),
  );
}

test.describe('Admin Portal Visual Regression', () => {
  test('Global Oversight & collapsible sidebar layout', async ({ page }, testInfo) => {
    await setupDeterministicAdminMocks(page);
    await page.goto('/');
    await expect(page.getByText('Global Inclusivity Oversight (UN / Multi-Country)')).toBeVisible();
    await expect(page).toHaveScreenshot(`overview-${testInfo.project.name}.png`);

    await page.getByRole('button', { name: 'Toggle navigation menu' }).click();
    await expect(page).toHaveScreenshot(`overview-collapsed-${testInfo.project.name}.png`);
  });

  test('Live Fleet & Dispatch with deterministic SSE telemetry', async ({ page }, testInfo) => {
    await setupDeterministicAdminMocks(page);
    await page.goto('/');

    await page.getByRole('button', { name: /Live Fleet & Dispatch/i }).click();
    await expect(page.getByText('Live Active Buses (1)')).toBeVisible();
    await expect(page.getByText('Incoming Rider Boarding Requests (1)')).toBeVisible();

    await expect(page).toHaveScreenshot(`live-fleet-sse-${testInfo.project.name}.png`);
  });

  test('Routes & Hazards with deterministic SSE hazard injection', async ({ page }, testInfo) => {
    await setupDeterministicAdminMocks(page);
    await page.goto('/');

    await page.getByRole('button', { name: /Routes & Hazards/i }).click();
    await expect(page.getByText('Reported Accessibility Hazards (1)')).toBeVisible();

    await expect(page).toHaveScreenshot(`routes-hazards-sse-${testInfo.project.name}.png`);
  });
});
