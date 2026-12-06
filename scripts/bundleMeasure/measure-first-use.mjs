import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';

const require = createRequire(resolve(process.cwd(), 'package.json'));
const { chromium } = require('@playwright/test');
const { PNG } = require('pngjs');
const { writePsdUint8Array } = require('ag-psd');

const PORT = 5395;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const RUNS = 7;

const PROFILES = [
  {
    id: 'unthrottled',
    label: 'Unthrottled (1x CPU, native loopback)',
    cpuRate: 1,
    network: null,
  },
  {
    id: 'mid_laptop',
    label: 'Mid-range laptop (4x CPU, 20 Mbps down / 5 Mbps up / 40 ms RTT)',
    cpuRate: 4,
    network: {
      offline: false,
      latency: 40,
      downloadThroughput: (20 * 1_000_000) / 8,
      uploadThroughput: (5 * 1_000_000) / 8,
    },
  },
];

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const median = n % 2 === 1 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const q1 = sorted[Math.floor((n - 1) * 0.25)];
  const q3 = sorted[Math.ceil((n - 1) * 0.75)];
  return {
    median: Number(median.toFixed(2)),
    min: Number(sorted[0].toFixed(2)),
    max: Number(sorted[n - 1].toFixed(2)),
    iqr: Number((q3 - q1).toFixed(2)),
    samples: sorted.map((v) => Number(v.toFixed(2))),
  };
}

function makeContrastPngBase64(size = 48, seed = 1) {
  const png = new PNG({ width: size, height: size });
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (size * y + x) << 2;
      const inBox = x >= size / 4 && x < (size * 3) / 4 && y >= size / 4 && y < (size * 3) / 4;
      png.data[idx] = inBox ? 30 + seed * 10 : 245;
      png.data[idx + 1] = inBox ? 60 + seed * 15 : 245;
      png.data[idx + 2] = inBox ? 160 : 245;
      png.data[idx + 3] = 255;
    }
  }
  return PNG.sync.write(png).toString('base64');
}

function makeMinimalPsdBase64() {
  const w = 16;
  const h = 16;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 40;
    data[i + 1] = 100;
    data[i + 2] = 200;
    data[i + 3] = 255;
  }
  const bytes = writePsdUint8Array({
    width: w,
    height: h,
    imageData: { width: w, height: h, data },
    children: [
      {
        name: 'Product',
        left: 0,
        top: 0,
        right: w,
        bottom: h,
        imageData: { width: w, height: h, data },
      },
    ],
  });
  return Buffer.from(bytes).toString('base64');
}

