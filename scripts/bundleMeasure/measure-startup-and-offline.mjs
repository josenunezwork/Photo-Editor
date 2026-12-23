import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(resolve(process.cwd(), 'package.json'));
const { chromium } = require('@playwright/test');

const PORT = 5394;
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
  {
    id: 'slow',
    label: 'Slow laptop / link (6x CPU, 5 Mbps down / 2 Mbps up / 100 ms RTT)',
    cpuRate: 6,
    network: {
      offline: false,
      latency: 100,
      downloadThroughput: (5 * 1_000_000) / 8,
      uploadThroughput: (2 * 1_000_000) / 8,
    },
  },
];

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const median = n % 2 === 1 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const q1 = sorted[Math.floor((n - 1) * 0.25)];
  const q3 = sorted[Math.ceil((n - 1) * 0.75)];
  const min = sorted[0];
  const max = sorted[n - 1];
  return {
    median: Number(median.toFixed(2)),
    min: Number(min.toFixed(2)),
    max: Number(max.toFixed(2)),
    iqr: Number((q3 - q1).toFixed(2)),
    q1: Number(q1.toFixed(2)),
    q3: Number(q3.toFixed(2)),
    samples: sorted.map((v) => Number(v.toFixed(2))),
  };
}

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

async function readTraceEvents(cdp) {
  const stream = await new Promise((res) => {
    cdp.once('Tracing.tracingComplete', (ev) => res(ev.stream));
    cdp.send('Tracing.end');
  });
  let raw = '';
  while (true) {
    const chunk = await cdp.send('IO.read', { handle: stream });
    raw += chunk.data;
    if (chunk.eof) break;
  }
  await cdp.send('IO.close', { handle: stream });
  return JSON.parse(raw).traceEvents || [];
}

function summarizeMainThreadTrace(events) {
  let mainPid = null;
  let mainTid = null;
  for (const e of events) {
    if (e.name === 'thread_name' && e.args?.name === 'CrRendererMain') {
      mainPid = e.pid;
      mainTid = e.tid;
      break;
    }
  }
  const mainEvents = events.filter((e) => (mainTid === null || (e.pid === mainPid && e.tid === mainTid)) && e.dur);
  const evalModEvents = mainEvents
    .filter((e) => e.name === 'v8.evaluateModule')
    .sort((a, b) => a.ts - b.ts);
  // First v8.evaluateModule on CrRendererMain is the linked boot ESM graph (entry + 15 modulepreloads).
  const bootEvalModuleMs = evalModEvents.length > 0 ? evalModEvents[0].dur / 1000 : 0;
  const allEvalModuleMs = evalModEvents.reduce((s, e) => s + e.dur / 1000, 0);
  const compileCodeMs = mainEvents
    .filter((e) => e.name === 'V8.CompileCode' || e.name === 'v8.compile' || e.name === 'v8.compileModule')
    .reduce((s, e) => s + e.dur / 1000, 0);
  return {
    bootEvalModuleMs: Number(bootEvalModuleMs.toFixed(2)),
    allEvalModuleMs: Number(allEvalModuleMs.toFixed(2)),
    mainCompileMs: Number(compileCodeMs.toFixed(2)),
    evalModuleBreakdownMs: evalModEvents.map((e) => Number((e.dur / 1000).toFixed(2))),
  };
}

const outPath = resolve(process.argv[2]);

const server = spawn(
  process.execPath,
  ['./node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
  { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] },
);

