import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { resolve, basename } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import process from 'node:process';

// Hand-run timing probe for the editing path at ordinary photo sizes: open, a live
// exposure and curves adjustment, Keep of an engine-style LayerProgram result through
// the production canvas host, and Undo/Redo of that Keep. Each "run" is a fresh page
// (cold); later cycles on the same page are warm. Every step ends with two animation
// frames plus a one-pixel readPixels so GPU work is included in the time.
//
//   EDR_PHOTOS=/abs/a.jpg,/abs/b.jpg EDR_RUNS=5 EDR_CYCLES=3 node tests/performance/editRound/run.mjs
const root = resolve(process.env.EDR_ROOT || fileURLToPath(new URL('../../../', import.meta.url)));
const evidence = resolve(process.env.EDR_OUTPUT || '/private/tmp/photo-edit-round-evidence');
const runs = Math.max(1, Number.parseInt(process.env.EDR_RUNS || '5', 10));
const cycles = Math.max(1, Number.parseInt(process.env.EDR_CYCLES || '3', 10));
const tag = process.env.EDR_TAG || 'edit-round';
const photos = (process.env.EDR_PHOTOS || '').split(',').map((path) => path.trim()).filter(Boolean);
if (photos.length === 0) throw new Error('Set EDR_PHOTOS to a comma-separated list of absolute photo paths.');

await mkdir(evidence, { recursive: true });

// Exposes the canvas compositor to the page so the probe can build the same canvas
// host the editor builds. Production source is not modified.
function exposeCompositor() {
  return {
    name: 'edit-round-expose',
    transform(code, id) {
      if (id !== resolve(root, 'src/ui/canvas/CanvasView.tsx')) return undefined;
      const marker = '  const repairOpenBusyRef = useRef(false);';
      if (!code.includes(marker)) throw new Error('edit-round: CanvasView marker missing');
      return {
        code: code.replace(marker, `  globalThis.__edrCanvas = { compositor: () => compositorRef.current, generation: () => canvasGenerationRef.current };\n${marker}`),
        map: null,
      };
    },
  };
}

function processRss(pid) {
  try {
    const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,rss='], { encoding: 'utf8' }).trim().split('\n').map((line) => line.trim().split(/\s+/).map(Number));
    const parents = new Map(rows.map(([child, parent, rss]) => [child, { parent, rss }]));
    const pids = new Set([pid]);
    for (let changed = true; changed;) {
      changed = false;
      for (const [child, row] of parents) if (pids.has(row.parent) && !pids.has(child)) { pids.add(child); changed = true; }
    }
    return [...pids].reduce((total, id) => total + (parents.get(id)?.rss ?? 0), 0);
  } catch { return 0; }
}

const pageHelpers = () => {
  const settle = async () => {
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const canvas = document.querySelector('#canvas-workspace canvas');
    const gl = canvas?.getContext('webgl2');
    if (gl) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  };
  window.__edrSettle = settle;
  // Optional stage marks: a temporary `globalThis.__edrMark?.('name')` in source shows up here.
  window.__edrMarks = [];
  globalThis.__edrMark = (name) => window.__edrMarks.push([name, performance.now()]);
  window.__edrModules = async () => {
    const [store, host, runner, keep] = await Promise.all([
      import('/src/state/editorStore.ts'),
      import('/src/ui/canvas/agent/generalImage/generalImageCanvasHost.ts'),
      import('/src/lib/automation/generalImage/layerProgramRunner.ts'),
      import('/src/lib/automation/generalImage/layerProgramKeep.ts'),
    ]);
    const pixels = await import('/src/lib/automation/generalImage/pixels.ts');
    return { store: store.useEditorStore, host, runner, keep, pixels };
  };
};

async function timed(page, rssPid, fn, arg) {
  let peak = processRss(rssPid);
  const sampler = setInterval(() => { peak = Math.max(peak, processRss(rssPid)); }, 50);
  try {
    const ms = await page.evaluate(fn, arg);
    peak = Math.max(peak, processRss(rssPid));
    return { ms, peakRssMb: peak / 1024 };
  } finally { clearInterval(sampler); }
}

const applyExposure = async () => {
  const { store } = await window.__edrModules();
  const t0 = performance.now();
  store.getState().addAdjustmentLayer('exposure');
  const doc = store.getState().document;
  const layer = doc.layers.find((candidate) => candidate.id === doc.activeLayerId);
  const node = layer.effects.at(-1);
  store.getState().setEffectParam(layer.id, node.id, 'exposure', 0.6);
  await window.__edrSettle();
  return performance.now() - t0;
};

const applyCurves = async () => {
  const { store } = await window.__edrModules();
  const t0 = performance.now();
  store.getState().addAdjustmentLayer('curves');
  const doc = store.getState().document;
  const layer = doc.layers.find((candidate) => candidate.id === doc.activeLayerId);
  const node = layer.effects.at(-1);
  const curves = { ...node.params.curves, value: [{ x: 0, y: 0 }, { x: 0.4, y: 0.55 }, { x: 1, y: 1 }] };
  store.getState().setEffectParam(layer.id, node.id, 'curves', curves);
  await window.__edrSettle();
  return performance.now() - t0;
};

