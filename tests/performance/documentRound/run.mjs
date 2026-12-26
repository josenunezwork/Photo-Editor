import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import process from 'node:process';
import { PNG } from 'pngjs';
import { unzipSync } from 'fflate';

// This is deliberately a small action profiler rather than a reusable benchmark
// framework. It drives the production file input and menu actions, then waits for
// the visible publication signal (toast plus download and, for Save Project, the
// saved status) before recording a result.
const root = resolve(process.env.PERF3_ROOT || fileURLToPath(new URL('../../../', import.meta.url)));
const evidence = resolve(process.env.PERF3_OUTPUT || '/private/tmp/photo-perf3-evidence');
const mode = process.env.PERF3_MODE || 'all';
const repeatsInput = Number.parseInt(process.env.PERF3_REPEATS || '3', 10);
const repeats = Number.isSafeInteger(repeatsInput) && repeatsInput > 0 ? repeatsInput : 3;
const tag = process.env.PERF3_TAG || `io-${root.split('/').at(-1)}`;
const chromePath = process.env.PERF3_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const debug = process.env.PERF3_DEBUG === '1';
const sourceFiles = [
  'src/ui/canvas/CanvasView.tsx',
  'src/ui/canvas/hooks/useDocumentIO.ts',
  'src/lib/project/gimpshop.ts',
  'src/lib/project/projectArchive.ts',
  'src/lib/export/pngWriter.ts',
  'src/engine/CompositorReadback.ts',
  'src/engine/gl/texture.ts',
];

await mkdir(evidence, { recursive: true });
const sourceSha256 = Object.fromEntries(await Promise.all(sourceFiles.map(async (path) => [
  path,
  createHash('sha256').update(await readFile(resolve(root, path))).digest('hex'),
])));

