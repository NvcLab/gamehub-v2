#!/usr/bin/env node
/**
 * GameHub v2 Playwright E2E Smoke Suite (Issue #34).
 *
 * Usage:
 *   NODE_PATH=/tmp/pw-audit/node_modules node scripts/e2e-smoke.mjs https://gamehub.nvclab.com
 */

import { chromium } from 'playwright';

const BASE_URL = (process.argv[2] ?? 'https://gamehub.nvclab.com').replace(/\/+$/, '');

const ROUTES_TO_CHECK = [
  '/',
  '/games/snake',
  '/games/2048',
  '/games/tetris',
  '/games/tic-tac-toe',
  '/games/tic-tac-toe?mode=medium_9x9',
  '/games/tic-tac-toe?mode=gomoku_15x15',
  '/daily',
  '/leaderboards',
  '/lobby',
  '/friends',
  '/profile',
  '/settings',
];

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
];

function assert(condition, message) {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

async function checkHttpEndpoints() {
  const healthRes = await fetch(`${BASE_URL}/api/v1/health`);
  assert(healthRes.status === 200, `/api/v1/health expected 200, got ${healthRes.status}`);
  const health = await healthRes.json();
  assert(health.status === 'ok', `health.status expected ok, got ${health.status}`);
  assert(health.postgres === 'ok', `health.postgres expected ok, got ${health.postgres}`);
  assert(health.valkey === 'ok', `health.valkey expected ok, got ${health.valkey}`);

  for (const header of [
    'x-content-type-options',
    'content-security-policy',
    'permissions-policy',
    'cross-origin-opener-policy',
  ]) {
    assert(healthRes.headers.has(header), `Missing security header: ${header}`);
  }

  const manifestRes = await fetch(`${BASE_URL}/manifest.webmanifest`);
  assert(
    manifestRes.status === 200,
    `/manifest.webmanifest expected 200, got ${manifestRes.status}`,
  );

  const swRes = await fetch(`${BASE_URL}/sw.js`);
  assert(swRes.status === 200, `/sw.js expected 200, got ${swRes.status}`);

  const staleAsset = await fetch(`${BASE_URL}/assets/nonexistent-e2e-check.js`);
  assert(staleAsset.status === 404, `Stale /assets/* expected 404, got ${staleAsset.status}`);

  // Verify PvP room creation & inspection API
  const createRes = await fetch(`${BASE_URL}/api/v1/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      game_slug: 'tic-tac-toe',
      mode_id: 'medium_9x9',
      is_public: false,
      is_ranked: false,
    }),
  });
  assert(createRes.status === 200, `POST /api/v1/rooms expected 200, got ${createRes.status}`);
  const created = await createRes.json();
  assert(
    typeof created?.room?.code === 'string' && created.room.code.length === 6,
    `Expected 6-char room code, got ${JSON.stringify(created)}`,
  );

  return created.room.code;
}

async function runBrowserChecks(roomCode) {
  const browser = await chromium.launch({ headless: true });
  const failures = [];

  try {
    for (const vp of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
      });
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(String(err)));

      const routes = [...ROUTES_TO_CHECK, `/join/${roomCode}`];
      for (const route of routes) {
        pageErrors.length = 0;
        const url = `${BASE_URL}${route}`;
        const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20_000 });
        if (!res || res.status() >= 400) {
          failures.push(`[${vp.name}] ${route}: HTTP ${res?.status() ?? 'no response'}`);
          continue;
        }
        await page.waitForTimeout(1200);

        const metrics = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          textLen: (document.body.textContent ?? '').trim().length,
        }));

        if (metrics.textLen < 10) {
          failures.push(`[${vp.name}] ${route}: rendered empty body`);
        }
        if (metrics.scrollWidth > metrics.innerWidth + 2) {
          failures.push(
            `[${vp.name}] ${route}: horizontal overflow (${metrics.scrollWidth} > ${metrics.innerWidth})`,
          );
        }
        if (pageErrors.length > 0) {
          failures.push(`[${vp.name}] ${route}: pageerror: ${pageErrors.join(' | ')}`);
        }
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }

  if (failures.length > 0) {
    throw new Error(`Browser smoke failures:\n${failures.join('\n')}`);
  }
}

async function main() {
  console.log(`[e2e-smoke] Target: ${BASE_URL}`);
  const roomCode = await checkHttpEndpoints();
  console.log(`[e2e-smoke] HTTP, security headers, PWA & PvP room API OK (room ${roomCode})`);
  await runBrowserChecks(roomCode);
  console.log(
    `[e2e-smoke] All ${ROUTES_TO_CHECK.length + 1} routes passed on desktop & mobile with zero errors and zero overflow.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
