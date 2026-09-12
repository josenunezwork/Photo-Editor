import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import process from 'node:process';

const root = resolve(process.env.PERF3_ROOT || fileURLToPath(new URL('../../../', import.meta.url)));
const evidence = resolve(process.env.PERF3_OUTPUT || '/private/tmp/photo-perf3-evidence');
const mode = process.env.PERF3_MODE || 'cas';
const tag = process.env.PERF3_TAG || `${mode}-${root.split('/').at(-1)}`;
const chromePath = process.env.PERF3_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const cacheDir = `${evidence}/cache-${tag}`;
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
      code = code.replace(
        '  let curWidth = width;\n\n  for (let s = 0;',
        '  let curWidth = width;\n  const perf3Stage = globalThis.__perf3Stage;\n\n  for (let s = 0;',
      );
      code = code.replace(
        '    // --- dual-gradient energy (replicate borders) ---',
        '    const perf3EnergyStart = performance.now();\n    // --- dual-gradient energy (replicate borders) ---',
      );
      code = code.replace(
        '    // --- cumulative-cost dynamic program ---',
        "    perf3Stage?.('seam.energy', performance.now() - perf3EnergyStart);\n    const perf3DpStart = performance.now();\n    // --- cumulative-cost dynamic program ---",
      );
      code = code.replace(
        '    // --- backtrack the cheapest seam ---',
        "    perf3Stage?.('seam.dp', performance.now() - perf3DpStart);\n    const perf3BacktrackStart = performance.now();\n    // --- backtrack the cheapest seam ---",
      );
      code = code.replace(
        '    // --- compact src → dst (colour + index map + weights), removing the seam ---',
        "    perf3Stage?.('seam.backtrack', performance.now() - perf3BacktrackStart);\n    const perf3CompactStart = performance.now();\n    // --- compact src → dst (colour + index map + weights), removing the seam ---",
      );
      code = code.replace(
        '    // swap buffers\n',
        "    perf3Stage?.('seam.compact', performance.now() - perf3CompactStart);\n\n    // swap buffers\n",
      );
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
  const data = { records: [], stages: [], gl: [], longTasks: [], raf: [], active: false, started: 0 };
  window.__perf3Data = data;
  window.__perf3Record = (name, ms) => data.records.push({ name, ms });
  window.__perf3Stage = (name, ms) => data.stages.push({ name, ms });
  window.__perf3Begin = () => {
    data.records.length = 0; data.stages.length = 0; data.gl.length = 0; data.longTasks.length = 0; data.raf.length = 0;
    data.active = true; data.started = performance.now();
  };
  window.__perf3End = () => { data.active = false; };
  if ('PerformanceObserver' in window) {
    try { new PerformanceObserver((list) => { for (const entry of list.getEntries()) if (data.active) data.longTasks.push({ start: entry.startTime, duration: entry.duration }); }).observe({ type: 'longtask', buffered: true }); } catch { /* browser may omit longtask */ }
  }
  let previous = 0;
  const frame = (now) => { if (data.active && previous) data.raf.push(now - previous); previous = now; requestAnimationFrame(frame); };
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
async function waitFor(predicate, timeout = 60000) {
  await page.waitForFunction(predicate, null, { timeout });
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
function processSample(pid) {
  try {
    const line = execFileSync('ps', ['-p', String(pid), '-o', 'rss=,%cpu='], { encoding: 'utf8' }).trim();
    const [rss, cpu] = line.split(/\s+/).map(Number);
    return { rssKb: rss, cpuPercent: cpu };
  } catch { return null; }
}

async function setupApp() {
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.locator('#canvas-workspace').waitFor({ state: 'visible' });
  await waitFor(() => Boolean(window.gimpshopAutomation), 30000);
  await page.getByRole('button', { name: 'Open the layered sample document' }).click();
  await waitFor(() => Boolean(window.gimpshopAutomation?.getStatus?.().document), 30000);
  await page.evaluate(async () => { await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
}

async function runCas() {
  const before = await status();
  const width = Math.max(1, before.document.width - Math.max(32, Math.round(before.document.width * 0.08)));
  const height = before.document.height;
  await page.getByRole('button', { name: 'Image', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Content-Aware Scale…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Content-Aware Scale' });
  await dialog.waitFor({ state: 'visible' });
  await dialog.getByRole('spinbutton', { name: 'Width' }).fill(String(width));
  await dialog.getByRole('spinbutton', { name: 'Height' }).fill(String(height));
  const pid = browserServer.process().pid;
  const samples = [];
  const sampler = setInterval(() => { const sample = processSample(pid); if (sample) samples.push({ t: Date.now(), ...sample }); }, 100);
  const submitted = performance.now();
  await page.evaluate(() => window.__perf3Begin());
  await dialog.getByRole('button', { name: 'Scale', exact: true }).click();
  await waitFor(() => Boolean(window.__perf3Data?.records?.some((item) => item.name === 'seam.carve')), 120000);
  const productionDone = performance.now();
  await waitFor(() => document.body.innerText.includes('Content-aware scaled to'), 30000);
  const visibleSuccess = performance.now();
  const after = await status();
  const canvas = await stableCanvas();
  const gpuFinishMs = await page.evaluate(() => {
    const canvas = document.querySelector('#canvas-workspace > canvas[data-effect-comparison-active]');
    const gl = canvas?.getContext('webgl2');
    if (!gl) return null;
    const started = performance.now(); gl.finish(); return performance.now() - started;
  });
  await page.evaluate(() => window.__perf3End());
  clearInterval(sampler);
  const telemetry = await page.evaluate(() => window.__perf3Data);
  return {
    case: 'cas-layered-sample-8-percent-shrink',
    target: { width, height },
    before: { document: before.document, history: before.history },
    after: { document: after.document, history: after.history },
    elapsedMs: { submitToProductionDone: productionDone - submitted, submitToVisibleSuccess: visibleSuccess - submitted, submitToStableCanvas: visibleSuccess - submitted + canvas.ms },
    visibleSuccess: true,
    historyPublished: after.document.revision === before.document.revision + 1 && after.history.undoCount === before.history.undoCount + 1,
    stableCanvas: canvas,
    gpuFinishMs,
    stages: telemetry.stages,
    records: telemetry.records,
    gl: telemetry.gl,
    responsiveness: { longTasks: telemetry.longTasks, raf: telemetry.raf, maxFrameMs: Math.max(0, ...telemetry.raf) },
    memory: { samples, peakRssKb: Math.max(0, ...samples.map((sample) => sample.rssKb)), peakCpuPercent: Math.max(0, ...samples.map((sample) => sample.cpuPercent)) },
    cancellation: 'unsupported-by-current-production-flow',
  };
}

try {
  await setupApp();
  const environment = await page.evaluate(() => {
    const canvas = document.querySelector('#canvas-workspace canvas');
    const gl = canvas?.getContext('webgl2');
    const renderer = gl?.getExtension('WEBGL_debug_renderer_info');
    return { userAgent: navigator.userAgent, renderer: renderer ? gl.getParameter(renderer.UNMASKED_RENDERER_WEBGL) : 'unavailable', dimensions: [innerWidth, innerHeight] };
  });
  const result = mode === 'cas' ? await runCas() : await runCas();
  const receipt = { runner: 'perf3-application-round-v1', mode, tag, root, ref: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), sourceSha256, environment, result };
  const path = `${evidence}/${tag}.json`;
  await writeFile(path, JSON.stringify(receipt, null, 2));
  console.log(JSON.stringify({ path, ref: receipt.ref, case: result.case, elapsedMs: result.elapsedMs, stages: result.stages, historyPublished: result.historyPublished, visibleSuccess: result.visibleSuccess, peakRssKb: result.memory.peakRssKb, maxFrameMs: result.responsiveness.maxFrameMs }));
} finally {
  await page.close().catch(() => {});
  await browser.close().catch(() => {});
  await browserServer.close().catch(() => {});
  await server.close().catch(() => {});
}
