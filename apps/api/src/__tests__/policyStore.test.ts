import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_GLOBAL_POLICY_BASELINE,
  SAMPLE_CITY_PACKS,
} from '@inclusive-mobility/shared';
import { createAppServer } from '../app.js';
import { signAdminJwt } from '../auth.js';
import {
  CentralPolicyStore,
  mergeTenantPolicy,
  signPolicyManifest,
  verifyPolicyManifest,
} from '../policyStore.js';
// @ts-ignore JS build-time validator script
import { validatePolicyManifestFile } from '../../../../scripts/validate-policy-manifests.mjs';

const TEST_JWT_SECRET = 'policy-test-jwt-secret';

test('CentralPolicyStore & build-time manifest validation: signs, verifies, merges, and rejects unsigned/tampered payloads', async () => {
  const { publicKey: edPub, privateKey: edPriv } = crypto.generateKeyPairSync('ed25519');
  const edPubPem = edPub.export({ type: 'spki', format: 'pem' }).toString();
  const publicKeysById = { 'gov-ed-1': edPubPem };

  const basePayload = {
    version: '2026.12.08-1',
    keyId: 'gov-ed-1',
    alg: 'Ed25519' as const,
    issuedAtIso: '2026-12-08T12:00:00.000Z',
    globalBaseline: DEFAULT_GLOBAL_POLICY_BASELINE,
    regionalOverrides: {
      'addis-central-spine': {
        cityId: 'addis-central-spine',
        countryCode: 'ET',
        currency: 'ETB',
        distanceUnit: 'km' as const,
        maxTransferWalkMeters: 350,
        updatedAtIso: '2026-12-08T12:00:00.000Z',
      },
    },
  };

  const signed = signPolicyManifest(basePayload, edPriv);
  const verified = verifyPolicyManifest(signed, publicKeysById);
  assert.equal(verified.valid, true);

  // Tampering with regional override must fail verification
  const tampered = {
    ...signed,
    regionalOverrides: {
      ...signed.regionalOverrides,
      'addis-central-spine': {
        ...signed.regionalOverrides['addis-central-spine'],
        currency: 'USD',
      },
    },
  };
  assert.equal(verifyPolicyManifest(tampered, publicKeysById).valid, false);

  // Unsigned payload must be rejected
  const unsigned = { ...basePayload, signature: '' };
  assert.equal(verifyPolicyManifest(unsigned, publicKeysById).valid, false);

  // Merge regional override deterministically onto CityConfig
  const merged = mergeTenantPolicy(
    signed,
    SAMPLE_CITY_PACKS['addis-central-spine'].city,
    publicKeysById,
  );
  assert.equal(merged.city.maxTransferWalkMeters, 350);
  assert.equal(merged.globalBaseline.maxRampInclinePct, 8);
  assert.equal(merged.manifestVersion, '2026.12.08-1');

  // Build-time validator rejects unsigned manifest file and accepts signed manifest file
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'im-policy-'));
  try {
    const signedPath = path.join(tmpDir, 'global.policy.json');
    const unsignedPath = path.join(tmpDir, 'unsigned.policy.json');
    fs.writeFileSync(signedPath, JSON.stringify(signed), 'utf8');
    fs.writeFileSync(unsignedPath, JSON.stringify(unsigned), 'utf8');

    assert.equal(validatePolicyManifestFile(signedPath, publicKeysById).version, '2026.12.08-1');
    assert.throws(() => validatePolicyManifestFile(unsignedPath, publicKeysById));

    // HTTP Super-Admin governance endpoints + ETag 304 edge sync
    const dataFilePath = path.join(tmpDir, 'state.json');
    const manifestFilePath = path.join(tmpDir, 'active-policy.json');
    const server = createAppServer({
      dataFilePath,
      adminJwtSecret: TEST_JWT_SECRET,
      strictAdminJwt: true,
      policyPublicKeys: publicKeysById,
      policyManifestPath: manifestFilePath,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const superJwt = signAdminJwt({ sub: 'super-1', role: 'super_admin' }, TEST_JWT_SECRET);
      const countryJwt = signAdminJwt(
        { sub: 'et-1', role: 'country_admin', allowedCountryCodes: ['ET'] },
        TEST_JWT_SECRET,
      );

      // Country admin cannot publish global manifest -> 403
      const forbiddenRes = await fetch(`${baseUrl}/v1/admin/policies/manifest`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${countryJwt}`,
        },
        body: JSON.stringify(signed),
      });
      assert.equal(forbiddenRes.status, 403);

      // Super admin publishing unsigned/tampered manifest -> 400
      const badSigRes = await fetch(`${baseUrl}/v1/admin/policies/manifest`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${superJwt}`,
        },
        body: JSON.stringify(tampered),
      });
      assert.equal(badSigRes.status, 400);

      // Super admin publishing valid signed manifest -> 200 + ETag
      const okRes = await fetch(`${baseUrl}/v1/admin/policies/manifest`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${superJwt}`,
        },
        body: JSON.stringify(signed),
      });
      assert.equal(okRes.status, 200);
      const etag = okRes.headers.get('etag');
      assert.ok(etag);

      // Edge sync GET returns manifest and supports 304 Not Modified
      const edgeRes = await fetch(`${baseUrl}/v1/policies/manifest`);
      assert.equal(edgeRes.status, 200);
      const edge304 = await fetch(`${baseUrl}/v1/policies/manifest`, {
        headers: { 'If-None-Match': etag },
      });
      assert.equal(edge304.status, 304);

      // Persisted store reloads and validates signature on restart
      const reloadedStore = new CentralPolicyStore({
        publicKeysById,
        manifestFilePath,
      });
      assert.equal(reloadedStore.getActiveManifest()?.version, '2026.12.08-1');

      // Revoking policy keyId via super_admin immediately rejects subsequent manifest publishes
      const revokeRes = await fetch(`${baseUrl}/v1/admin/security/revoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${superJwt}`,
        },
        body: JSON.stringify({ keyId: 'gov-ed-1', sub: 'compromised-op' }),
      });
      assert.equal(revokeRes.status, 200);

      const postRevokePublish = await fetch(`${baseUrl}/v1/admin/policies/manifest`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${superJwt}`,
        },
        body: JSON.stringify(signed),
      });
      assert.equal(postRevokePublish.status, 400);

      const revokedSubJwt = signAdminJwt(
        { sub: 'compromised-op', role: 'super_admin' },
        TEST_JWT_SECRET,
      );
      const revokedSubRes = await fetch(`${baseUrl}/v1/admin/drivers`, {
        headers: { Authorization: `Bearer ${revokedSubJwt}` },
      });
      assert.equal(revokedSubRes.status, 401);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
