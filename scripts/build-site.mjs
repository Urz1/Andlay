// Assembles one static folder (site/) for Netlify or any static host:
//   /            landing app            /admin/login   landing app (sign-in page)
//   /admin/*     admin app              /v1/*          proxied to the public API (API_URL)
// Run after `pnpm build`.  API_URL example: https://andlay-api.onrender.com
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';

const landing = 'apps/landing/dist';
const admin = 'apps/admin/dist';
for (const dir of [landing, admin]) {
  if (!existsSync(dir)) throw new Error(`${dir} is missing. Run "pnpm build" first.`);
}
rmSync('site', { recursive: true, force: true });
mkdirSync('site', { recursive: true });
cpSync(landing, 'site', { recursive: true });
cpSync(admin, 'site/admin', { recursive: true });

const api = (process.env.API_URL ?? '').replace(/\/+$/, '');
const rules = [];
if (api) rules.push(`/v1/*  ${api}/v1/:splat  200`);
else console.warn('API_URL is not set: /v1 calls will not reach a backend.');
rules.push('/admin/login  /index.html  200');
rules.push('/admin/*  /admin/index.html  200');
rules.push('/*  /index.html  200');
writeFileSync('site/_redirects', rules.join('\n') + '\n');
console.log(`site/ ready (${api ? `API proxied to ${api}` : 'no API proxy'})`);
