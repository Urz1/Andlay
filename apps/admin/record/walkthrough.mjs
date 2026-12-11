// Records the walkthrough as one silent webm with burned-in English captions.
// Needs: API :4061, landing :5174 (proxying /admin to admin :5181), mobile web export on :8082.
import { chromium } from '@playwright/test';
import fs from 'node:fs';

const BASE = process.env.BASE ?? 'http://localhost:5174';
const MOBILE = process.env.MOBILE ?? 'http://localhost:8082/';
const OUT = process.env.OUT ?? '/tmp/im-walkthrough';
fs.rmSync(OUT, { recursive: true, force: true });

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  recordVideo: { dir: OUT, size: { width: 1280, height: 720 } },
});
const page = await ctx.newPage();
const wait = (s) => page.waitForTimeout(s * 1000);

async function cap(text) {
  await page.evaluate((t) => {
    let el = document.getElementById('__cap');
    if (!el) {
      el = document.createElement('div');
      el.id = '__cap';
      el.setAttribute('style', 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;background:#0B1F3A;color:#fff;font:600 26px/1.3 system-ui,sans-serif;padding:16px 32px;text-align:center;border-top:6px solid #FFC20E');
      document.body.appendChild(el);
    }
    el.textContent = t;
  }, text);
}
let shot = 0;
async function scene(text, seconds) {
  await cap(text);
  await wait(seconds);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/s${String(++shot).padStart(2, '0')}.png` });
}
async function scrollTo(sel, text, seconds) {
  await page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), sel);
  await wait(1.2);
  await scene(text, seconds);
}
async function signIn(userId, pin, text) {
  await page.goto(`${BASE}/admin/login`);
  await scene(text, 2.5);
  await page.fill('#email', `${userId.toLowerCase()}@admin.inclusive-mobility.example`);
  await page.fill('#password', pin);
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/admin\/?$/, { timeout: 15000 });
  await wait(3);
}
async function openSection(name, text, seconds) {
  await page.getByRole('button', { name }).first().click();
  await wait(2.5);
  await scene(text, seconds);
}
async function signOut() { await page.getByRole('button', { name: 'Sign Out' }).click(); await wait(1); }

// 1. Landing
await page.goto(`${BASE}/`);
await wait(1.5);
await scene('Say where you are going. The right bus comes to you.', 6);
await scrollTo('#journey', 'Five ways to ride: voice, visual and haptic, step-free, cognitive, simplified.', 8);
await page.mouse.wheel(0, 900); await scene('A blind rider speaks a destination. The voice agent finds the bus.', 6);
await page.mouse.wheel(0, 900); await scene('A wheelchair rider presses one button. The driver is notified.', 6);
await page.mouse.wheel(0, 1800); await wait(1);
await scrollTo('.story-b', 'Find a bus with ramp and low-floor markers. One button notifies the driver.', 5);
await page.getByRole('button', { name: /notify driver/i }).first().click().catch(() => {});
await scene('The driver sees the request and confirms. The rider sees the confirmation.', 7);
await scrollTo('#how-its-run', 'UN, then countries, then regions and cities, then drivers and buses.', 7);
await scrollTo('#countries', 'Any country. Compare inclusivity. Sample data is labelled as sample.', 8);

// 2. Admin: UN
await signIn('UN-SUPER-01', '9999', 'Governance sign-in. Each role sees only its own area.');
await scene('UN level: oversight of every registered country. Read-only for drivers and vehicles.', 7);
await openSection('Regions & Cities', 'Regions and cities across countries.', 5);
await signOut();

// 3. Country
await signIn('ET-ADMIN-01', '4321', 'Country admin: sign in.');
await scene('Country level: its own regions and cities only. No driver registration here.', 7);
await signOut();

// 4. City operator
await signIn('ADDIS-OP-01', '4321', 'City operator: sign in.');
await openSection('Live Fleet & Dispatch', 'City level: a real map of stops, live buses and boarding requests.', 9);
await page.evaluate(() => document.querySelector('.fleet-map')?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
await wait(5);
await openSection('Vehicle Registry', 'Cities register buses with their ramp and low-floor features.', 7);
await signOut();

// 5. OPD auditor
await signIn('ET-OPD-01', '4321', 'Disability organisation auditor: sign in.');
await scene('Only an OPD auditor can verify a vehicle as accessible.', 7);
await signOut();

// 6. Mobile app (web build) inside a phone frame
await page.setContent(`<body style="margin:0;background:#FFC20E;display:flex;align-items:center;justify-content:center;height:100vh">
  <iframe src="${MOBILE}" style="width:390px;height:640px;border:10px solid #0B1F3A;border-radius:34px;background:#fff"></iframe></body>`);
await wait(5);
await scene('The rider app: plan a trip, pick a profile, start a live trip.', 6);
const app = page.frameLocator('iframe');
for (const [tab, text] of [['Assistant', 'Voice assistant for blind and low-vision riders.'], ['Live Trip', 'Live trip: next-stop alerts, and the notify-driver button.'], ['Safety', 'Accessibility profiles, language and city settings.'], ['Plan & Map', 'Back to the route plan.']]) {
  await app.getByRole('tab', { name: tab }).click().catch(() => {});
  await scene(text, 6);
}

await scene('Built and tested: 130 automated tests pass. Not yet run on a physical phone.', 6);
await ctx.close();
await browser.close();
const f = fs.readdirSync(OUT).find((n) => n.endsWith('.webm'));
fs.renameSync(`${OUT}/${f}`, `${OUT}/walkthrough.webm`);
console.log(`${OUT}/walkthrough.webm`);