function profileTransform() {
  return {
    name: 'perf3-document-io',
    transform(code, id) {
      if (id.includes('?')) return undefined;
      const cleanId = id;
      if (cleanId === resolve(root, 'src/lib/export/pngWriter.ts')) {
        code = code.replace(/import\s*\{\s*zlibSync(?:\s+as\s+\w+)?\s*\}\s*from\s*['"]fflate['"];?/u, "import { zlibSync as __perf3NativeZlibSync } from 'fflate';");
        code = code.replace('function filterScanlines(', 'function __perf3FilterScanlines(');
        code = code.replace('export function encodeRgba8Png(', 'function __perf3EncodeRgba8Png(');
        code = code.replace('zlibSync(filterScanlines(', '__perf3ZlibSync(filterScanlines(');
        const marker = 'export interface ParsedPng';
        const insertion = `
function __perf3Record(name, ms, bytes) {
  globalThis.__perf3Record?.(name, ms, bytes ?? null);
}

function filterScanlines(pixels, width, height) {
  const started = performance.now();
  const result = __perf3FilterScanlines(pixels, width, height);
  __perf3Record('png.filter', performance.now() - started, result.byteLength);
  return result;
}
function __perf3ZlibSync(data, options) {
  const started = performance.now();
  const result = __perf3NativeZlibSync(data, options);
  __perf3Record('png.zlib', performance.now() - started, result.byteLength);
  return result;
}
export function encodeRgba8Png(pixels, options = {}) {
  const started = performance.now();
  const result = __perf3EncodeRgba8Png(pixels, options);
  __perf3Record('png.encode', performance.now() - started, result.byteLength);
  return result;
}

`;
        if (code.includes(marker)) code = code.replace(marker, insertion + marker);
        else code += insertion;
        return { code, map: null };
      }
      if (cleanId === resolve(root, 'src/lib/project/gimpshop.ts')) {
        code = code.replace(/import\s*\{\s*strFromU8,\s*strToU8,\s*zipSync(?:\s+as\s+\w+)?(?:,\s*type\s+Zippable)?\s*\}\s*from\s*['"]fflate['"];?/u, "import { strFromU8, strToU8, zipSync as __perf3NativeZipSync } from 'fflate';");
        code = code.replace('return zipSync(files, { level: 6 });', "const __perf3ZipStarted = performance.now();\n  const __perf3Archive = __perf3NativeZipSync(files, { level: 6 });\n  globalThis.__perf3Record?.('archive.zip', performance.now() - __perf3ZipStarted, __perf3Archive.byteLength);\n  return __perf3Archive;");
        return { code, map: null };
      }
      if (cleanId === resolve(root, 'src/engine/CompositorReadback.ts')) {
        const signature = 'readTextureSrgb(texture: Texture, width: number, height: number, maskOnly: boolean): ReadbackPixels {';
        code = code.replace(signature, '__perf3ReadTextureSrgb(texture: Texture, width: number, height: number, maskOnly: boolean): ReadbackPixels {');
        code = code.replace('  readTextureSrgb(texture, width, height, maskOnly) {', '  __perf3ReadTextureSrgb(texture, width, height, maskOnly) {');
        const marker = '  /**\n   * Reads an in-bounds top-left source region';
        const jsMarker = '  /*\n   * Reads an in-bounds top-left source region';
        const insertion = `  readTextureSrgb(texture, width, height, maskOnly) {
    const started = performance.now();
    try {
      return this.__perf3ReadTextureSrgb(texture, width, height, maskOnly);
    } finally {
      globalThis.__perf3Record?.('compositor.readback', performance.now() - started, width * height * 4);
    }
  }

`;
        if (code.includes(marker)) code = code.replace(marker, insertion + marker);
        else if (code.includes(jsMarker)) code = code.replace(jsMarker, insertion + jsMarker);
        return { code, map: null };
      }
      if (cleanId === resolve(root, 'src/engine/gl/texture.ts')) {
        code = code.replace('  uploadImage(source: TexImageSource): void {', '  __perf3UploadImage(source: TexImageSource): void {');
        code = code.replace('  uploadImage(source) {', '  __perf3UploadImage(source) {');
        code = code.replace('  uploadPixels(data: ArrayBufferView | null, format = this.format, type = this.type): void {', '  __perf3UploadPixels(data: ArrayBufferView | null, format = this.format, type = this.type): void {');
        code = code.replace('  uploadPixels(data, format = this.format, type = this.type) {', '  __perf3UploadPixels(data, format = this.format, type = this.type) {');
        code = code.replace('  uploadSubPixels(\n', '  __perf3UploadSubPixels(\n');
        code = code.replace('  uploadSubPixels(\n    xOffset,', '  __perf3UploadSubPixels(\n    xOffset,');
        const marker = '  resize(width: number, height: number): void {';
        const jsMarker = '  resize(width, height) {';
        const insertion = `  uploadImage(source) {
    const started = performance.now();
    try { return this.__perf3UploadImage(source); }
    finally { globalThis.__perf3Record?.('texture.upload-image', performance.now() - started, this.width * this.height * 4); }
  }

  uploadPixels(data, format = this.format, type = this.type) {
    const started = performance.now();
    try { return this.__perf3UploadPixels(data, format, type); }
    finally { globalThis.__perf3Record?.('texture.upload', performance.now() - started, data?.byteLength ?? 0); }
  }

  uploadSubPixels(xOffset, yOffset, width, height, data, format = this.format, type = this.type) {
    const started = performance.now();
    try { return this.__perf3UploadSubPixels(xOffset, yOffset, width, height, data, format, type); }
    finally { globalThis.__perf3Record?.('texture.upload-sub', performance.now() - started, data.byteLength); }
  }

`;
        if (code.includes(marker)) code = code.replace(marker, insertion + marker);
        else if (code.includes(jsMarker)) code = code.replace(jsMarker, insertion + jsMarker);
        return { code, map: null };
      }
      return undefined;
    },
  };
}

function instrumentationInit() {
  const data = {
    active: false,
    records: [],
    gl: [],
    longTasks: [],
    raf: [],
    notices: [],
    marks: [],
    started: 0,
  };
  globalThis.__perf3Data = data;
  globalThis.__perf3Record = (name, ms, bytes = null) => {
    if (data.active) data.records.push({ name, ms, bytes });
  };
  globalThis.__perf3Mark = (name, detail = null) => {
    if (data.active) data.marks.push({ name, detail, t: performance.now() });
  };
  globalThis.__perf3Begin = () => {
    data.active = true;
    data.started = performance.now();
    data.records.length = 0;
    data.gl.length = 0;
    data.longTasks.length = 0;
    data.raf.length = 0;
    data.notices.length = 0;
    data.marks.length = 0;
  };
  globalThis.__perf3End = () => { data.active = false; };
  globalThis.__perf3ObserveLive = () => {
    const scan = () => {
      for (const node of document.querySelectorAll('[role="status"], [aria-live]')) {
        const text = node.textContent?.trim();
        if (text && !data.notices.includes(text)) data.notices.push(text);
      }
    };
    scan();
    new MutationObserver(scan).observe(document.body, { subtree: true, childList: true, characterData: true });
  };
  if ('PerformanceObserver' in globalThis) {
    try {
      new PerformanceObserver((list) => {
        if (data.active) for (const entry of list.getEntries()) data.longTasks.push({ start: entry.startTime, duration: entry.duration });
      }).observe({ type: 'longtask', buffered: true });
    } catch { /* Chromium build may omit longtask. */ }
  }
  let previous = 0;
  const frame = (now) => {
    if (data.active && previous) data.raf.push(now - previous);
    previous = now;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('[role="menuitem"]') : null;
    const text = target?.textContent?.replace(/\s+/gu, ' ').trim() ?? '';
    const label = /^Save Project(?:\s*(?:Cmd|Ctrl)\+S)?$/u.test(text)
      ? 'Save Project'
      : /^Quick Export PNG$/u.test(text)
        ? 'Quick Export PNG'
        : null;
    if (label) globalThis.__perf3Mark?.('action.click', label);
  }, true);
  const wrap = (prototype, name, bytes) => {
    const original = prototype[name];
    if (!original || original.__perf3Wrapped) return;
    const wrapped = function (...args) {
      const started = performance.now();
      try { return original.apply(this, args); }
      finally {
        if (data.active) data.gl.push({ name, ms: performance.now() - started, bytes: bytes(args) });
      }
    };
    Object.defineProperty(wrapped, '__perf3Wrapped', { value: true });
    prototype[name] = wrapped;
  };
  const bytes = (args) => {
    const value = args.at(-1);
    return value && typeof value.byteLength === 'number' ? value.byteLength : null;
  };
  wrap(WebGL2RenderingContext.prototype, 'readPixels', bytes);
  wrap(WebGL2RenderingContext.prototype, 'texImage2D', bytes);
  wrap(WebGL2RenderingContext.prototype, 'texSubImage2D', bytes);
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

function fixturePixels(width, height) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const index = (y * width + x) * 4;
    data[index] = (x * 17 + y * 3) & 255;
    data[index + 1] = (x * 5 + y * 11) & 255;
    data[index + 2] = (x ^ (y * 7)) & 255;
    data[index + 3] = (x + y) % 13 === 0 ? 0 : ((x * 3 + y) % 5 === 0 ? 96 : 255);
  }
  return data;
}

async function writeFixtures() {
  const smallWidth = Number.parseInt(process.env.PERF3_SMALL_WIDTH || '37', 10);
  const smallHeight = Number.parseInt(process.env.PERF3_SMALL_HEIGHT || '29', 10);
  const largeWidth = Number.parseInt(process.env.PERF3_PNG_WIDTH || '1600', 10);
  const largeHeight = Number.parseInt(process.env.PERF3_PNG_HEIGHT || '1001', 10);
  if (![smallWidth, smallHeight, largeWidth, largeHeight].every((value) => Number.isSafeInteger(value) && value > 0)) {
    throw new Error('PERF3_*_WIDTH and PERF3_*_HEIGHT must be positive integers.');
  }
  const specs = [
    { name: 'small-odd', width: smallWidth, height: smallHeight },
    { name: 'large-odd', width: largeWidth, height: largeHeight },
  ].filter((spec) => mode !== 'small' || spec.name === 'small-odd');
  const files = [];
  for (const spec of specs) {
    const path = resolve(evidence, `${tag}-${spec.name}.png`);
    const png = new PNG({ width: spec.width, height: spec.height });
    png.data.set(fixturePixels(spec.width, spec.height));
    const bytes = PNG.sync.write(png);
    await writeFile(path, bytes);
    files.push({ ...spec, path, inputBytes: bytes, inputPixels: png.data });
  }
  return files;
}

function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex'); }

function archiveEvidence(path, expectedPixels = null) {
  const archive = new Uint8Array(readFileSync(path));
  const files = unzipSync(archive);
  const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']));
  const assets = [];
  for (const layer of manifest.layers ?? []) {
    for (const asset of [layer.rasterAsset, layer.maskAsset]) {
      if (!asset) continue;
      const bytes = files[asset];
      if (!bytes) throw new Error(`Archive is missing ${asset}`);
      const decoded = PNG.sync.read(Buffer.from(bytes));
      assets.push({ asset, width: decoded.width, height: decoded.height, decodedBytes: decoded.data.byteLength, decodedSha256: sha256(decoded.data) });
      if (expectedPixels && layer.rasterAsset === asset) {
        if (decoded.width !== expectedPixels.width || decoded.height !== expectedPixels.height || sha256(decoded.data) !== sha256(expectedPixels.data)) {
          throw new Error(`Archive raster ${asset} does not match the opened source pixels.`);
        }
      }
    }
  }
  return { archiveBytes: archive.byteLength, manifestLayers: manifest.layers?.length ?? 0, assets };
}

function actionElapsedMs(marks, fallbackMs) {
  const clicked = marks.find((mark) => mark.name === 'action.click');
  const completed = [...marks].reverse().find((mark) => mark.name === 'action.complete');
  return clicked && completed ? completed.t - clicked.t : fallbackMs;
}

async function waitForStatus(page, predicate, timeout = 120000) {
  await page.waitForFunction(predicate, null, { timeout });
}

async function status(page) { return page.evaluate(() => window.gimpshopAutomation?.getStatus()); }

async function verifyRuntimeSourceHashes(page) {
  const observed = await page.evaluate(async (paths) => {
    const entries = await Promise.all(paths.map(async (path) => {
      const { default: source } = await import(`/${path}?raw`);
      const bytes = new TextEncoder().encode(source);
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return [path, [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')];
    }));
    return Object.fromEntries(entries);
  }, sourceFiles);
  const mismatches = sourceFiles.filter((path) => observed[path] !== sourceSha256[path]);
  if (mismatches.length > 0) throw new Error(`Runtime raw-source hash mismatch: ${mismatches.join(', ')}`);
  return observed;
}

function totalBlockingTime(longTasks) {
  return longTasks.reduce((total, task) => total + Math.max(0, task.duration - 50), 0);
}

async function waitForNotice(page, pattern, timeout = 120000) {
  try {
    await page.waitForFunction((source) => {
      const regex = new RegExp(source, 'u');
      const visible = [...document.querySelectorAll('[role="status"], [aria-live]')].some((node) => regex.test(node.textContent ?? ''));
      const observed = window.__perf3Data?.notices?.some((text) => regex.test(text)) ?? false;
      return visible || observed;
    }, pattern.source, { timeout });
    return true;
  } catch {
    return false;
  }
}

async function settleCanvas(page) {
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#canvas-workspace > canvas[data-effect-comparison-active]');
    return Boolean(canvas && canvas.width > 0 && canvas.height > 0);
  }, null, { timeout: 120000 });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function openFixture(page, fixture) {
  const input = page.locator('input[type="file"][accept*="gimpshop"]');
  if (debug) console.error(`[fixture] file input count ${await input.count()}`);
  await input.setInputFiles(fixture.path);
  if (debug) console.error('[fixture] file set');
  await page.waitForFunction(({ width, height }) => {
    const document = window.gimpshopAutomation?.getStatus?.().document;
    return document?.width === width && document?.height === height;
  }, { width: fixture.width, height: fixture.height }, { timeout: 120_000 });
  if (debug) console.error('[fixture] document ready');
  if (debug) console.error('[fixture] status', await page.evaluate(() => window.gimpshopAutomation?.getStatus?.()));
  if (debug) console.error('[fixture] live text', await page.locator('[role="status"], [aria-live]').allTextContents(), await page.evaluate(() => window.__perf3Data?.notices));
  await settleCanvas(page);
}

async function openSample(page) {
  await page.getByRole('button', { name: 'Open the layered sample document' }).click();
  await waitForStatus(page, () => {
    const value = window.gimpshopAutomation?.getStatus?.();
    return Boolean(value?.document && value.structure.layerCount >= 3 && value.structure.maskCount >= 1);
  });
  await settleCanvas(page);
}

async function profileEditingAndNavigation(page) {
  const original = await status(page);
  const edits = [];
  for (let index = 0; index < 3; index += 1) {
    await page.getByRole('button', { name: 'Layer', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Rename Layer…', exact: true }).click();
    const renameDialog = page.getByRole('dialog', { name: 'Rename Layer', exact: true });
    const input = renameDialog.getByRole('textbox');
    await input.fill(`Performance rename ${index + 1}`);
    await page.evaluate(() => window.__perf3Begin());
    const started = performance.now();
    await renameDialog.getByRole('button', { name: 'Rename', exact: true }).click();
    await page.waitForFunction((count) => window.gimpshopAutomation.getStatus().history.undoCount === count + 1, original.history.undoCount);
    await settleCanvas(page);
    const elapsedMs = performance.now() - started;
    await page.evaluate(() => window.__perf3End());
    const telemetry = await page.evaluate(() => window.__perf3Data);
    edits.push({ elapsedMs, totalBlockingTimeMs: totalBlockingTime(telemetry.longTasks), maxFrameMs: Math.max(0, ...telemetry.raf), gl: telemetry.gl, records: telemetry.records });
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Undo(?:\s|$)/u }).click();
    await page.waitForFunction((count) => window.gimpshopAutomation.getStatus().history.undoCount === count, original.history.undoCount);
  }
  await openFixture(page, fixtures[0]);
  const second = await status(page);
  if (second.document.id === original.document.id) throw new Error('Navigation fixture did not open a second document');
  const navigation = [];
  for (const target of [original, second, original, second, original, second]) {
    await page.evaluate(() => window.__perf3Begin());
    const started = performance.now();
    await page.locator(`[role="tablist"][aria-label="Open document tabs"] [role="tab"]`).filter({ hasText: target.document.name }).click();
    await page.waitForFunction((id) => window.gimpshopAutomation.getStatus().document?.id === id, target.document.id);
    await settleCanvas(page);
    const elapsedMs = performance.now() - started;
    await page.evaluate(() => window.__perf3End());
    const telemetry = await page.evaluate(() => window.__perf3Data);
    navigation.push({ width: target.document.width, height: target.document.height, elapsedMs, totalBlockingTimeMs: totalBlockingTime(telemetry.longTasks), maxFrameMs: Math.max(0, ...telemetry.raf), gl: telemetry.gl, records: telemetry.records });
  }
  return { edits, navigation, historyRoundTrip: true };
}

async function runDownloadAction(page, label, noticePattern, outputPath) {
  const downloadPromise = page.waitForEvent('download', { timeout: 120_000 });
  await page.getByRole('button', { name: 'File', exact: true }).click();
  if (debug) console.error(`[download:${label}] menu items`, await page.getByRole('menuitem').allTextContents());
  if (debug) console.error(`[download:${label}] before item click`);
  const itemName = label === 'Save Project'
    ? /^Save Project(?:\s*(?:Cmd|Ctrl)\+S)?$/u
    : /^Quick Export PNG$/u;
  await page.getByRole('menuitem', { name: itemName }).click();
  if (debug) console.error(`[download:${label}] after item click`);
  const download = await downloadPromise;
  await page.evaluate(() => window.__perf3Mark?.('download.event'));
  await download.saveAs(outputPath);
  if (label === 'Save Project') {
    await waitForStatus(page, () => {
      const value = window.gimpshopAutomation?.getStatus?.();
      return value?.saveStatus === 'Saved project' || value?.saveStatus === 'Downloaded copy';
    });
  }
  const noticeObserved = await waitForNotice(page, noticePattern);
  if (!noticeObserved) throw new Error(`${label} did not publish its success notice.`);
  await page.evaluate(() => window.__perf3Mark?.('action.complete'));
  const actionStatus = await status(page);
  const actionData = await page.evaluate(() => ({
    marks: window.__perf3Data?.marks ?? [],
    notices: window.__perf3Data?.notices ?? [],
  }));
  return { download, noticeObserved, actionStatus, ...actionData };
}

async function runCase(context, browserPid, fixture, kind) {
  const page = await context.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const samples = [];
  const sampler = setInterval(() => { const sample = processSample(browserPid); if (sample) samples.push({ t: Date.now(), ...sample }); }, 100);
  page.on('console', (message) => { if (message.type() === 'error') console.error(`[${kind}:console] ${message.text()}`); });
  page.on('pageerror', (error) => console.error(`[${kind}:pageerror] ${error.stack ?? error.message}`));
  page.on('close', () => console.error(`[${kind}:page-close]`));
  try {
    if (debug) console.error(`[${kind}] goto ${origin}`);
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    if (debug) console.error(`[${kind}] domcontentloaded`);
    await page.locator('#canvas-workspace').waitFor({ state: 'visible' });
    if (debug) console.error(`[${kind}] workspace visible`);
    await waitForStatus(page, () => Boolean(window.gimpshopAutomation));
    if (debug) console.error(`[${kind}] bridge ready`);
    await page.evaluate(() => window.__perf3ObserveLive());
    const runtimeSourceHashes = await verifyRuntimeSourceHashes(page);
    await page.evaluate(() => window.__perf3Begin());
    const openedAt = performance.now();
    if (kind === 'sample') await openSample(page); else await openFixture(page, fixture);
    await page.evaluate(() => window.__perf3Mark?.('open.complete'));
    const opened = performance.now();
    const openTelemetry = await page.evaluate(() => window.__perf3Data);
    await page.evaluate(() => window.__perf3End());
    const before = await status(page);
    const expected = kind === 'small-odd' || kind === 'large-odd' ? { width: fixture.width, height: fixture.height, data: fixture.inputPixels } : null;
    const saveActions = [];
    const exportActions = [];
    for (let index = 0; index < repeats; index += 1) {
      await page.evaluate(() => window.__perf3Begin());
      const savePath = resolve(evidence, `${tag}-${kind}-save-${index + 1}.gates`);
      const saveStart = performance.now();
      const saveResult = await runDownloadAction(page, 'Save Project', /(?:Saved to|Sent) .*\.(?:gates|gimpshop)/u, savePath);
      const saveDone = performance.now();
      const saveTelemetry = await page.evaluate(() => window.__perf3Data);
      await page.evaluate(() => window.__perf3End());
      const saved = saveResult.actionStatus;
      saveActions.push({
        index: index + 1,
        elapsedMs: actionElapsedMs(saveResult.marks, saveDone - saveStart),
        nodeElapsedMs: saveDone - saveStart,
        status: saved.saveStatus,
        historyPublished: saved.saveStatus === 'Saved project' || saved.saveStatus === 'Downloaded copy',
        savepointPublished: saved.saveStatus === 'Saved project' || saved.saveStatus === 'Downloaded copy',
        archive: archiveEvidence(savePath, expected),
        noticeObserved: saveResult.noticeObserved,
        marks: saveResult.marks,
        notices: saveResult.notices,
        records: saveTelemetry.records,
        gl: saveTelemetry.gl,
        longTasks: saveTelemetry.longTasks,
        totalBlockingTimeMs: totalBlockingTime(saveTelemetry.longTasks),
        maxFrameMs: Math.max(0, ...saveTelemetry.raf),
      });

      await page.evaluate(() => window.__perf3Begin());
      const exportPath = resolve(evidence, `${tag}-${kind}-export-${index + 1}.png`);
      const exportStart = performance.now();
      const exportResult = await runDownloadAction(page, 'Quick Export PNG', /Exported .*\.png/u, exportPath);
      const exportDone = performance.now();
      const exportTelemetry = await page.evaluate(() => window.__perf3Data);
      await page.evaluate(() => window.__perf3End());
      const outputPng = PNG.sync.read(await readFile(exportPath));
      exportActions.push({
        index: index + 1,
        elapsedMs: actionElapsedMs(exportResult.marks, exportDone - exportStart),
        nodeElapsedMs: exportDone - exportStart,
        bytes: (await readFile(exportPath)).byteLength,
        width: outputPng.width,
        height: outputPng.height,
        decodedSha256: sha256(outputPng.data),
        noticeObserved: exportResult.noticeObserved,
        marks: exportResult.marks,
        notices: exportResult.notices,
        records: exportTelemetry.records,
        gl: exportTelemetry.gl,
        longTasks: exportTelemetry.longTasks,
        totalBlockingTimeMs: totalBlockingTime(exportTelemetry.longTasks),
        maxFrameMs: Math.max(0, ...exportTelemetry.raf),
      });
    }
    const after = await status(page);
    const editing = process.env.PERF3_EDITING === '1' && kind === 'large-odd' ? await profileEditingAndNavigation(page) : null;
    const peakSamples = samples;
    return {
      case: kind,
      editing,
      input: kind === 'sample' ? { source: 'bundled-layered-sample' } : { file: fixture.path, width: fixture.width, height: fixture.height, inputSha256: sha256(fixture.inputPixels) },
      runtimeSourceHashes,
      structure: before.structure,
      elapsedMs: { openToVisible: opened - openedAt, saveToVisible: saveActions.map((action) => action.elapsedMs), exportToVisible: exportActions.map((action) => action.elapsedMs) },
      save: { historyPublished: saveActions.at(-1)?.historyPublished ?? false, savepointPublished: saveActions.at(-1)?.savepointPublished ?? false, actions: saveActions },
      export: { actions: exportActions },
      responsiveness: {
        open: { longTasks: openTelemetry.longTasks, totalBlockingTimeMs: totalBlockingTime(openTelemetry.longTasks), maxFrameMs: Math.max(0, ...openTelemetry.raf) },
        save: saveActions.map(({ longTasks, totalBlockingTimeMs, maxFrameMs }) => ({ longTasks, totalBlockingTimeMs, maxFrameMs })),
        export: exportActions.map(({ longTasks, totalBlockingTimeMs, maxFrameMs }) => ({ longTasks, totalBlockingTimeMs, maxFrameMs })),
      },
      stages: { open: openTelemetry.records, save: saveActions.map(({ records }) => records), export: exportActions.map(({ records }) => records) },
      gl: { open: openTelemetry.gl, save: saveActions.map(({ gl }) => gl), export: exportActions.map(({ gl }) => gl) },
      memory: { peakRssKb: Math.max(0, ...peakSamples.map((sample) => sample.rssKb)), peakCpuPercent: Math.max(0, ...peakSamples.map((sample) => sample.cpuPercent)), samples: peakSamples, processCount: Math.max(0, ...peakSamples.map((sample) => sample.processCount)) },
      cancellation: { supported: false, reason: 'Save Project and Quick Export PNG expose no production cancellation control.' },
      publication: { saveStatus: after.saveStatus, saveToast: saveActions.at(-1)?.notices.at(-1) ?? null, exportToast: exportActions.at(-1)?.notices.at(-1) ?? null },
    };
  } finally {
    clearInterval(sampler);
    await page.close().catch(() => {});
  }
}

const server = await createServer({
  root,
  configFile: resolve(root, 'vite.config.ts'),
  cacheDir: resolve(evidence, `vite-cache-${tag}`),
  logLevel: 'error',
  plugins: [profileTransform()],
  server: { host: '127.0.0.1', port: 0, watch: null, fs: { allow: [root, evidence] } },
});
await server.listen();
const origin = server.resolvedUrls.local[0];
const browserArgs = ['--enable-webgl', '--ignore-gpu-blocklist', '--window-size=1440,1000'];
if (process.env.PERF3_ANGLE) browserArgs.push(`--use-angle=${process.env.PERF3_ANGLE}`);
const browserServer = await chromium.launchServer({ headless: true, executablePath: chromePath, args: browserArgs });
const browser = await chromium.connect(browserServer.wsEndpoint());
const context = await browser.newContext({ acceptDownloads: true });
await context.addInitScript(instrumentationInit);

const fixtures = await writeFixtures();
const results = [];
try {
  if (mode === 'all' || mode === 'sample') results.push(await runCase(context, browserServer.process().pid, null, 'sample'));
  if (mode === 'all' || mode === 'png' || mode === 'small') {
    for (const fixture of fixtures) results.push(await runCase(context, browserServer.process().pid, fixture, fixture.name));
  }
  const environment = await context.newPage().then(async (page) => {
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const value = await page.evaluate(() => {
      const canvas = document.querySelector('#canvas-workspace canvas');
      const gl = canvas?.getContext('webgl2');
      const renderer = gl?.getExtension('WEBGL_debug_renderer_info');
      return { userAgent: navigator.userAgent, renderer: renderer ? gl.getParameter(renderer.UNMASKED_RENDERER_WEBGL) : 'unavailable', dimensions: [innerWidth, innerHeight] };
    });
    await page.close();
    return value;
  });
  const receipt = { runner: 'perf3-document-io-v1', mode, tag, root, ref: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), sourceSha256, environment, results };
  const path = resolve(evidence, `${tag}.json`);
  await writeFile(path, JSON.stringify(receipt, null, 2));
  console.log(JSON.stringify({ path, ref: receipt.ref, cases: results.map((result) => ({ case: result.case, elapsedMs: result.elapsedMs, structure: result.structure, saveBytes: result.save.actions.at(-1)?.archive.archiveBytes ?? null, exportBytes: result.export.actions.at(-1)?.bytes ?? null, peakRssKb: result.memory.peakRssKb })) }));
} finally {
  await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await browserServer.close().catch(() => {});
  await server.close().catch(() => {});
}