const PNG_FIXTURES = [makeContrastPngBase64(48, 1), makeContrastPngBase64(48, 2), makeContrastPngBase64(48, 3)];
const PSD_FIXTURE_B64 = makeMinimalPsdBase64();

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server still starting; retry until timeout.
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Server at ${url} did not start`);
}

async function waitForSwPrecache(page) {
  await page.evaluate(async () => {
    while (!navigator.serviceWorker.controller) {
      await new Promise((r) => setTimeout(r, 20));
    }
    const manifest = await (await fetch('./precache-manifest.json')).json();
    const absUrls = manifest.map((u) => new URL(u, location.origin + '/').href);
    while (true) {
      const ok = await new Promise((resolve) => {
        const ch = new MessageChannel();
        ch.port1.onmessage = (ev) => resolve(ev.data === true);
        navigator.serviceWorker.controller.postMessage(
          { type: 'GIMPSHOP_PRELOAD_CACHED', urls: absUrls },
          [ch.port2],
        );
      });
      if (ok) break;
      await new Promise((r) => setTimeout(r, 30));
    }
  });
}

async function openSampleEditor(page, { enterPro = false } = {}) {
  await page.waitForFunction(() => Boolean(window.gimpshopAutomation), null, { timeout: 30000 });
  await page.getByRole('button', { name: 'Open the layered sample document' }).click();
  await page.waitForFunction(
    () => window.gimpshopAutomation?.getStatus()?.structure?.layerCount === 7,
    null,
    { timeout: 30000 },
  );
  await page.locator('[data-document-state="ready"]').first().waitFor({ state: 'visible', timeout: 30000 });
  if (enterPro) {
    const toggle = page.locator('button[data-experience-mode="essentials"]');
    if (await toggle.isVisible()) {
      await toggle.click();
      await page.waitForFunction(() => document.documentElement.getAttribute('data-experience') === 'pro');
    }
    await page.locator('[data-agent-run-topbar-shortcut]').waitFor({ state: 'visible' });
  }
  // Settle two frames so idle work has completed before throttling
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

async function openSmallPngDocument(page) {
  await page.waitForFunction(() => Boolean(window.gimpshopAutomation), null, { timeout: 30000 });
  await page.evaluate(async (b64) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const file = new File([bytes], 'subject-probe.png', { type: 'image/png' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const target = document.getElementById('project-hub') || document.getElementById('canvas-workspace');
    target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, PNG_FIXTURES[0]);
  await page.waitForFunction(
    () => window.gimpshopAutomation?.getStatus()?.document !== null,
    null,
    { timeout: 30000 },
  );
  await page.locator('[data-document-state="ready"]').first().waitFor({ state: 'visible', timeout: 30000 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

async function seedThreePhotoProject(page) {
  await page.waitForFunction(() => Boolean(window.gimpshopAutomation), null, { timeout: 30000 });
  const projectId = await page.evaluate(async () => {
    const p = await window.gimpshopAutomation.createProject('MethodsBench');
    return p.id;
  });
  const detailSel = `[data-project-detail="${projectId}"]`;
  const detail = page.locator(detailSel);
  if (!(await detail.isVisible())) {
    const nav = page.locator('[data-hub-nav="projects"]');
    if (await nav.isVisible()) await nav.click();
    await page.locator(`[data-project-card="${projectId}"]`).click();
    await detail.waitFor({ state: 'visible' });
  }
  await page.evaluate(
    async ({ sel, pngs }) => {
      const el = document.querySelector(sel);
      const dt = new DataTransfer();
      pngs.forEach((b64, idx) => {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        dt.items.add(new File([bytes], `prod-${idx + 1}.png`, { type: 'image/png' }));
      });
      el.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    },
    { sel: detailSel, pngs: PNG_FIXTURES },
  );
  await page.waitForFunction(
    () => {
      const btn = document.querySelector('[data-project-methods-open="true"]');
      return Boolean(btn && btn.getAttribute('aria-disabled') === null);
    },
    null,
    { timeout: 30000 },
  );
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

const SURFACES = [
  {
    id: 'ask',
    label: 'Ask (agent-lazy/agent-run-*.js)',
    ownGzipKb: 352.34,
    closureGzipKb: 687.2,
    initPage: async () => {},
    setup: async (page) => {
      await openSampleEditor(page, { enterPro: true });
    },
    triggerAndMeasure: async (page) => {
      await page.evaluate(() => {
        window.__firstUseReady = null;
        window.__firstUseStart = performance.now();
        const check = () => {
          const el = document.querySelector('[data-ask-composer="true"]');
          if (el && el.getBoundingClientRect().height > 0 && window.__firstUseReady === null) {
            requestAnimationFrame(() => {
              if (window.__firstUseReady === null) {
                window.__firstUseReady = performance.now() - window.__firstUseStart;
              }
            });
          }
        };
        const obs = new MutationObserver(check);
        obs.observe(document.body, { childList: true, subtree: true, attributes: true });
        window.__firstUseObs = obs;
      });
      await page.locator('[data-agent-run-topbar-shortcut]').click();
      await page.waitForFunction(() => typeof window.__firstUseReady === 'number', null, { timeout: 30000 });
      return page.evaluate(() => {
        window.__firstUseObs?.disconnect();
        return window.__firstUseReady;
      });
    },
  },
  {
    id: 'photoshop_psd',
    label: 'Photoshop PSD Codec (photoshop-vendor-lazy + photoshop-lazy)',
    ownGzipKb: 69.04,
    closureGzipKb: 90.33,
    initPage: async () => {},
    setup: async (page) => {
      await page.waitForFunction(() => Boolean(window.gimpshopAutomation), null, { timeout: 30000 });
      await page.locator('#project-hub').waitFor({ state: 'visible' });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    },
    triggerAndMeasure: async (page) => {
      return page.evaluate(async (psdB64) => {
        const bin = atob(psdB64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const file = new File([bytes], 'tiny-probe.psd', { type: 'image/vnd.adobe.photoshop' });
        const dt = new DataTransfer();
        dt.items.add(file);
        const target = document.getElementById('project-hub') || document.getElementById('canvas-workspace');
        const t0 = performance.now();
        target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
        target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
        const deadline = performance.now() + 20000;
        while (window.gimpshopAutomation?.getStatus()?.document?.name !== 'tiny-probe') {
          if (performance.now() > deadline) {
            throw new Error(`PSD open timed out; status=${JSON.stringify(window.gimpshopAutomation?.getStatus()?.document)}`);
          }
          await new Promise((r) => setTimeout(r, 5));
        }
        await new Promise((r) => requestAnimationFrame(r));
        return performance.now() - t0;
      }, PSD_FIXTURE_B64);
    },
  },
  {
    id: 'project_methods',
    label: 'Make These Consistent (project-methods-lazy/project-methods-*.js)',
    ownGzipKb: 65.03,
    closureGzipKb: 687.2,
    initPage: async () => {},
    setup: async (page, isReload) => {
      if (!isReload) {
        await seedThreePhotoProject(page);
      } else {
        await page.waitForFunction(() => Boolean(window.gimpshopAutomation), null, { timeout: 30000 });
        const projects = await page.evaluate(() => window.gimpshopAutomation.listProjects());
        const id = projects[0].id;
        const detail = page.locator(`[data-project-detail="${id}"]`);
        if (!(await detail.isVisible())) {
          const nav = page.locator('[data-hub-nav="projects"]');
          if (await nav.isVisible()) await nav.click();
          await page.locator(`[data-project-card="${id}"]`).click();
          await detail.waitFor({ state: 'visible' });
        }
        await page.waitForFunction(
          () => {
            const btn = document.querySelector('[data-project-methods-open="true"]');
            return Boolean(btn && btn.getAttribute('aria-disabled') === null);
          },
          null,
          { timeout: 30000 },
        );
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      }
    },
    triggerAndMeasure: async (page) => {
      await page.evaluate(() => {
        window.__firstUseReady = null;
        window.__firstUseStart = performance.now();
        const check = () => {
          const el = document.querySelector('[data-project-methods-view]');
          if (el && el.getBoundingClientRect().height > 0 && window.__firstUseReady === null) {
            requestAnimationFrame(() => {
              if (window.__firstUseReady === null) {
                window.__firstUseReady = performance.now() - window.__firstUseStart;
              }
            });
          }
        };
        const obs = new MutationObserver(check);
        obs.observe(document.body, { childList: true, subtree: true, attributes: true });
        window.__firstUseObs = obs;
      });
      await page.locator('[data-project-methods-open="true"]').click();
      await page.waitForFunction(() => typeof window.__firstUseReady === 'number', null, { timeout: 30000 });
      return page.evaluate(() => {
        window.__firstUseObs?.disconnect();
        return window.__firstUseReady;
      });
    },
  },
  {
    id: 'export_dialog',
    label: 'Export Dialog (export-dialog-lazy/export-dialog-*.js)',
    ownGzipKb: 40.13,
    closureGzipKb: 40.13,
    initPage: async () => {},
    setup: async (page) => {
      await openSampleEditor(page);
      await page.getByRole('button', { name: 'File', exact: true }).click();
      await page.getByRole('menuitem', { name: /Export for Web/ }).waitFor({ state: 'visible' });
    },
    triggerAndMeasure: async (page) => {
      await page.evaluate(() => {
        window.__firstUseReady = null;
        window.__firstUseStart = performance.now();
        const check = () => {
          const dlg = document.querySelector('[role="dialog"]');
          if (dlg && dlg.getBoundingClientRect().height > 0 && window.__firstUseReady === null) {
            requestAnimationFrame(() => {
              if (window.__firstUseReady === null) {
                window.__firstUseReady = performance.now() - window.__firstUseStart;
              }
            });
          }
        };
        const obs = new MutationObserver(check);
        obs.observe(document.body, { childList: true, subtree: true, attributes: true });
        window.__firstUseObs = obs;
      });
      await page.getByRole('menuitem', { name: /Export for Web/ }).click();
      await page.waitForFunction(() => typeof window.__firstUseReady === 'number', null, { timeout: 30000 });
      return page.evaluate(() => {
        window.__firstUseObs?.disconnect();
        return window.__firstUseReady;
      });
    },
  },
  {
    id: 'local_segmentation',
    label: 'Select Subject (segmentation-lazy/segmentation-worker-math + local-segmentation)',
    ownGzipKb: 37.28,
    closureGzipKb: 53.89,
    initPage: async (page) => {
      // Suppress idle warm in useSubjectSelectionCommand.ts so cold open truly fetches segmentation-lazy/
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'deviceMemory', { get: () => 4, configurable: true });
      });
    },
    setup: async (page) => {
      await openSmallPngDocument(page);
      await page.getByRole('button', { name: 'Select', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Subject', exact: true }).waitFor({ state: 'visible' });
    },
    triggerAndMeasure: async (page) => {
      await page.evaluate(() => {
        window.__firstUseStart = performance.now();
      });
      await page.getByRole('menuitem', { name: 'Subject', exact: true }).click();
      await page.waitForFunction(
        () => Boolean(window.gimpshopAutomation?.getStatus()?.selection?.active),
        null,
        { timeout: 30000 },
      );
      return page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => r(performance.now() - window.__firstUseStart))),
      );
    },
  },
  {
    id: 'creative_studio',
    label: 'Creative Studio (creative-studio-lazy/creative-studio-artifacts + root)',
    ownGzipKb: 30.16,
    closureGzipKb: 36.8,
    initPage: async () => {},
    setup: async (page) => {
      await openSampleEditor(page);
      await page.getByRole('button', { name: 'Window', exact: true }).click();
      await page.getByRole('menuitem', { name: /Creative Studio/ }).waitFor({ state: 'visible' });
    },
    triggerAndMeasure: async (page) => {
      await page.evaluate(() => {
        window.__firstUseReady = null;
        window.__firstUseStart = performance.now();
        const check = () => {
          const el = document.querySelector('[data-creative-studio-root="true"][aria-hidden="false"]');
          if (el && el.getBoundingClientRect().height > 0 && window.__firstUseReady === null) {
            requestAnimationFrame(() => {
              if (window.__firstUseReady === null) {
                window.__firstUseReady = performance.now() - window.__firstUseStart;
              }
            });
          }
        };
        const obs = new MutationObserver(check);
        obs.observe(document.body, { childList: true, subtree: true, attributes: true });
        window.__firstUseObs = obs;
      });
      await page.getByRole('menuitem', { name: /Creative Studio/ }).click();
      await page.waitForFunction(() => typeof window.__firstUseReady === 'number', null, { timeout: 30000 });
      return page.evaluate(() => {
        window.__firstUseObs?.disconnect();
        return window.__firstUseReady;
      });
    },
  },
];

const outPath = resolve(process.argv[2]);

const server = spawn(
  process.execPath,
  ['./node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
  { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] },
);

try {
  await waitForServer(ORIGIN);
  const browser = await chromium.launch(headlessLaunchOptions({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }));

  try {
    const output = {
      measuredAt: new Date().toISOString(),
      node: process.version,
      runsPerCell: RUNS,
      surfaces: {},
    };

    for (const surface of SURFACES) {
      output.surfaces[surface.id] = {
        id: surface.id,
        label: surface.label,
        ownGzipKb: surface.ownGzipKb,
        closureGzipKb: surface.closureGzipKb,
        profiles: {},
      };

      for (const profile of PROFILES) {
        const coldPauses = [];
        const warmPauses = [];
        const coldFetchedBytes = [];
        const coldFetchedChunkCounts = [];
        let sampleColdChunkPaths = [];

        for (let runIdx = 0; runIdx < RUNS; runIdx++) {
          const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
          try {
            const page = await context.newPage();
            await surface.initPage(page);
            await page.addInitScript(() => {
              window.localStorage.setItem('gimpshop:experienceMode', 'essentials');
              window.localStorage.setItem('gimpshop:showAskOnPhotoOpen', 'false');
            });

            const cdp = await context.newCDPSession(page);
            await cdp.send('Network.enable');

            await page.goto(ORIGIN, { waitUntil: 'load' });
            await waitForSwPrecache(page);
            await surface.setup(page, false);

            // Track lazy JS requests during COLD click
            const lazyPaths = new Set();
            const allClickJsPaths = new Set();
            const onPageReq = (req) => {
              const p = new URL(req.url()).pathname.replace(/^\//, '');
              if (p.endsWith('.js') && p !== 'sw.js') {
                allClickJsPaths.add(p);
                if (!p.startsWith('assets/')) lazyPaths.add(p);
              }
            };
            page.on('request', onPageReq);

            // Apply throttling right before the COLD click
            await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpuRate });
            if (profile.network) await cdp.send('Network.emulateNetworkConditions', profile.network);

            const coldMs = await surface.triggerAndMeasure(page);
            await new Promise((r) => setTimeout(r, 40));
            page.off('request', onPageReq);

            const nonAssetJs = [...lazyPaths].sort();
            const netBytes = nonAssetJs.reduce(
              (s, rel) => s + gzipSync(readFileSync(resolve(process.cwd(), 'dist', rel))).byteLength,
              0,
            );
            coldPauses.push(coldMs);
            coldFetchedBytes.push(netBytes);
            coldFetchedChunkCounts.push(nonAssetJs.length);
            if (runIdx === 0) sampleColdChunkPaths = nonAssetJs;

            // Reset throttling for fast reload setup
            await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
            await cdp.send('Network.emulateNetworkConditions', {
              offline: false,
              latency: 0,
              downloadThroughput: -1,
              uploadThroughput: -1,
            });

            // Reload page so V8 module map is fresh while SW cache holds the first-use chunks
            await page.reload({ waitUntil: 'load' });
            await surface.setup(page, true);

            // Re-apply throttling right before the WARM click
            await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpuRate });
            if (profile.network) await cdp.send('Network.emulateNetworkConditions', profile.network);

            const warmMs = await surface.triggerAndMeasure(page);
            warmPauses.push(warmMs);
          } finally {
            await context.close();
          }
        }

        const cell = {
          coldMs: stats(coldPauses),
          warmMs: stats(warmPauses),
          coldFetchedGzipBytes: stats(coldFetchedBytes),
          coldFetchedChunkCount: stats(coldFetchedChunkCounts),
          sampleColdChunkPaths,
        };
        output.surfaces[surface.id].profiles[profile.id] = cell;
        console.log(
          `[${surface.id.padEnd(18)} | ${profile.id.padEnd(11)}] cold=${cell.coldMs.median.toFixed(1).padStart(6)}ms (${cell.coldMs.min.toFixed(0)}-${cell.coldMs.max.toFixed(0)}ms, ${(cell.coldFetchedGzipBytes.median / 1000).toFixed(1)}kB / ${cell.coldFetchedChunkCount.median} chunks) | warm=${cell.warmMs.median.toFixed(1).padStart(6)}ms (${cell.warmMs.min.toFixed(0)}-${cell.warmMs.max.toFixed(0)}ms)`,
        );
      }
    }

    writeFileSync(outPath, JSON.stringify(output, null, 2) + '\n');
    console.log(`\nSaved first-use pause results to ${outPath}`);
  } finally {
    await browser.close();
  }
} finally {
  server.kill('SIGTERM');
}