const keepLayerProgram = async () => {
  const { store, host, runner, keep, pixels } = await window.__edrModules();
  const port = window.__edrPort ??= host.createGeneralImageCanvasPort(window.__edrCanvas);
  const signal = new AbortController().signal;
  const capture = await port.capture(signal);
  if (!capture) throw new Error('capture failed');
  const workW = capture.asset.width, workH = capture.asset.height;
  const workingSource = { width: workW, height: workH, data: pixels.decodeGeneralImagePixels(capture.asset) };
  const doc = store.getState().document;
  const patchRoi = { x: Math.floor(workW * 0.7), y: Math.floor(workH * 0.7), width: Math.floor(workW * 0.15), height: Math.floor(workH * 0.15) };
  const adjRoi = { x: Math.floor(workW * 0.2), y: Math.floor(workH * 0.2), width: Math.floor(workW * 0.3), height: Math.floor(workH * 0.3) };
  const atlas = {
    workingSize: { width: workW, height: workH }, nativeSize: { width: doc.width, height: doc.height },
    getMask: () => null, isReliable: () => true, listPicks: () => [1, 2], listParts: () => ['badge', 'subject'],
  };
  const resolveMatte = (where) => {
    const box = where.part === 'badge' ? patchRoi : adjRoi;
    return { roi: box, alpha: new Uint8Array(box.width * box.height).fill(255), band: new Uint8Array(box.width * box.height), reliable: true };
  };
  const runSource = (_src, crop) => {
    const out = new Uint8Array(crop.data.length);
    for (let i = 0; i < out.length; i += 4) { out[i] = 235; out[i + 1] = 232; out[i + 2] = 228; out[i + 3] = 255; }
    return { ...crop, data: out };
  };
  const program = {
    programId: `edr-${Date.now()}`, sourceSha256: 'b'.repeat(64), steerEpoch: 0,
    intent: [{ id: 'i1', say: 'Clean mark', layerId: 'patch-badge' }, { id: 'i2', say: 'Lift subject', layerId: 'adjust-subject' }],
    queries: [],
    pre: [
      { id: 'patch-badge', kind: 'patch', where: { part: 'badge' }, source: { fill: [235, 232, 228] }, detail: 'preserve-hf' },
      { id: 'adjust-subject', kind: 'adjust', where: { part: 'subject' }, node: { type: 'exposure', params: { blackLevel: 0, exposure: 0.45 }, opacity: 0.9 } },
    ],
    reframe: null, post: [], attempts: [],
  };
  const execution = await runner.executeLayerProgram({ program, atlas, cache: runner.createLayerRenderCache(), target: 'preview', workingSource, resolveMatte, runSource });
  const issued = keep.issueLayerProgramFrameKeep({ binding: capture.binding, sourcePixels: capture.asset, execution, nativeSize: { width: doc.width, height: doc.height } });
  const before = store.getState().history.undoStack.length;
  // Timed from here: the person pressed Keep on a result that already arrived.
  window.__edrMarks.length = 0;
  const t0 = performance.now();
  const kept = await port.publish({ binding: capture.binding, pixels: issued.pixels, name: 'Engine result', form: 'replacement', frameKeep: issued.frameKeep, signal });
  if (kept.status !== 'published') throw new Error(`keep ${kept.status} after ${window.__edrMarks.map(([name]) => name).join(' ')}`);
  window.__edrMark('settled');
  await window.__edrSettle();
  const ms = performance.now() - t0;
  window.__edrKeepMarks = window.__edrMarks.map(([name, at]) => `${name}@${Math.round(at - t0)}`).join(' ');
  if (store.getState().history.undoStack.length !== before + 1) throw new Error('keep wrote other than one History command');
  return ms;
};

const historyStep = async (direction) => {
  const { store } = await window.__edrModules();
  const t0 = performance.now();
  const before = store.getState().history;
  store.getState()[direction]();
  // Resource-replay history may finish asynchronously; wait for the stack to move.
  while (store.getState().history === before) await new Promise((done) => setTimeout(done, 0));
  await window.__edrSettle();
  return performance.now() - t0;
};

const resetHistory = async () => {
  const { store } = await window.__edrModules();
  for (let guard = 0; store.getState().history.undoStack.length > 0 && guard < 50; guard += 1) {
    const before = store.getState().history;
    store.getState().undo();
    while (store.getState().history === before) await new Promise((done) => setTimeout(done, 0));
  }
  await window.__edrSettle();
};

const server = await createServer({
  root,
  configFile: resolve(root, 'vite.config.ts'),
  cacheDir: resolve(evidence, `vite-cache-${tag}`),
  logLevel: 'error',
  plugins: [exposeCompositor()],
  server: { host: '127.0.0.1', port: 0, watch: null, fs: { allow: [root, evidence] } },
});
await server.listen();
const origin = server.resolvedUrls.local[0];
const browserServer = await chromium.launchServer({ headless: true, args: ['--enable-webgl', '--ignore-gpu-blocklist', '--use-angle=metal', '--window-size=1440,900'] });
const browser = await chromium.connect(browserServer.wsEndpoint());
const pid = browserServer.process().pid;
const results = [];

