import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  CityConfigSchema,
  SignedPolicyManifestSchema,
  type CityConfig,
  type GlobalPolicyBaseline,
  type SignedPolicyManifest,
} from '@inclusive-mobility/shared';
import { atomicWriteFileSync } from './store.js';

function base64UrlEncode(buf: Buffer): string {
  return buf
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(str: string): Buffer {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

function sortJsonKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortJsonKeys);
  }
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = sortJsonKeys((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

export function canonicalizePolicyManifestPayload(
  manifest: Omit<SignedPolicyManifest, 'signature'>,
): Buffer {
  const payload = {
    version: manifest.version,
    keyId: manifest.keyId,
    alg: manifest.alg,
    issuedAtIso: manifest.issuedAtIso,
    globalBaseline: manifest.globalBaseline,
    regionalOverrides: manifest.regionalOverrides,
  };
  return Buffer.from(JSON.stringify(sortJsonKeys(payload)), 'utf8');
}

export function signPolicyManifest(
  manifest: Omit<SignedPolicyManifest, 'signature'>,
  privateKey: string | crypto.KeyObject,
): SignedPolicyManifest {
  const parsedBody = SignedPolicyManifestSchema.omit({ signature: true }).parse(manifest);
  const keyObj =
    typeof privateKey === 'string' ? crypto.createPrivateKey(privateKey) : privateKey;
  const canonical = canonicalizePolicyManifestPayload(parsedBody);
  const sigBuf =
    parsedBody.alg === 'Ed25519'
      ? crypto.sign(null, canonical, keyObj)
      : crypto.sign('RSA-SHA256', canonical, keyObj);

  return {
    ...parsedBody,
    signature: base64UrlEncode(sigBuf),
  };
}

export function verifyPolicyManifest(
  rawManifest: unknown,
  publicKeysById: Record<string, string | crypto.KeyObject>,
  revokedKeyIds?: ReadonlySet<string>,
): { valid: true; manifest: SignedPolicyManifest } | { valid: false; reason: string } {
  const parsed = SignedPolicyManifestSchema.safeParse(rawManifest);
  if (!parsed.success) {
    return {
      valid: false,
      reason: 'Unsigned or schema-invalid policy manifest payload.',
    };
  }
  const manifest = parsed.data;
  if (revokedKeyIds?.has(manifest.keyId)) {
    return {
      valid: false,
      reason: `Signing keyId "${manifest.keyId}" has been revoked.`,
    };
  }
  const rawPubKey = publicKeysById[manifest.keyId];
  if (!rawPubKey) {
    return {
      valid: false,
      reason: `Unknown signing keyId "${manifest.keyId}".`,
    };
  }

  try {
    const pubKey =
      typeof rawPubKey === 'string' ? crypto.createPublicKey(rawPubKey) : rawPubKey;
    const canonical = canonicalizePolicyManifestPayload(manifest);
    const sigBuf = base64UrlDecode(manifest.signature);
    const ok =
      manifest.alg === 'Ed25519'
        ? crypto.verify(null, canonical, pubKey, sigBuf)
        : crypto.verify('RSA-SHA256', canonical, pubKey, sigBuf);

    if (!ok) {
      return { valid: false, reason: 'Cryptographic signature verification failed.' };
    }
    return { valid: true, manifest };
  } catch {
    return { valid: false, reason: 'Malformed cryptographic signature or public key.' };
  }
}

export function mergeTenantPolicy(
  manifest: SignedPolicyManifest,
  cityConfig: CityConfig,
  publicKeysById: Record<string, string | crypto.KeyObject>,
): {
  city: CityConfig;
  globalBaseline: GlobalPolicyBaseline;
  manifestVersion: string;
} {
  const verification = verifyPolicyManifest(manifest, publicKeysById);
  if (!verification.valid) {
    throw new Error(`Rejected policy manifest: ${verification.reason}`);
  }
  const override = verification.manifest.regionalOverrides[cityConfig.id];
  const mergedCity = CityConfigSchema.parse({
    ...cityConfig,
    ...(override?.currency ? { currency: override.currency } : {}),
    ...(override?.distanceUnit ? { distanceUnit: override.distanceUnit } : {}),
    ...(override?.maxTransferWalkMeters
      ? { maxTransferWalkMeters: override.maxTransferWalkMeters }
      : {}),
    ...(override?.languages ? { languages: override.languages } : {}),
    packVersion: verification.manifest.version,
  });

  return {
    city: mergedCity,
    globalBaseline: verification.manifest.globalBaseline,
    manifestVersion: verification.manifest.version,
  };
}

/**
 * Central Policy Store enforcing cryptographic signature verification
 * before persisting or serving manifests to regional edge clusters.
 */
export class CentralPolicyStore {
  private activeManifest: SignedPolicyManifest | null = null;
  private readonly publicKeysById: Record<string, string | crypto.KeyObject>;
  private readonly revokedKeyIds: Set<string>;
  private readonly manifestFilePath?: string;

  constructor(options: {
    publicKeysById?: Record<string, string | crypto.KeyObject>;
    revokedKeyIds?: Set<string>;
    manifestFilePath?: string;
  } = {}) {
    this.publicKeysById = options.publicKeysById ?? {};
    this.revokedKeyIds = options.revokedKeyIds ?? new Set<string>();
    this.manifestFilePath = options.manifestFilePath;
    if (this.manifestFilePath && fs.existsSync(this.manifestFilePath)) {
      const raw = JSON.parse(fs.readFileSync(this.manifestFilePath, 'utf8')) as unknown;
      const result = verifyPolicyManifest(raw, this.publicKeysById, this.revokedKeyIds);
      if (!result.valid) {
        throw new Error(`Invalid persisted policy manifest: ${result.reason}`);
      }
      this.activeManifest = result.manifest;
    }
  }

  publishManifest(
    rawManifest: unknown,
  ): { ok: true; manifest: SignedPolicyManifest; etag: string } | { ok: false; reason: string } {
    const result = verifyPolicyManifest(rawManifest, this.publicKeysById, this.revokedKeyIds);
    if (!result.valid) {
      return { ok: false, reason: result.reason };
    }
    this.activeManifest = result.manifest;
    if (this.manifestFilePath) {
      atomicWriteFileSync(this.manifestFilePath, JSON.stringify(result.manifest, null, 2));
    }
    return {
      ok: true,
      manifest: result.manifest,
      etag: this.getManifestEtag()!,
    };
  }

  getActiveManifest(): SignedPolicyManifest | null {
    return this.activeManifest;
  }

  getManifestEtag(): string | null {
    if (!this.activeManifest) return null;
    const hash = crypto
      .createHash('sha256')
      .update(this.activeManifest.signature)
      .digest('hex')
      .slice(0, 16);
    return `"policy-${this.activeManifest.version}-${hash}"`;
  }
}
