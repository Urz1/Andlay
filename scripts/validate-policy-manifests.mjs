import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_POLICIES_DIR = path.resolve(__dirname, '../data/policies');

function sortJsonKeys(value) {
  if (Array.isArray(value)) return value.map(sortJsonKeys);
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value).sort()) {
      out[k] = sortJsonKeys(value[k]);
    }
    return out;
  }
  return value;
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

export function validatePolicyManifestFile(manifestPath, keysMap) {
  const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (
    !raw ||
    typeof raw !== 'object' ||
    typeof raw.signature !== 'string' ||
    !raw.signature.trim() ||
    typeof raw.keyId !== 'string' ||
    (raw.alg !== 'Ed25519' && raw.alg !== 'RS256')
  ) {
    throw new Error(`Unsigned or malformed policy manifest: ${manifestPath}`);
  }
  const pubPem = keysMap[raw.keyId];
  if (!pubPem) {
    throw new Error(`Unknown keyId "${raw.keyId}" in ${manifestPath}`);
  }
  const canonical = Buffer.from(
    JSON.stringify(
      sortJsonKeys({
        version: raw.version,
        keyId: raw.keyId,
        alg: raw.alg,
        issuedAtIso: raw.issuedAtIso,
        globalBaseline: raw.globalBaseline,
        regionalOverrides: raw.regionalOverrides,
      }),
    ),
    'utf8',
  );
  const sig = base64UrlDecode(raw.signature);
  const keyObj = crypto.createPublicKey(pubPem);
  const ok =
    raw.alg === 'Ed25519'
      ? crypto.verify(null, canonical, keyObj, sig)
      : crypto.verify('RSA-SHA256', canonical, keyObj, sig);
  if (!ok) {
    throw new Error(`Invalid cryptographic signature in ${manifestPath}`);
  }
  return raw;
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCli) {
  const dir = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_POLICIES_DIR;
  if (!fs.existsSync(dir)) {
    console.log(`[validate:policies] No policies directory at ${dir}; skipping (0 manifests).`);
    process.exit(0);
  }
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.policy.json'));
  if (files.length === 0) {
    console.log(`[validate:policies] 0 *.policy.json manifests in ${dir}; OK.`);
    process.exit(0);
  }
  const keysPath = path.join(dir, 'keys.json');
  if (!fs.existsSync(keysPath)) {
    console.error(`[validate:policies] ERROR: Missing ${keysPath} for manifest verification.`);
    process.exit(1);
  }
  const keysMap = JSON.parse(fs.readFileSync(keysPath, 'utf8'));
  for (const file of files) {
    validatePolicyManifestFile(path.join(dir, file), keysMap);
    console.log(`[validate:policies] Verified ${file}`);
  }
}
