import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import process from 'node:process';
import { PNG } from 'pngjs';

const root = resolve(process.env.PERF3_ROOT || fileURLToPath(new URL('../../../', import.meta.url)));
const evidence = resolve(process.env.PERF3_OUTPUT || '/private/tmp/photo-perf3-evidence');
const mode = process.env.PERF3_MODE || 'cas';
const tag = process.env.PERF3_TAG || `${mode}-${root.split('/').at(-1)}`;
const fixtureCase = JSON.parse(process.env.PERF3_CASE || '{"kind":"sample","shrinkPercent":8}');
const chromePath = process.env.PERF3_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const cacheDir = `${evidence}/cache-${tag}`;
const completionTimeout = Number(process.env.PERF3_COMPLETION_TIMEOUT || 120000);
await mkdir(cacheDir, { recursive: true });

const sourceFiles = ['src/lib/seamCarving.ts', 'src/ui/canvas/CanvasView.tsx', 'src/engine/Compositor.ts'];
const sourceSha256 = Object.fromEntries(await Promise.all(sourceFiles.map(async (path) => [
  path,
  createHash('sha256').update(await readFile(resolve(root, path))).digest('hex'),
])));

function profileTransform() {
  return {
    name: 'perf3-transform-only-seam-metrics',
    transform(code, id) {
      if (id.split('?')[0] !== resolve(root, 'src/lib/seamCarving.ts')) return undefined;
      const rename = (name) => {
        code = code.replace(`export function ${name}(`, `function __perf3_${name}(`);
      };
      rename('findLowestVerticalSeams');
      rename('seamCarve');
      rename('resampleBilinear');
      code += `\nexport function findLowestVerticalSeams(...args) {\n  const started = performance.now();\n  try { return __perf3_findLowestVerticalSeams(...args); }\n  finally { globalThis.__perf3Record?.('seam.find', performance.now() - started); }\n}\n`;
      code += `\nexport function seamCarve(...args) {\n  const started = performance.now();\n  try { return __perf3_seamCarve(...args); }\n  finally { globalThis.__perf3Record?.('seam.carve', performance.now() - started); }\n}\n`;
      code += `\nexport function resampleBilinear(...args) {\n  const started = performance.now();\n  try { return __perf3_resampleBilinear(...args); }\n  finally { globalThis.__perf3Record?.('seam.resample', performance.now() - started); }\n}\n`;
      return { code, map: null };
    },
  };
}

const server = await createServer({
  root,
  configFile: resolve(root, 'vite.config.ts'),
  cacheDir,
  logLevel: 'error',
  plugins: [profileTransform()],
  server: { host: '127.0.0.1', port: 0, watch: null, fs: { allow: [root, evidence] } },
});
await server.listen();
const origin = server.resolvedUrls.local[0];
const browserServer = await chromium.launchServer({
  headless: true,
  executablePath: chromePath,
  args: ['--enable-webgl', '--ignore-gpu-blocklist', '--use-angle=metal', '--window-size=1440,1000'],
});
const browser = await chromium.connect(browserServer.wsEndpoint());
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
page.on('console', (message) => console.error(`[browser:${message.type()}] ${message.text()}`));
page.on('pageerror', (error) => console.error(`[pageerror] ${error.message}`));

