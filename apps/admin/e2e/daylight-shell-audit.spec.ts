import { expect, test } from '@playwright/test';

const FIXED_ISO = '2026-12-08T12:00:00.000Z';

test('CHUNK 1 Daylight Shell Audit: fonts, CLS=0.00, 1440px/375px overflow, 48px targets, #B8291A focus ring', async ({
  page,
}) => {
  await page.addInitScript(() => {
    (window as unknown as { __clsTotal?: number }).__clsTotal = 0;
    try {
      const obs = new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as Array<
          PerformanceEntry & { hadRecentInput?: boolean; value?: number }
        >) {
          if (!entry.hadRecentInput && typeof entry.value === 'number') {
            (window as unknown as { __clsTotal: number }).__clsTotal += entry.value;
          }
        }
      });
      obs.observe({ type: 'layout-shift', buffered: true });
    } catch {
      // ignore if unsupported
    }

    sessionStorage.setItem(
      'im_admin_session_v1',
      JSON.stringify({
        token: 'audit-jwt-token',
        user: {
          userId: 'UN-SUPER-01',
          name: 'Global Accessibility Secretariat',
          organization: 'UN / World Inclusive Transit Council',
          role: 'super_admin',
          allowedCountryCodes: ['ET', 'RW', 'FI', 'US'],
          allowedCityIds: [],
        },
      }),
    );
  });

  await page.route('**/v1/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/v1/cities') && !url.includes('/pack') && !url.includes('/eta') && !url.includes('/drivers')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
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
          },
        ]),
      });
    }
    if (url.includes('/v1/admin/governance/countries')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          countries: [
            {
              countryCode: 'ET',
              countryName: 'Ethiopia',
              authorityName: 'Federal Transport Authority',
              currency: 'ETB',
              distanceUnit: 'km',
              status: 'active',
              subdivisionLabel: 'Region',
              subdivisionCount: 3,
              registeredCityCount: 1,
              totalStops: 798,
              verifiedStopsPct: 48,
              totalRoutes: 78,
              activeDriversCount: 5,
              registeredVehiclesCount: 2,
              accessibleVehiclesPct: 50,
              hazardsResolvedPct: 100,
              inclusivityScore: 76,
            },
          ],
        }),
      });
    }
    if (url.includes('/v1/admin/governance/regions')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ regions: [], operators: [] }) });
    }
    if (url.includes('/v1/admin/governance/country-places')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ countryCode: 'ET', places: [] }) });
    }
    if (url.includes('/v1/admin/events')) {
      return route.fulfill({ status: 200, contentType: 'text/event-stream', body: ':ok\n\n' });
    }
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.includes('/pack')) {
      return json({
        city: {
          id: 'addis-central-spine',
          name: 'Addis Ababa (Central Spine)',
          country: 'Ethiopia',
          countryCode: 'ET',
          languages: ['en', 'am'],
          enabledModes: ['bus'],
          currency: 'ETB',
          distanceUnit: 'km',
          supportsLiveGtfsRt: false,
        },
        stops: [],
        routes: [],
        hazards: [],
        generatedAtIso: FIXED_ISO,
      });
    }
    if (url.includes('/eta')) return json({ etas: [] });
    if (url.includes('/v1/sdg/metrics')) {
      return json({
        sdg11VerifiedAccessibleStopsPct: 48,
        sdg11AccessibleTripsCompleted: 120,
        sdg10ActiveUsersByProfile: { voice_first: 10, visual_haptic: 8, step_free: 6, cognitive: 4, simplified: 9 },
        sdg4StudentVoucherTrips: 30,
        sdg5SafetyRatedStopsPct: 40,
        sdg9HazardsReported: 1,
        sdg9HazardsResolved: 1,
      });
    }
    if (url.includes('/v1/vouchers')) {
      return json({
        vouchers: [],
        ledger: [],
        metrics: { totalSubsidyEtb: 0, totalRedeemedTrips: 0, subsidyCostPerTripEtb: 0, subsidyCostPerRiderPerMonthEtb: 0 },
      });
    }
    if (url.includes('/v1/admin/telemetry/summary')) return json({ tenants: [] });
    if (url.includes('/drivers') || url.includes('/boarding-requests')) return json({ drivers: [], requests: [] });
    if (url.includes('/v1/admin/vehicles')) return json({ vehicles: [] });
    return json({});
  });

  // 1. Desktop 1440px check
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/', { waitUntil: 'networkidle' });
  await expect(page.getByText('Global Inclusivity Oversight')).toBeVisible();

  const fontFamilies = await page.evaluate(async () => {
    await document.fonts.ready;
    return Array.from(document.fonts)
      .filter((f) => f.status === 'loaded')
      .map((f) => f.family.replace(/['"]/g, ''));
  });
  expect(fontFamilies).toContain('Plus Jakarta Sans');
  expect(fontFamilies).toContain('IBM Plex Mono');

  const clsValue = await page.evaluate(
    () => (window as unknown as { __clsTotal?: number }).__clsTotal ?? 0,
  );
  expect(clsValue).toBe(0);

  const desktopOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );
  expect(desktopOverflow).toBe(true);

  // Check 48px minimum interactive touch targets
  const targetAudit = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('.nav-item, .btn, .menu-toggle-btn'));
    return els.map((el) => {
      const rect = el.getBoundingClientRect();
      return {
        tag: el.tagName,
        cls: el.className,
        width: rect.width,
        height: rect.height,
      };
    });
  });
  expect(targetAudit.length).toBeGreaterThan(0);
  for (const item of targetAudit) {
    expect(item.width).toBeGreaterThanOrEqual(48);
    expect(item.height).toBeGreaterThanOrEqual(48);
  }

  // Keyboard-only Tab pass checking 2px solid #B8291A (rgb(184, 41, 26)) focus ring
  await page.keyboard.press('Tab');
  const focusRings: Array<{ outlineWidth: string; outlineStyle: string; outlineColor: string }> = [];
  for (let i = 0; i < 4; i++) {
    const ring = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return null;
      const cs = getComputedStyle(el);
      return {
        outlineWidth: cs.outlineWidth,
        outlineStyle: cs.outlineStyle,
        outlineColor: cs.outlineColor,
      };
    });
    if (ring) focusRings.push(ring);
    await page.keyboard.press('Tab');
  }
  expect(focusRings.length).toBeGreaterThan(0);
  for (const ring of focusRings) {
    expect(ring.outlineWidth).toBe('2px');
    expect(ring.outlineStyle).toBe('solid');
    expect(ring.outlineColor).toBe('rgb(184, 41, 26)');
  }

  await page.screenshot({
    path: '/home/sadam/.gemini/antigravity/brain/8190b98d-49c1-4d53-8b69-a98291b468f2/daylight-1440.png',
    fullPage: false,
  });

  // 2. Mobile 375px check
  await page.setViewportSize({ width: 375, height: 812 });
  await page.waitForTimeout(150);
  const mobileOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );
  expect(mobileOverflow).toBe(true);

  await page.screenshot({
    path: '/home/sadam/.gemini/antigravity/brain/8190b98d-49c1-4d53-8b69-a98291b468f2/daylight-375.png',
    fullPage: false,
  });
});