try {
  await waitForServer(ORIGIN);
  const distHtml = await (await fetch(ORIGIN)).text();
  const entryFile = /<script\b(?=[^>]*\btype=["']module["'])[^>]*\bsrc=["']([^"']+\.js)["']/i.exec(distHtml)[1].replace(/^\.\//, '');
  const bootPreloads = [...distHtml.matchAll(/<link\b[^>]*\brel=["']modulepreload["'][^>]*\bhref=["']([^"']+\.js)["']/gi)].map(
    (m) => m[1].replace(/^\.\//, ''),
  );
  const editorCoreFile = bootPreloads.find((f) => f.includes('editor-core-'));

  const browser = await chromium.launch({
    headless: true,
    args: ['--enable-webgl', '--ignore-gpu-blocklist'],
  });

  try {
    const results = {
      measuredAt: new Date().toISOString(),
      node: process.version,
      zlib: process.versions.zlib,
      viewport: { width: 1440, height: 900 },
      runsPerProfile: RUNS,
      profiles: {},
      isolatedModuleEval: {},
    };

    for (const profile of PROFILES) {
      console.log(`\n=== Measuring profile: ${profile.id} (${RUNS} runs) ===`);
      const coldRuns = [];
      const warmRuns = [];
      const offlineRuns = [];

      for (let runIdx = 0; runIdx < RUNS; runIdx++) {
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        try {
          const page = await context.newPage();
          await page.addInitScript(() => {
            window.__marks = {};
            const check = () => {
              if (!window.__marks.hubInteractiveDom) {
                const hub = document.getElementById('project-hub');
                const btn =
                  hub &&
                  [...hub.querySelectorAll('button')].find(
                    (b) =>
                      !b.disabled &&
                      /Open the layered sample document|Choose Photo/i.test(
                        (b.textContent || '') + ' ' + (b.getAttribute('aria-label') || ''),
                      ),
                  );
                if (hub && btn) {
                  window.__marks.hubInteractiveDom = performance.now();
                  requestAnimationFrame(() => {
                    if (!window.__marks.hubInteractiveFrame) {
                      window.__marks.hubInteractiveFrame = performance.now();
                    }
                  });
                }
              }
              if (!window.__marks.bridgeReady && window.gimpshopAutomation && document.getElementById('project-hub')) {
                window.__marks.bridgeReady = performance.now();
              }
            };
            const obs = new MutationObserver(check);
            window.addEventListener('DOMContentLoaded', () => {
              check();
              obs.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
            });
            const timer = setInterval(() => {
              check();
              if (window.__marks.hubInteractiveFrame && window.__marks.bridgeReady) clearInterval(timer);
            }, 10);
          });

          const cdp = await context.newCDPSession(page);
          await cdp.send('Network.enable');
          await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
          await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpuRate });
          if (profile.network) {
            await cdp.send('Network.emulateNetworkConditions', profile.network);
          }

          let navStartCdpTs = null;
          const reqs = new Map();
          cdp.on('Network.requestWillBeSent', (e) => {
            if (e.type === 'Document' && navStartCdpTs === null) navStartCdpTs = e.timestamp;
            reqs.set(e.requestId, {
              url: e.request.url,
              type: e.type,
              startTs: e.timestamp,
              endTs: null,
              encodedBytes: 0,
              fromSW: false,
            });
          });
          cdp.on('Network.responseReceived', (e) => {
            const r = reqs.get(e.requestId);
            if (r) r.fromSW = Boolean(e.response.fromServiceWorker);
          });
          cdp.on('Network.loadingFinished', (e) => {
            const r = reqs.get(e.requestId);
            if (r) {
              r.encodedBytes = e.encodedDataLength;
              r.endTs = e.timestamp;
            }
          });

          // --- PASS 1: COLD (NO SW, CACHE DISABLED) ---
          await cdp.send('Tracing.start', {
            categories: 'devtools.timeline,v8.execute',
            transferMode: 'ReturnAsStream',
          });

          await page.goto(ORIGIN, { waitUntil: 'load', timeout: 60000 });
          await page.waitForFunction(
            () => window.__marks?.hubInteractiveFrame && window.__marks?.bridgeReady,
            null,
            { timeout: 60000 },
          );

          const coldPerf = await page.evaluate(() => {
            const fcp =
              performance.getEntriesByType('paint').find((e) => e.name === 'first-contentful-paint')?.startTime ??
              null;
            const nav = performance.getEntriesByType('navigation')[0];
            const resources = performance.getEntriesByType('resource').map((r) => ({
              path: new URL(r.name).pathname,
              transferSize: r.transferSize,
              encodedBodySize: r.encodedBodySize,
              decodedBodySize: r.decodedBodySize,
              responseEnd: r.responseEnd,
            }));
            const atPoint = (tMs) => {
              const done = resources.filter((r) => r.responseEnd <= tMs + 1);
              return {
                requests: done.length + 1, // +1 for document
                encodedBytes: (nav?.encodedBodySize ?? 0) + done.reduce((s, r) => s + r.encodedBodySize, 0),
                transferBytes: (nav?.transferSize ?? 0) + done.reduce((s, r) => s + r.transferSize, 0),
                decodedBytes: (nav?.decodedBodySize ?? 0) + done.reduce((s, r) => s + r.decodedBodySize, 0),
              };
            };
            const marks = window.__marks;
            return {
              fcpMs: fcp,
              hubInteractiveDomMs: marks.hubInteractiveDom,
              hubInteractiveMs: marks.hubInteractiveFrame,
              bridgeReadyMs: marks.bridgeReady,
              atFcp: fcp !== null ? atPoint(fcp) : null,
              atHubInteractive: atPoint(marks.hubInteractiveFrame),
              atBridgeReady: atPoint(marks.bridgeReady),
            };
          });

          const coldTrace = summarizeMainThreadTrace(await readTraceEvents(cdp));

          // Wait for Service Worker precache completion (Time-to-offline-ready)
          const swOffline = await page.evaluate(async () => {
            while (!navigator.serviceWorker.controller) {
              await new Promise((r) => setTimeout(r, 20));
            }
            const controllerMs = performance.now();
            const manifest = await (await fetch('./precache-manifest.json')).json();
            // The worker keeps the page once, as `./`, and never answers yes for its second name.
            const absUrls = manifest.filter((u) => u !== './index.html').map((u) => new URL(u, location.origin + '/').href);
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
              await new Promise((r) => setTimeout(r, 40));
            }
            const verifiedOfflineReadyMs = performance.now();
            const est = await navigator.storage.estimate();
            return {
              controllerMs,
              verifiedOfflineReadyMs,
              manifestCount: absUrls.length,
              storageUsageBytes: est.usage ?? 0,
            };
          });

          const totalColdWireBytes = [...reqs.values()].reduce((s, r) => s + r.encodedBytes, 0);

          coldRuns.push({
            ...coldPerf,
            ...coldTrace,
            totalColdWireBytes,
          });
          offlineRuns.push({
            ...swOffline,
            totalColdWireBytes,
          });

          // --- PASS 2: WARM (SERVICE WORKER INSTALLED & CONTROLLING) ---
          await cdp.send('Network.setCacheDisabled', { cacheDisabled: false });
          reqs.clear();
          navStartCdpTs = null;
          await cdp.send('Tracing.start', {
            categories: 'devtools.timeline,v8.execute',
            transferMode: 'ReturnAsStream',
          });

          await page.reload({ waitUntil: 'load', timeout: 60000 });
          await page.waitForFunction(
            () => window.__marks?.hubInteractiveFrame && window.__marks?.bridgeReady,
            null,
            { timeout: 60000 },
          );

          const warmPerf = await page.evaluate(() => {
            const fcp =
              performance.getEntriesByType('paint').find((e) => e.name === 'first-contentful-paint')?.startTime ??
              null;
            const marks = window.__marks;
            return {
              fcpMs: fcp,
              hubInteractiveDomMs: marks.hubInteractiveDom,
              hubInteractiveMs: marks.hubInteractiveFrame,
              bridgeReadyMs: marks.bridgeReady,
              swControlled: navigator.serviceWorker.controller !== null,
            };
          });
          const warmTrace = summarizeMainThreadTrace(await readTraceEvents(cdp));
          const warmReqList = [...reqs.values()];
          warmRuns.push({
            ...warmPerf,
            ...warmTrace,
            requestCount: warmReqList.length,
            fromSwCount: warmReqList.filter((r) => r.fromSW).length,
            wireBytes: warmReqList.reduce((s, r) => s + r.encodedBytes, 0),
          });

          console.log(
            `  [${profile.id} run ${runIdx + 1}/${RUNS}] cold: FCP=${coldPerf.fcpMs?.toFixed(0)}ms hub=${coldPerf.hubInteractiveMs?.toFixed(0)}ms bridge=${coldPerf.bridgeReadyMs?.toFixed(0)}ms bootEval=${coldTrace.bootEvalModuleMs}ms | offline=${swOffline.verifiedOfflineReadyMs.toFixed(0)}ms (${(swOffline.storageUsageBytes / 1e6).toFixed(2)}MB) | warmSW: FCP=${warmPerf.fcpMs?.toFixed(0)}ms hub=${warmPerf.hubInteractiveMs?.toFixed(0)}ms (${warmReqList.filter((r) => r.fromSW).length}/${warmReqList.length} SW)`,
          );
        } finally {
          await context.close();
        }
      }

      results.profiles[profile.id] = {
        meta: profile,
        cold: {
          fcpMs: stats(coldRuns.map((r) => r.fcpMs)),
          hubInteractiveMs: stats(coldRuns.map((r) => r.hubInteractiveMs)),
          hubInteractiveDomMs: stats(coldRuns.map((r) => r.hubInteractiveDomMs)),
          bridgeReadyMs: stats(coldRuns.map((r) => r.bridgeReadyMs)),
          bootEvalModuleMs: stats(coldRuns.map((r) => r.bootEvalModuleMs)),
          allEvalModuleMs: stats(coldRuns.map((r) => r.allEvalModuleMs)),
          mainCompileMs: stats(coldRuns.map((r) => r.mainCompileMs)),
          bytesAtFcpGzip: stats(coldRuns.map((r) => r.atFcp?.encodedBytes ?? 0)),
          requestsAtFcp: stats(coldRuns.map((r) => r.atFcp?.requests ?? 0)),
          bytesAtHubGzip: stats(coldRuns.map((r) => r.atHubInteractive.encodedBytes)),
          requestsAtHub: stats(coldRuns.map((r) => r.atHubInteractive.requests)),
          bytesAtBridgeGzip: stats(coldRuns.map((r) => r.atBridgeReady.encodedBytes)),
          requestsAtBridge: stats(coldRuns.map((r) => r.atBridgeReady.requests)),
          runs: coldRuns,
        },
        warmSw: {
          fcpMs: stats(warmRuns.map((r) => r.fcpMs)),
          hubInteractiveMs: stats(warmRuns.map((r) => r.hubInteractiveMs)),
          bridgeReadyMs: stats(warmRuns.map((r) => r.bridgeReadyMs)),
          bootEvalModuleMs: stats(warmRuns.map((r) => r.bootEvalModuleMs)),
          allEvalModuleMs: stats(warmRuns.map((r) => r.allEvalModuleMs)),
          requestCount: stats(warmRuns.map((r) => r.requestCount)),
          fromSwCount: stats(warmRuns.map((r) => r.fromSwCount)),
          runs: warmRuns,
        },
        offlineReady: {
          controllerMs: stats(offlineRuns.map((r) => r.controllerMs)),
          verifiedOfflineReadyMs: stats(offlineRuns.map((r) => r.verifiedOfflineReadyMs)),
          storageUsageBytes: stats(offlineRuns.map((r) => r.storageUsageBytes)),
          totalColdWireBytes: stats(offlineRuns.map((r) => r.totalColdWireBytes)),
          runs: offlineRuns,
        },
      };
    }

    // --- Isolated Entry vs Preloads V8 Evaluation Split (blank same-origin page) ---
    for (const profile of PROFILES) {
      const preloadEvalSamples = [];
      const entryOnlyEvalSamples = [];
      for (let i = 0; i < 5; i++) {
        const context = await browser.newContext({ serviceWorkers: 'block' });
        try {
          await context.route('http://127.0.0.1:5394/__blank__', (route) =>
            route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div>' }),
          );
          const page = await context.newPage();
          const cdp = await context.newCDPSession(page);
          await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpuRate });
          await page.goto(`${ORIGIN}/__blank__`);

          // 1. Preload all 15 boot chunks (without entry) and measure V8 eval
          await cdp.send('Tracing.start', { categories: 'devtools.timeline,v8.execute', transferMode: 'ReturnAsStream' });
          await page.evaluate(async (files) => {
            await Promise.all(files.map((f) => import('/' + f)));
          }, bootPreloads);
          const preloadTrace = summarizeMainThreadTrace(await readTraceEvents(cdp));
          preloadEvalSamples.push(preloadTrace.allEvalModuleMs);

          // 2. Now import entry chunk (whose static boot deps are already evaluated!) -> isolates entry-only eval!
          await cdp.send('Tracing.start', { categories: 'devtools.timeline,v8.execute', transferMode: 'ReturnAsStream' });
          await page.evaluate(async (entry) => {
            await import('/' + entry);
          }, entryFile);
          const entryTrace = summarizeMainThreadTrace(await readTraceEvents(cdp));
          entryOnlyEvalSamples.push(entryTrace.allEvalModuleMs);
        } finally {
          await context.close();
        }
      }
      results.isolatedModuleEval[profile.id] = {
        bootPreloadsEvalMs: stats(preloadEvalSamples),
        entryOnlyEvalMs: stats(entryOnlyEvalSamples),
        editorCoreFile,
        entryFile,
      };
      console.log(
        `[isolated eval ${profile.id}] bootPreloads (15 chunks, 367.52 kB gz)=${results.isolatedModuleEval[profile.id].bootPreloadsEvalMs.median}ms | entryOnly (${entryFile}, 285.63 kB gz)=${results.isolatedModuleEval[profile.id].entryOnlyEvalMs.median}ms`,
      );
    }

    writeFileSync(outPath, JSON.stringify(results, null, 2) + '\n');
    console.log(`\nSaved startup + offline results to ${outPath}`);
  } finally {
    await browser.close();
  }
} finally {
  server.kill('SIGTERM');
}
