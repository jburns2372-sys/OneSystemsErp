#!/usr/bin/env node
/**
 * Section 63 V2.1 — Live Rendered Viewport QA (Desktop, Laptop, Tablet, Mobile)
 * Captures actual rendered screenshots from hosted `training-v11` Preview and asserts
 * zero horizontal overflow (document.documentElement.scrollWidth <= window.innerWidth).
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const BASE_URL = (
  process.env.SEC63_PREVIEW_URL ||
  'https://one-systems-erp-git-training-v11-jburns2372-sys-projects.vercel.app'
).replace(/\/+$/, '');

const OUT_DIR = path.resolve('docs/section-63-v2.1/screenshots');
fs.mkdirSync(OUT_DIR, { recursive: true });

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'laptop', width: 1280, height: 800 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'mobile', width: 390, height: 844 },
];

const PAGES = [
  { slug: 'register', path: '/register' },
  { slug: 'login', path: '/login' },
];

const browser = await chromium.launch({ headless: true });
const report = [];

try {
  for (const vp of VIEWPORTS) {
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
    });
    const page = await context.newPage();

    for (const target of PAGES) {
      const url = `${BASE_URL}${target.path}`;
      const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(1500);
      const status = res?.status() ?? 0;
      const metrics = await page.evaluate(() => ({
        title: document.title,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        hasOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        h1Text: document.querySelector('h1')?.textContent?.trim() || '',
      }));

      const fileName = `${target.slug}-${vp.name}.png`;
      await page.screenshot({ path: path.join(OUT_DIR, fileName), fullPage: true });
      report.push({
        viewport: vp.name,
        dimensions: `${vp.width}x${vp.height}`,
        route: target.path,
        httpStatus: status,
        ...metrics,
        screenshot: `docs/section-63-v2.1/screenshots/${fileName}`,
      });
    }

    // Verify protected routes fail closed to /login when unauthenticated
    if (vp.name === 'desktop') {
      for (const protectedRoute of ['/onboarding', '/admin/platform']) {
        const res = await page.goto(`${BASE_URL}${protectedRoute}`, {
          waitUntil: 'domcontentloaded',
          timeout: 30000,
        });
        await page.waitForTimeout(800);
        report.push({
          viewport: vp.name,
          dimensions: `${vp.width}x${vp.height}`,
          route: protectedRoute,
          httpStatus: res?.status() ?? 0,
          finalUrl: page.url(),
          failClosedRedirectToLogin: page.url().includes('/login'),
        });
      }
      // Verify legacy debug route returns 404 in Preview
      const debugRes = await page.request.get(`${BASE_URL}/api/debug-db`);
      report.push({
        viewport: 'api',
        route: '/api/debug-db',
        httpStatus: debugRes.status(),
        debugRouteBlocked: debugRes.status() === 404,
      });
      // Verify /api/health returns 200
      const healthRes = await page.request.get(`${BASE_URL}/api/health`);
      report.push({
        viewport: 'api',
        route: '/api/health',
        httpStatus: healthRes.status(),
        healthOk: healthRes.status() === 200,
      });
    }

    await context.close();
  }
} finally {
  await browser.close();
}

console.log(JSON.stringify({ baseUrl: BASE_URL, capturedAt: new Date().toISOString(), checks: report }, null, 2));
const failedOverflow = report.filter((r) => r.hasOverflow === true);
if (failedOverflow.length > 0) {
  console.error('HORIZONTAL_OVERFLOW_DETECTED', failedOverflow);
  process.exit(1);
}
