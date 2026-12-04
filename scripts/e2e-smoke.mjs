#!/usr/bin/env node
/**
 * End-to-End Smoke & Stability Suite for Balai Pelestarian.
 * Verifies live API health, Sync API, and interactive browser navigation with zero console errors.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';

async function checkHttpHealth() {
  const healthRes = await fetch(`${BASE_URL}/api/health`);
  assert.equal(healthRes.status, 200, 'Expected /api/health to return 200');
  const health = await healthRes.json();
  assert.equal(health.status, 'ok');
  assert.ok(health.videosCount > 0, 'Expected catalog to have videos');

  const bootRes = await fetch(`${BASE_URL}/api/bootstrap`);
  assert.equal(bootRes.status, 200, 'Expected /api/bootstrap to return 200');
  const boot = await bootRes.json();
  assert.ok(Array.isArray(boot.videos) && boot.videos.length > 0);
  assert.ok(boot.faceModel && boot.faceModel.version >= 1);

  const syncRes = await fetch(`${BASE_URL}/api/v1/sync/catalog`);
  assert.equal(syncRes.status, 200, 'Expected /api/v1/sync/catalog to return 200');
  const sync = await syncRes.json();
  assert.equal(sync.schemaVersion, '1.0');

  // Verify malformed JSON returns clean 400
  const badRes = await fetch(`${BASE_URL}/api/videos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"broken":',
  });
  assert.equal(badRes.status, 400, 'Expected malformed JSON to return 400');

  // Verify unauthenticated viewer gets 403 on Admin-only /api/duplicates
  const dupGuard = await fetch(`${BASE_URL}/api/duplicates`);
  assert.equal(dupGuard.status, 403, 'Expected unauthenticated /api/duplicates to return 403');

  console.log(
    `✓ HTTP health, bootstrap, Sync API v1, RBAC 403 guard, and error guards passed (${health.videosCount} videos, model v${health.faceModelVersion})`
  );
}

function runPlaywrightSmoke() {
  const pwScript = `async (page) => {
    const errors = [];
    page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
    page.on("pageerror", e => errors.push(String(e)));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForSelector("header");
    await page.waitForTimeout(300);

    // Default Penonton (viewer) sees only viewer tabs, no Duplikat or Unggah Video
    const dupCount = await page.getByRole("button", { name: "Duplikat", exact: true }).count();
    if (dupCount !== 0) throw new Error("Viewer should not see Admin Duplikat tab");
    const uploadCount = await page.getByRole("button", { name: "Unggah Video", exact: true }).count();
    if (uploadCount !== 0) throw new Error("Viewer should not see Contributor Upload button");

    for (const tab of ["Tokoh", "Kanal", "Koleksi", "Jelajah"]) {
      await page.getByRole("button", { name: tab, exact: true }).first().click();
      await page.waitForTimeout(200);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      if (overflow) throw new Error("Horizontal overflow detected on tab: " + tab);
    }

    // Open Role Access modal and verify all 3 roles exist
    await page.getByRole("button", { name: /Akses peran saat ini: Penonton/i }).click();
    await page.waitForTimeout(200);
    for (const r of [/Penonton/i, /Kontributor/i, /Admin/i]) {
      const cnt = await page.getByRole("tab", { name: r }).count();
      if (cnt === 0) throw new Error("Missing role tab in RoleAccessModal");
    }
    await page.getByRole("button", { name: "Tutup jendela akses peran" }).click();
    await page.waitForTimeout(150);

    await page.getByRole("button", { name: "Beralih ke Mode Gelap" }).click();
    await page.waitForTimeout(150);
    const isDark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
    if (!isDark) throw new Error("Dark mode class failed to apply");
    await page.getByRole("button", { name: "Beralih ke Mode Terang" }).click();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    if (mobileOverflow) throw new Error("Horizontal overflow detected on mobile viewport");

    if (errors.length > 0) {
      throw new Error("Console/page errors detected: " + JSON.stringify(errors));
    }
    return "PLAYWRIGHT_SMOKE_OK";
  }`;

  try {
    execFileSync('playwright-cli', ['open', BASE_URL], { encoding: 'utf-8' });
    const out = execFileSync('playwright-cli', ['run-code', pwScript], { encoding: 'utf-8' });
    assert.ok(out.includes('PLAYWRIGHT_SMOKE_OK'), 'Expected Playwright smoke test to succeed');
    console.log(
      '✓ Playwright E2E smoke test passed (role-scoped tabs, role modal, dark mode, desktop & mobile overflow, 0 console errors)'
    );
  } finally {
    try {
      execFileSync('playwright-cli', ['close'], { stdio: 'ignore' });
    } catch {
      // Already closed
    }
  }
}

async function main() {
  await checkHttpHealth();
  runPlaywrightSmoke();
}

main().catch((err) => {
  console.error('E2E smoke check failed:', err);
  process.exit(1);
});