const median = (values) => { const s = [...values].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
const p90 = (values) => { const s = [...values].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil(s.length * 0.9) - 1)] : null; };

try {
  for (const photo of photos) {
    const samples = {};
    const refusals = [];
    const push = (op, phase, value) => { (samples[`${op}:${phase}`] ??= []).push(value); };
    let size = null;
    for (let run = 0; run < runs; run += 1) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await context.addInitScript(pageHelpers);
      const page = await context.newPage();
      page.on('pageerror', (error) => console.error(`[pageerror] ${error.message}`));
      try {
        await page.goto(origin, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => Boolean(window.gimpshopAutomation && window.__edrCanvas), null, { timeout: 120_000 });
        await page.evaluate(() => window.__edrModules());
        const t0 = Date.now();
        let peak = processRss(pid);
        const sampler = setInterval(() => { peak = Math.max(peak, processRss(pid)); }, 50);
        await page.locator('input[type="file"][accept*="image"]').first().setInputFiles(photo);
        await page.waitForFunction(() => {
          const status = window.gimpshopAutomation?.getStatus?.();
          return Boolean(status?.document && window.__edrCanvas?.compositor());
        }, null, { timeout: 180_000 });
        await page.evaluate(() => window.__edrSettle());
        push('openPreview', 'cold', { ms: Date.now() - t0, peakRssMb: Math.max(peak, processRss(pid)) / 1024 });
        // Editable means the full-resolution decode has replaced the preview.
        await page.evaluate(async () => {
          const { fullResolutionBlockReason } = await import('/src/lib/image/fullResolution.ts');
          const id = window.gimpshopAutomation.getStatus().document.id;
          while (fullResolutionBlockReason(id) !== null) await new Promise((done) => setTimeout(done, 5));
          await window.__edrSettle();
        });
        clearInterval(sampler);
        push('open', 'cold', { ms: Date.now() - t0, peakRssMb: Math.max(peak, processRss(pid)) / 1024 });
        size ??= await page.evaluate(() => { const d = window.gimpshopAutomation.getStatus().document; return { width: d.width, height: d.height }; });
        for (let cycle = 0; cycle < cycles; cycle += 1) {
          const phase = cycle === 0 ? 'cold' : 'warm';
          // EDR_PROFILE=<dir> records one CPU profile per operation on the second cycle.
          const profiling = process.env.EDR_PROFILE && run === 0 && cycle === 1;
          const cdp = profiling ? await context.newCDPSession(page) : null;
          if (cdp) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); }
          const measure = async (op, fn, arg) => {
            if (cdp) await cdp.send('Profiler.start');
            push(op, phase, await timed(page, pid, fn, arg));
            if (cdp) {
              const { profile } = await cdp.send('Profiler.stop');
              await mkdir(process.env.EDR_PROFILE, { recursive: true });
              await writeFile(resolve(process.env.EDR_PROFILE, `${basename(photo)}-${op}.cpuprofile`), JSON.stringify(profile));
            }
          };
          await measure('exposure', applyExposure);
          await measure('curves', applyCurves);
          let kept = true;
          try {
            await measure('keep', keepLayerProgram);
          } catch (error) {
            // A refused Keep is a result, not a crash: record it and skip its Undo/Redo.
            kept = false;
            refusals.push(String(error?.message ?? error).split('\n')[0]);
          }
          if (process.env.EDR_MARKS && kept) console.log(`keep marks ${await page.evaluate(() => window.__edrKeepMarks)}`);
          if (kept) {
            await measure('undo', historyStep, 'undo');
            await measure('redo', historyStep, 'redo');
          }
          await page.evaluate(resetHistory);
        }
      } finally {
        await context.close().catch(() => {});
      }
    }
    const summary = Object.fromEntries(Object.entries(samples).map(([key, values]) => [key, {
      n: values.length,
      medianMs: Math.round(median(values.map((v) => v.ms))),
      p90Ms: Math.round(p90(values.map((v) => v.ms))),
      peakRssMb: Math.round(Math.max(...values.map((v) => v.peakRssMb))),
    }]));
    const megapixels = size ? +(size.width * size.height / 1e6).toFixed(1) : null;
    results.push({ photo: basename(photo), size, megapixels, summary, refusals, samples });
    console.log(JSON.stringify({ photo: basename(photo), megapixels, summary, refusals: [...new Set(refusals)] }));
  }
  const path = resolve(evidence, `${tag}.json`);
  await writeFile(path, JSON.stringify({ runner: 'edit-round-v1', tag, runs, cycles, ref: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), results }, null, 2));
  console.log(`receipt ${path}`);
} finally {
  await browser.close().catch(() => {});
  await browserServer.close().catch(() => {});
  await server.close().catch(() => {});
}