await page.addInitScript(() => {
  const data = { records: [], stages: [], gl: [], longTasks: [], raf: [], notices: [], noticeBefore: [], active: false, started: 0, submitStart: null, productionDone: null, visibleAt: null, stableAt: null, cancelIntendedAt: null, cancelDispatchAt: null, cancelClickedAt: null, cancelTerminalNoticeAt: null, cancelBusyGoneAt: null };
  window.__perf3Data = data;
  window.__perf3Record = (name, ms) => data.records.push({ name, ms });
  window.__perf3Stage = (name, ms) => data.stages.push({ name, ms });
  window.__perf3Begin = () => {
    data.records.length = 0; data.stages.length = 0; data.gl.length = 0; data.longTasks.length = 0; data.raf.length = 0; data.notices.length = 0;
    data.active = true; data.started = performance.now(); data.submitStart = null; data.productionDone = null; data.visibleAt = null; data.stableAt = null; data.cancelIntendedAt = null; data.cancelDispatchAt = null; data.cancelClickedAt = null; data.cancelTerminalNoticeAt = null; data.cancelBusyGoneAt = null;
  };
  window.__perf3End = () => { data.active = false; };
  window.__perf3ObserveLive = () => {
    data.noticeBefore = [...document.querySelectorAll('[role="status"], [aria-live]')].map((node) => node.textContent?.trim()).filter(Boolean);
    const scan = () => {
      for (const node of document.querySelectorAll('[role="status"], [aria-live]')) {
        const text = node.textContent?.trim();
        if (text && !data.notices.includes(text)) data.notices.push(text);
      }
    };
    scan();
    new MutationObserver(scan).observe(document.body, { subtree: true, childList: true, characterData: true });
  };
  if ('PerformanceObserver' in window) {
    try { new PerformanceObserver((list) => { for (const entry of list.getEntries()) if (data.active) data.longTasks.push({ start: entry.startTime, duration: entry.duration }); }).observe({ type: 'longtask', buffered: true }); } catch { /* browser may omit longtask */ }
  }
  let previous = 0;
  const frame = (now) => {
    if (data.active && previous) data.raf.push(now - previous);
    if (data.cancelDispatchAt !== null && data.cancelTerminalNoticeAt === null && data.notices.some((text) => text === 'Content-Aware Scale was cancelled.')) data.cancelTerminalNoticeAt = now;
    if (data.cancelTerminalNoticeAt !== null && data.cancelBusyGoneAt === null && ![...document.querySelectorAll('[role="status"]')].some((node) => node.textContent?.trim() === 'Content-Aware Scale…')) data.cancelBusyGoneAt = now;
    previous = now; requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  const wrap = (prototype, name, bytes) => {
    const original = prototype[name];
    if (!original) return;
    prototype[name] = function (...args) {
      const started = performance.now();
      try { return original.apply(this, args); }
      finally {
        if (data.active) data.gl.push({ name, ms: performance.now() - started, bytes: bytes(args) });
      }
    };
  };
  const byteCount = (args) => {
    const value = args.at(-1);
    return value && typeof value.byteLength === 'number' ? value.byteLength : null;
  };
  wrap(WebGL2RenderingContext.prototype, 'readPixels', byteCount);
  wrap(WebGL2RenderingContext.prototype, 'texImage2D', byteCount);
  wrap(WebGL2RenderingContext.prototype, 'texSubImage2D', byteCount);
  wrap(WebGL2RenderingContext.prototype, 'finish', () => null);
});

function status() { return page.evaluate(() => window.gimpshopAutomation?.getStatus()); }
async function waitFor(predicate, timeout = 60000, arg = undefined) {
  await page.waitForFunction(predicate, arg, { timeout });
}
async function stableCanvas() {
  let previous = null;
  let stable = 0;
  const started = performance.now();
  for (let i = 0; i < 200; i += 1) {
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const shot = await page.locator('#canvas-workspace > canvas[data-effect-comparison-active]').screenshot();
    const hash = createHash('sha256').update(shot).digest('hex');
    if (hash === previous) stable += 1; else stable = 0;
    if (stable >= 1) return { ms: performance.now() - started, hash };
    previous = hash;
  }
  throw new Error('canvas did not stabilize');
}
async function exportPngHash() {
  const downloadPromise = page.waitForEvent('download', { timeout: 30000 });
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Quick Export PNG', exact: true }).click();
  const download = await downloadPromise;
  const path = await download.path();
  if (!path) throw new Error('Quick Export PNG did not expose a completed download path');
  const bytes = await readFile(path);
  return { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.byteLength };
}
async function clickHistoryItem(kind) {
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: kind === 'undo' ? /^Undo(?:\s|$)/ : /^Redo(?:\s|$)/ }).click();
}
async function runCorrectedResamplerProbe() {
  return page.evaluate(async () => {
    const module = await import('/src/lib/seamCarving.ts?perf3-resampler-probe');
    const width = 1000;
    const height = 1000;
    const source = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < source.length; i += 1) source[i] = (i * 29 + (i >>> 7) * 13) & 255;
    const longTasks = [];
    let observer = null;
    if ('PerformanceObserver' in window) {
      try {
        observer = new PerformanceObserver((list) => { for (const entry of list.getEntries()) longTasks.push({ start: entry.startTime, duration: entry.duration }); });
        observer.observe({ type: 'longtask', buffered: true });
      } catch { observer = null; }
    }
    const runs = [];
    for (let repeat = 0; repeat < 3; repeat += 1) {
      const started = performance.now();
      const output = module.resampleBilinear({ width, height, data: source }, 2048, 2048);
      const digest = await crypto.subtle.digest('SHA-256', output.data);
      runs.push({ repeat: repeat + 1, elapsedMs: performance.now() - started, outputSha256: [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join(''), outputBytes: output.data.byteLength });
    }
    observer?.disconnect();
    return { helperOnly: true, source: { width, height }, target: { width: 2048, height: 2048 }, runs, longTasks };
  });
}
function processSample(pid) {
  try {
    const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,rss=,%cpu='], { encoding: 'utf8' }).trim().split('\n').map((line) => line.trim().split(/\s+/).map(Number));
    const children = new Map(rows.map(([child, parent, rss, cpu]) => [child, { parent, rss, cpu }]));
    const pids = new Set([pid]);
    for (let changed = true; changed;) {
      changed = false;
      for (const [child, row] of children) if (pids.has(row.parent) && !pids.has(child)) { pids.add(child); changed = true; }
    }
    const members = [...pids].map((id) => ({ pid: id, ...(children.get(id) ?? { rss: 0, cpu: 0 }) }));
    return { rssKb: members.reduce((total, row) => total + row.rss, 0), cpuPercent: members.reduce((total, row) => total + row.cpu, 0), processCount: members.length };
  } catch { return null; }
}

