import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { installDriverAuth } from './driverAuth.js';
import type { AddressInfo } from 'node:net';
import { createAppServer } from '../app.js';

const TEST_JWT_SECRET = 'hierarchy-test-jwt-secret-key';
installDriverAuth(TEST_JWT_SECRET);

async function startServer(dataFilePath: string) {
  const server = createAppServer({ dataFilePath, adminJwtSecret: TEST_JWT_SECRET });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  const close = async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  return { baseUrl, close };
}

async function login(baseUrl: string, userId: string, pin: string): Promise<string> {
  const res = await fetch(`${baseUrl}/v1/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, pin }),
  });
  assert.equal(res.status, 200, `login ${userId}`);
  return ((await res.json()) as { token: string }).token;
}

function api(baseUrl: string, token?: string) {
  return async (method: string, urlPath: string, body?: unknown) => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? (JSON.parse(text) as any) : {} };
  };
}

test('UN -> country -> subdivision -> city -> vehicle/driver hierarchy with scoped RBAC', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'im-hierarchy-'));
  const dataFilePath = path.join(tmpDir, 'state.json');
  let srv = await startServer(dataFilePath);

  try {
    // Pilot cities resolve to their countries, so national dashboards are not empty.
    const superApi = api(srv.baseUrl, await login(srv.baseUrl, 'UN-SUPER-01', '9999'));
    const countries = await superApi('GET', '/v1/admin/governance/countries');
    assert.equal(countries.status, 200);
    const et = countries.body.countries.find((c: any) => c.countryCode === 'ET');
    assert.ok(et.registeredCityCount >= 2, 'Ethiopia should see its Addis pilot cities');
    assert.ok(et.subdivisionCount >= 3);
    assert.equal(et.subdivisionLabel, 'Region');
    assert.ok(et.registeredVehiclesCount >= 2);
    assert.equal(
      countries.body.countries.find((c: any) => c.countryCode === 'FI').registeredCityCount,
      1,
      'Helsinki should be detected as Finland from its coordinates',
    );

    // Country admin creates a subdivision and receives its region admin account.
    const etApi = api(srv.baseUrl, await login(srv.baseUrl, 'ET-ADMIN-01', '4321'));
    const created = await etApi('POST', '/v1/admin/governance/subdivisions', {
      name: 'Sidama',
      subdivisionId: 'ET-SI',
      adminPin: '5555',
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.subdivision.countryCode, 'ET');
    assert.equal(created.body.adminUser.role, 'region_admin');
    const dup = await etApi('POST', '/v1/admin/governance/subdivisions', { name: 'Sidama', subdivisionId: 'ET-SI' });
    assert.equal(dup.status, 409);

    // A US country admin cannot create subdivisions in Ethiopia (scope comes from the token).
    const usApi = api(srv.baseUrl, await login(srv.baseUrl, 'US-ADMIN-01', '4321'));
    const usSubs = await usApi('GET', '/v1/admin/governance/subdivisions?countryCode=ET');
    assert.equal(usSubs.body.countryCode, 'US');
    assert.ok(usSubs.body.subdivisions.every((d: any) => d.countryCode === 'US'));

    // Region admin registers a city inside its own subdivision only.
    const sidamaApi = api(srv.baseUrl, await login(srv.baseUrl, created.body.adminUser.userId, '5555'));
    const hawassa = await sidamaApi('POST', '/v1/admin/governance/regions', { cityName: 'Hawassa' });
    assert.equal(hawassa.status, 201);
    assert.equal(hawassa.body.coordinatesSource, 'directory');
    assert.equal(hawassa.body.city.subdivisionId, 'ET-SI');
    const hawassaId = hawassa.body.city.id as string;
    const intoOther = await sidamaApi('POST', '/v1/admin/governance/regions', {
      cityName: 'Adama',
      subdivisionId: 'ET-OR',
    });
    assert.equal(intoOther.status, 403);

    // A city the directory does not know falls back to the country centroid, never Addis.
    const remote = await sidamaApi('POST', '/v1/admin/governance/regions', { cityName: 'Yirgalem' });
    assert.equal(remote.status, 201);
    assert.equal(remote.body.coordinatesSource, 'country_centroid');

    const regionView = await sidamaApi('GET', '/v1/admin/governance/regions');
    assert.equal(regionView.status, 200);
    assert.deepEqual(
      regionView.body.regions.map((r: any) => r.cityId).sort(),
      [hawassaId, remote.body.city.id].sort(),
    );
    assert.equal(regionView.body.subdivisions.length, 1);

    // Region admin registers a vehicle and a driver in its city, but not in Addis.
    const vehicle = await sidamaApi('POST', '/v1/admin/vehicles', {
      plate: 'si-4-00123',
      cityId: hawassaId,
      operatorName: 'Hawassa City Bus',
      accessibility: { wheelchairRamp: true, lowFloor: true },
    });
    assert.equal(vehicle.status, 201);
    assert.equal(vehicle.body.vehicle.plate, 'SI-4-00123');
    assert.equal(vehicle.body.vehicle.subdivisionId, 'ET-SI');
    assert.equal(vehicle.body.vehicle.accessibilitySource, 'operator_declared');
    const vehicleId = vehicle.body.vehicle.vehicleId as string;
    const foreignVehicle = await sidamaApi('POST', '/v1/admin/vehicles', {
      plate: 'AA-1-99999',
      cityId: 'addis-piassa-corridor',
    });
    assert.equal(foreignVehicle.status, 403);

    const driver = await sidamaApi('POST', '/v1/admin/drivers', {
      name: 'Hawassa Driver',
      cityId: hawassaId,
      assignedVehicleId: vehicleId,
      pin: '2468',
    });
    assert.equal(driver.status, 201);
    assert.equal(driver.body.driver.countryCode, 'ET');
    assert.equal(driver.body.driver.subdivisionId, 'ET-SI');
    assert.equal(driver.body.driver.vehiclePlate, 'SI-4-00123');
    const wrongVehicle = await sidamaApi('POST', '/v1/admin/drivers', {
      name: 'Cross City Driver',
      cityId: hawassaId,
      assignedVehicleId: 'VEH-ET-AA-001',
    });
    assert.equal(wrongVehicle.status, 400);
    // UN and country admins oversee: they do not register drivers or vehicles themselves.
    const unDriver = await superApi('POST', '/v1/admin/drivers', { name: 'UN Driver', cityId: hawassaId });
    assert.equal(unDriver.status, 403);
    const countryDriver = await etApi('POST', '/v1/admin/drivers', { name: 'Country Driver', cityId: hawassaId });
    assert.equal(countryDriver.status, 403);
    const countryVehicle = await etApi('POST', '/v1/admin/vehicles', { plate: 'ET-9-00001', cityId: hawassaId });
    assert.equal(countryVehicle.status, 403);
    const ghostCity = await sidamaApi('POST', '/v1/admin/drivers', { name: 'Ghost', cityId: 'nowhere-city' });
    assert.equal(ghostCity.status, 403);

    // Only an OPD auditor (or the UN) can verify accessibility; operators cannot self-certify.
    const selfVerify = await sidamaApi('POST', `/v1/admin/vehicles/${vehicleId}/verify`, {});
    assert.equal(selfVerify.status, 403);
    const auditorApi = api(srv.baseUrl, await login(srv.baseUrl, 'ET-OPD-01', '4321'));
    const outOfScope = await auditorApi('POST', `/v1/admin/vehicles/${vehicleId}/verify`, {});
    assert.equal(outOfScope.status, 403, 'auditor is scoped to Addis cities');
    const addisVerify = await auditorApi('POST', '/v1/admin/vehicles/VEH-ET-AA-002/verify', {
      note: 'Checked at depot',
    });
    assert.equal(addisVerify.status, 200);
    assert.equal(addisVerify.body.vehicle.accessibilitySource, 'verified');
    assert.equal(addisVerify.body.vehicle.verification.verifiedBy, 'ET-OPD-01');
    const addisOperatorApi = api(srv.baseUrl, await login(srv.baseUrl, 'ADDIS-OP-01', '4321'));
    const unVerify = await addisOperatorApi('PATCH', '/v1/admin/vehicles/VEH-ET-AA-002', {
      accessibility: { wheelchairRamp: true },
    });
    assert.equal(unVerify.status, 200);
    assert.equal(unVerify.body.vehicle.accessibilitySource, 'operator_declared');

    // Driver login never returns the PIN, and includes the assigned vehicle.
    const rider = api(srv.baseUrl);
    const driverLogin = await rider('POST', '/v1/drivers/login', {
      driverId: driver.body.driver.driverId,
      pin: '2468',
    });
    assert.equal(driverLogin.status, 200);
    assert.equal(driverLogin.body.driver.pin, undefined);
    assert.equal(driverLogin.body.vehicle.vehicleId, vehicleId);

    // Accessibility on the live map comes from the vehicle registry, not the phone.
    const pos = await rider('POST', '/v1/drivers/position', {
      driverId: 'DEMO-ADDIS-01',
      cityId: 'addis-piassa-corridor',
      routeId: 'sheger-piassa-yeka-abado',
      routeCode: 'SH-YA',
      lat: 9.03,
      lon: 38.75,
      accessibility: { wheelchairRamp: false },
    });
    assert.equal(pos.status, 200);
    assert.equal(pos.body.driver.accessibilitySource, 'verified');
    assert.equal(pos.body.driver.accessibility.wheelchairRamp, true);
    assert.equal(pos.body.driver.vehicleId, 'VEH-ET-AA-001');
    const wrongCity = await rider('POST', '/v1/drivers/position', {
      driverId: 'DEMO-ADDIS-01',
      cityId: 'portland-transit-mall',
      routeId: 'x',
      routeCode: 'X',
      lat: 45.5,
      lon: -122.6,
    });
    assert.equal(wrongCity.status, 403);

    // Portal-created cities and subdivisions survive a restart.
    await srv.close();
    srv = await startServer(dataFilePath);
    const cities = await api(srv.baseUrl)('GET', '/v1/cities');
    assert.ok(cities.body.some((c: any) => c.id === hawassaId && c.subdivisionId === 'ET-SI'));
    const afterRestart = api(srv.baseUrl, await login(srv.baseUrl, 'ET-SI-ADMIN-01', '5555'));
    const vehiclesAfter = await afterRestart('GET', `/v1/admin/vehicles?cityId=${hawassaId}`);
    assert.equal(vehiclesAfter.status, 200);
    assert.equal(vehiclesAfter.body.vehicles.length, 1);
    assert.deepEqual(vehiclesAfter.body.vehicles[0].assignedDriverIds, [driver.body.driver.driverId]);
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