function pngFixture(width, height) {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = (y * width + x) * 4;
    png.data[i] = (x * 17 + y * 3) & 255;
    png.data[i + 1] = (x * 5 + y * 11) & 255;
    png.data[i + 2] = (x ^ y) & 255;
    png.data[i + 3] = (x + y) % 13 === 0 ? 0 : 255;
  }
  return PNG.sync.write(png);
}

async function setupApp() {
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.locator('#canvas-workspace').waitFor({ state: 'visible' });
  await waitFor(() => Boolean(window.gimpshopAutomation), 30000);
  if (fixtureCase.kind === 'png') {
    const width = Number(fixtureCase.width);
    const height = Number(fixtureCase.height);
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new Error('PERF3_CASE png requires positive integer width and height');
    await page.locator('input[type="file"]').first().setInputFiles({ name: `perf3-${width}x${height}.png`, mimeType: 'image/png', buffer: pngFixture(width, height) });
  } else {
    await page.getByRole('button', { name: 'Open the layered sample document' }).click();
  }
  await waitFor(() => Boolean(window.gimpshopAutomation?.getStatus?.().document), 30000);
  await page.evaluate(async () => { await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
}

async function runCas() {
  const before = await status();
  const sourceExport = await exportPngHash();
  const width = Number.isInteger(fixtureCase.targetWidth)
    ? fixtureCase.targetWidth
    : Math.max(1, before.document.width - Math.max(32, Math.round(before.document.width * (Number(fixtureCase.shrinkPercent) || 8) / 100)));
  const height = Number.isInteger(fixtureCase.targetHeight) ? fixtureCase.targetHeight : before.document.height;
  await page.getByRole('button', { name: 'Image', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Content-Aware Scale…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Content-Aware Scale' });
  await dialog.waitFor({ state: 'visible' });
  await dialog.getByRole('spinbutton', { name: 'W' }).fill(String(width));
  await dialog.getByRole('spinbutton', { name: 'H' }).fill(String(height));
  const pid = browserServer.process().pid;
  const samples = [];
  const sampler = setInterval(() => { const sample = processSample(pid); if (sample) samples.push({ t: Date.now(), ...sample }); }, 100);
  const cancelAfterMs = process.env.PERF3_CANCEL_AFTER_MS === undefined ? null : Math.max(0, Number(process.env.PERF3_CANCEL_AFTER_MS));
  await page.evaluate((delay) => {
    window.__perf3Begin();
    window.__perf3ObserveLive();
    const button = [...document.querySelectorAll('button')].find((node) => node.textContent?.trim() === 'Scale');
    button?.addEventListener('click', () => {
      window.__perf3Data.submitStart = performance.now();
      if (delay === null || !Number.isFinite(delay)) return;
      window.__perf3Data.cancelIntendedAt = window.__perf3Data.submitStart + delay;
      setTimeout(() => {
        window.__perf3Data.cancelDispatchAt = performance.now();
        const cancel = [...document.querySelectorAll('button')].find((node) => node.textContent?.trim() === 'Cancel Content-Aware Scale' || node.getAttribute('aria-label') === 'Cancel Content-Aware Scale');
        if (cancel instanceof HTMLElement) {
          cancel.click();
          window.__perf3Data.cancelClickedAt = performance.now();
        }
      }, delay);
    }, { once: true, capture: true });
  }, cancelAfterMs);
  await dialog.getByRole('button', { name: 'Scale', exact: true }).click();
  const cancellationRequested = cancelAfterMs !== null && Number.isFinite(cancelAfterMs);
  try {
    await waitFor((expected) => {
      const current = window.gimpshopAutomation?.getStatus?.();
      const published = current?.document?.width === expected.width
        && current?.document?.height === expected.height
        && current?.document?.revision >= expected.revision
        && current?.history?.undoCount >= expected.undoCount;
      const cancelled = expected.cancellation && window.__perf3Data?.cancelClickedAt !== null
        && current?.document?.width === expected.beforeWidth
        && current?.document?.height === expected.beforeHeight
        && current?.history?.undoCount === expected.beforeUndoCount;
      return published || cancelled;
    }, completionTimeout, { width, height, revision: before.document.revision + 1, undoCount: before.history.undoCount + 1, cancellation: cancellationRequested, beforeWidth: before.document.width, beforeHeight: before.document.height, beforeUndoCount: before.history.undoCount });
  } catch (error) {
    const failure = { tag, root, target: { width, height }, before, status: await status(), telemetry: await page.evaluate(() => window.__perf3Data), bodyText: (await page.locator('body').innerText()).slice(-4000), error: String(error) };
    await writeFile(`${evidence}/${tag}.failure.json`, JSON.stringify(failure, null, 2));
    throw error;
  }
  await page.evaluate(() => { window.__perf3Data.productionDone = performance.now(); });
  if (!cancellationRequested) {
    await waitFor((expected) => window.__perf3Data?.notices?.some((text) => (text.includes(String(expected.width)) && text.includes(String(expected.height))) || text.includes('Could not confirm Content-Aware Scale.')), 30000, { width, height });
  }
  await page.evaluate(() => { window.__perf3Data.visibleAt = performance.now(); });
  const cancellationClicked = await page.evaluate(() => window.__perf3Data.cancelClickedAt !== null);
  if (cancellationRequested && cancellationClicked) {
    await waitFor(() => window.__perf3Data?.cancelTerminalNoticeAt !== null && window.__perf3Data?.cancelBusyGoneAt !== null, 30000);
  }
  const after = await status();
  const canvas = await stableCanvas();
  await page.evaluate(() => { window.__perf3Data.stableAt = performance.now(); });
  const gpuFinishMs = await page.evaluate(() => {
    const canvas = document.querySelector('#canvas-workspace > canvas[data-effect-comparison-active]');
    const gl = canvas?.getContext('webgl2');
    if (!gl) return null;
    const started = performance.now(); gl.finish(); return performance.now() - started;
  });
  await page.evaluate(() => window.__perf3End());
  clearInterval(sampler);
  const telemetry = await page.evaluate(() => window.__perf3Data);
  const submitStart = telemetry.submitStart;
  const historyPublished = after.document.revision > before.document.revision && after.history.undoCount === before.history.undoCount + 1;
  const visibleSuccess = telemetry.notices.some((text) => text === `Content-Aware Scale resized the image to ${width} × ${height} px.` || text === `Content-aware scaled to ${width} x ${height}px`);
  const publicationFailure = telemetry.notices.some((text) => text.includes('Could not confirm Content-Aware Scale.'));
  const cancellationUnchanged = cancellationRequested
    && after.document.width === before.document.width
    && after.document.height === before.document.height
    && after.history.undoCount === before.history.undoCount;
  if (submitStart === null) throw new Error('Scale click was not observed by the in-page submit fence');
  if (!historyPublished && !cancellationUnchanged) throw new Error('Content-Aware Scale did not publish the expected document revision and History entry');
  if (!visibleSuccess && !publicationFailure && !cancellationUnchanged) throw new Error('Content-Aware Scale did not publish a terminal success or publication-failure notice');
  const sortedFrames = [...telemetry.raf].sort((a, b) => a - b);
  const frameP95 = sortedFrames.length ? sortedFrames[Math.min(sortedFrames.length - 1, Math.floor(sortedFrames.length * 0.95))] : 0;
  const longTaskTotalMs = telemetry.longTasks.reduce((total, entry) => total + entry.duration, 0);
  const longTaskOver50Ms = telemetry.longTasks.filter((entry) => entry.duration > 50).reduce((total, entry) => total + entry.duration, 0);
  const resultExport = await exportPngHash();
  let historyVerification = null;
  if (process.env.PERF3_VERIFY_HISTORY !== '0' && !cancellationUnchanged) {
    await clickHistoryItem('undo');
    await waitFor((expected) => {
      const current = window.gimpshopAutomation?.getStatus?.();
      return current?.document?.width === expected.width && current?.document?.height === expected.height && current?.history?.undoCount === expected.undoCount;
    }, 30000, { width: before.document.width, height: before.document.height, undoCount: before.history.undoCount });
    const undoExport = await exportPngHash();
    await clickHistoryItem('redo');
    await waitFor((expected) => {
      const current = window.gimpshopAutomation?.getStatus?.();
      return current?.document?.width === expected.width && current?.document?.height === expected.height && current?.history?.undoCount === expected.undoCount;
    }, 30000, { width, height, undoCount: before.history.undoCount + 1 });
    const redoExport = await exportPngHash();
    historyVerification = {
      undoReturnedToSource: undoExport.sha256 === sourceExport.sha256,
      redoReturnedToResult: redoExport.sha256 === resultExport.sha256,
      sourceExport,
      undoExport,
      resultExport,
      redoExport,
    };
    if (!historyVerification.undoReturnedToSource || !historyVerification.redoReturnedToResult) throw new Error('Content-Aware Scale Undo/Redo export hashes did not round-trip exactly');
  }
  return {
    case: `cas-${fixtureCase.kind}-${before.document.width}x${before.document.height}-to-${width}x${height}`,
    target: { width, height },
    before: { document: before.document, history: before.history },
    after: { document: after.document, history: after.history },
    elapsedMs: { submitToProductionDone: telemetry.productionDone - submitStart, submitToVisibleSuccess: telemetry.visibleAt - submitStart, submitToStableCanvas: telemetry.stableAt - submitStart },
    visibleSuccess,
    publicationFeedback: cancellationUnchanged ? 'cancelled' : publicationFailure ? 'baseline-publication-failure' : visibleSuccess ? 'success' : 'unknown-terminal',
    historyPublished,
    stableCanvas: canvas,
    export: { source: sourceExport, result: resultExport },
    historyVerification,
    gpuFinishMs,
    stages: telemetry.stages,
    stageBreakdown: 'full-app seam stage instrumentation intentionally omitted; use the separate corrected-kernel receipt for energy/DP/backtrack/compact',
    records: telemetry.records,
    liveNotices: telemetry.notices,
    gl: telemetry.gl,
    responsiveness: { longTasks: telemetry.longTasks, longTaskTotalMs, longTaskOver50Ms, raf: telemetry.raf, maxFrameMs: Math.max(0, ...telemetry.raf), frameP95Ms: frameP95 },
    memory: { samples, peakRssKb: Math.max(0, ...samples.map((sample) => sample.rssKb)), peakCpuPercent: Math.max(0, ...samples.map((sample) => sample.cpuPercent)), sampleScope: 'Chrome parent plus all descendant renderer/GPU/utility/worker processes' },
    cancellation: cancellationRequested ? {
      requested: true,
      requestedAfterMs: cancelAfterMs,
      clicked: telemetry.cancelClickedAt !== null,
      intendedDispatchAt: telemetry.cancelIntendedAt,
      actualDispatchAt: telemetry.cancelDispatchAt,
      clickAt: telemetry.cancelClickedAt,
      dispatchLatencyMs: telemetry.cancelClickedAt === null || telemetry.cancelDispatchAt === null ? null : telemetry.cancelClickedAt - telemetry.cancelDispatchAt,
      terminalNoticeAt: telemetry.cancelTerminalNoticeAt,
      busyGoneAt: telemetry.cancelBusyGoneAt,
      historyUnchanged: cancellationUnchanged,
      inputBufferPreserved: cancellationUnchanged && resultExport.sha256 === sourceExport.sha256,
      outcome: cancellationUnchanged ? 'cancelled-before-publication' : 'completed-or-cancel-was-too-late',
    } : { requested: false, outcome: 'not-requested' },
  };
}

try {
  let environment = null;
  const repeat = Math.max(1, Number(process.env.PERF3_REPEAT || 1));
  const repeatSamePage = process.env.PERF3_REPEAT_SAME_PAGE !== '0';
  const results = [];
  await page.addInitScript(() => { window.localStorage.clear(); });
  for (let index = 0; index < repeat; index += 1) {
    if (index === 0 || !repeatSamePage) {
      await setupApp();
    } else {
      await clickHistoryItem('undo');
      const source = results[0].before.document;
      await waitFor((expected) => {
        const current = window.gimpshopAutomation?.getStatus?.();
        return current?.document?.width === expected.width && current?.document?.height === expected.height && current?.history?.undoCount === expected.undoCount;
      }, 30000, { width: source.width, height: source.height, undoCount: results[0].before.history.undoCount });
    }
    if (!environment) {
      environment = await page.evaluate(() => {
        const canvas = document.querySelector('#canvas-workspace canvas');
        const gl = canvas?.getContext('webgl2');
        const renderer = gl?.getExtension('WEBGL_debug_renderer_info');
        return { userAgent: navigator.userAgent, renderer: renderer ? gl.getParameter(renderer.UNMASKED_RENDERER_WEBGL) : 'unavailable', dimensions: [innerWidth, innerHeight] };
      });
    }
    results.push({ iteration: index + 1, ...await (mode === 'cas' ? runCas() : runCas()) });
  }
  const resamplerProbe = process.env.PERF3_RESAMPLER_PROBE === '1' ? await runCorrectedResamplerProbe() : null;
  const receipt = { runner: 'perf3-application-round-v1', mode, tag, repeat, repeatSamePage, root, ref: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), sourceSha256, environment, results, resamplerProbe };
  const path = `${evidence}/${tag}.json`;
  await writeFile(path, JSON.stringify(receipt, null, 2));
  console.log(JSON.stringify({ path, ref: receipt.ref, repeat, cases: results.map((result) => ({ case: result.case, elapsedMs: result.elapsedMs, historyPublished: result.historyPublished, visibleSuccess: result.visibleSuccess, publicationFeedback: result.publicationFeedback, peakRssKb: result.memory.peakRssKb, maxFrameMs: result.responsiveness.maxFrameMs })), resamplerRuns: resamplerProbe?.runs ?? null }));
} finally {
  await page.close().catch(() => {});
  await browser.close().catch(() => {});
  await browserServer.close().catch(() => {});
  await server.close().catch(() => {});
}
