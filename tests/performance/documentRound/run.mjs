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
const tag = process.env.PERF3_TAG || `io-${root.split('/').at(-1)}`;
const chromePath = process.env.PERF3_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sourceFiles = [
  'src/ui/canvas/CanvasView.tsx',
  'src/ui/canvas/hooks/useDocumentIO.ts',
  'src/lib/project/gimpshop.ts',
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
      const cleanId = id.split('?')[0];
      if (cleanId === resolve(root, 'src/lib/export/pngWriter.ts')) {
        code = code.replace("import { zlibSync } from 'fflate';", "import { zlibSync as __perf3NativeZlibSync } from 'fflate';");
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
        code = code.replace("import { strFromU8, strToU8, zipSync, type Zippable } from 'fflate';", "import { strFromU8, strToU8, zipSync as __perf3NativeZipSync, type Zippable } from 'fflate';");
        code = code.replace('return zipSync(files, { level: 6 });', "const __perf3ZipStarted = performance.now();\n  const __perf3Archive = __perf3NativeZipSync(files, { level: 6 });\n  globalThis.__perf3Record?.('archive.zip', performance.now() - __perf3ZipStarted, __perf3Archive.byteLength);\n  return __perf3Archive;");
        return { code, map: null };
      }
      if (cleanId === resolve(root, 'src/engine/CompositorReadback.ts')) {
        const signature = 'readTextureSrgb(texture: Texture, width: number, height: number, maskOnly: boolean): ReadbackPixels {';
        code = code.replace(signature, '__perf3ReadTextureSrgb(texture: Texture, width: number, height: number, maskOnly: boolean): ReadbackPixels {');
        const marker = '  /**\n   * Reads an in-bounds top-left source region';
        const insertion = `  readTextureSrgb(texture: Texture, width: number, height: number, maskOnly: boolean): ReadbackPixels {
    const started = performance.now();
    try {
      return this.__perf3ReadTextureSrgb(texture, width, height, maskOnly);
    } finally {
      globalThis.__perf3Record?.('compositor.readback', performance.now() - started, width * height * 4);
    }
  }

`;
        if (code.includes(marker)) code = code.replace(marker, insertion + marker);
        return { code, map: null };
      }
      if (cleanId === resolve(root, 'src/engine/gl/texture.ts')) {
        code = code.replace('  uploadImage(source: TexImageSource): void {', '  __perf3UploadImage(source: TexImageSource): void {');
        code = code.replace('  uploadPixels(data: ArrayBufferView | null, format = this.format, type = this.type): void {', '  __perf3UploadPixels(data: ArrayBufferView | null, format = this.format, type = this.type): void {');
        code = code.replace('  uploadSubPixels(\n', '  __perf3UploadSubPixels(\n');
        const marker = '  resize(width: number, height: number): void {';
        const insertion = `  uploadImage(source: TexImageSource): void {
    const started = performance.now();
    try { return this.__perf3UploadImage(source); }
    finally { globalThis.__perf3Record?.('texture.upload-image', performance.now() - started, this.width * this.height * 4); }
  }

  uploadPixels(data: ArrayBufferView | null, format = this.format, type = this.type): void {
    const started = performance.now();
    try { return this.__perf3UploadPixels(data, format, type); }
    finally { globalThis.__perf3Record?.('texture.upload', performance.now() - started, data?.byteLength ?? 0); }
  }

  uploadSubPixels(xOffset: number, yOffset: number, width: number, height: number, data: ArrayBufferView, format = this.format, type = this.type): void {
    const started = performance.now();
    try { return this.__perf3UploadSubPixels(xOffset, yOffset, width, height, data, format, type); }
    finally { globalThis.__perf3Record?.('texture.upload-sub', performance.now() - started, data.byteLength); }
  }

`;
        if (code.includes(marker)) code = code.replace(marker, insertion + marker);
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
    started: 0,
  };
  globalThis.__perf3Data = data;
  globalThis.__perf3Record = (name, ms, bytes = null) => {
    if (data.active) data.records.push({ name, ms, bytes });
  };
  globalThis.__perf3Begin = () => {
    data.active = true;
    data.started = performance.now();
    data.records.length = 0;
    data.gl.length = 0;
    data.longTasks.length = 0;
    data.raf.length = 0;
    data.notices.length = 0;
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
  const specs = [
    { name: 'small-odd', width: 37, height: 29 },
    { name: 'large-odd', width: 1600, height: 1001 },
  ];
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

async function waitForStatus(page, predicate, timeout = 120000) {
  await page.waitForFunction(predicate, null, { timeout });
}

async function status(page) { return page.evaluate(() => window.gimpshopAutomation?.getStatus()); }

async function waitForNotice(page, pattern, timeout = 120000) {
  await page.waitForFunction((source) => [...document.querySelectorAll('[role="status"], [aria-live]')].some((node) => new RegExp(source, 'u').test(node.textContent ?? '')), pattern.source, { timeout });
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
  await input.setInputFiles(fixture.path);
  await waitForStatus(page, () => Boolean(window.gimpshopAutomation?.getStatus?.().document));
  await waitForNotice(page, /^Opened /u);
  await settleCanvas(page);
}

async function openSample(page) {
  await page.getByRole('button', { name: 'Open the layered sample document' }).click();
  await waitForStatus(page, () => {
    const value = window.gimpshopAutomation?.getStatus?.();
    return Boolean(value?.document && value.structure.layerCount >= 3 && value.structure.maskCount >= 1);
  });
  await waitForNotice(page, /Opened layered sample project/u);
  await settleCanvas(page);
}

async function runDownloadAction(page, label, noticePattern, outputPath) {
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: label, exact: true }).click();
  const download = await downloadPromise;
  await download.saveAs(outputPath);
  await waitForNotice(page, noticePattern);
  return download;
}

async function runCase(context, browserPid, fixture, kind) {
  const page = await context.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const samples = [];
  const sampler = setInterval(() => { const sample = processSample(browserPid); if (sample) samples.push({ t: Date.now(), ...sample }); }, 100);
  page.on('console', (message) => { if (message.type() === 'error') console.error(`[${kind}:console] ${message.text()}`); });
  page.on('pageerror', (error) => console.error(`[${kind}:pageerror] ${error.message}`));
  try {
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.locator('#canvas-workspace').waitFor({ state: 'visible' });
    await waitForStatus(page, () => Boolean(window.gimpshopAutomation));
    await page.evaluate(() => window.__perf3ObserveLive());
    const openedAt = performance.now();
    if (kind === 'sample') await openSample(page); else await openFixture(page, fixture);
    const opened = performance.now();
    const before = await status(page);
    await page.evaluate(() => window.__perf3Begin());
    const savePath = resolve(evidence, `${tag}-${kind}.gimpshop`);
    const saveStart = performance.now();
    await runDownloadAction(page, 'Save Project', /Downloaded .*\.gimpshop/u, savePath);
    const saveDone = performance.now();
    const saved = await status(page);
    await page.evaluate(() => window.__perf3End());
    const saveTelemetry = await page.evaluate(() => window.__perf3Data);
    const expected = kind === 'small-odd' || kind === 'large-odd' ? { width: fixture.width, height: fixture.height, data: fixture.inputPixels } : null;
    const archive = archiveEvidence(savePath, expected);

    await page.evaluate(() => window.__perf3Begin());
    const exportPath = resolve(evidence, `${tag}-${kind}.png`);
    const exportStart = performance.now();
    await runDownloadAction(page, 'Quick Export PNG', /Exported .*\.png/u, exportPath);
    const exportDone = performance.now();
    await page.evaluate(() => window.__perf3End());
    const exportTelemetry = await page.evaluate(() => window.__perf3Data);
    const outputPng = PNG.sync.read(await readFile(exportPath));
    const after = await status(page);
    return {
      case: kind,
      input: kind === 'sample' ? { source: 'bundled-layered-sample' } : { file: fixture.path, width: fixture.width, height: fixture.height, inputSha256: sha256(fixture.inputPixels) },
      structure: before.structure,
      elapsedMs: { openToVisible: opened - openedAt, saveToVisible: saveDone - saveStart, exportToVisible: exportDone - exportStart },
      save: { historyPublished: saved.saveStatus === 'Downloaded copy', archive },
      export: { bytes: (await readFile(exportPath)).byteLength, width: outputPng.width, height: outputPng.height, decodedSha256: sha256(outputPng.data) },
      responsiveness: {
        save: { longTasks: saveTelemetry.longTasks, maxFrameMs: Math.max(0, ...saveTelemetry.raf) },
        export: { longTasks: exportTelemetry.longTasks, maxFrameMs: Math.max(0, ...exportTelemetry.raf) },
      },
      stages: { save: saveTelemetry.records, export: exportTelemetry.records },
      gl: { save: saveTelemetry.gl, export: exportTelemetry.gl },
      memory: { peakRssKb: Math.max(0, ...samples.map((sample) => sample.rssKb)), peakCpuPercent: Math.max(0, ...samples.map((sample) => sample.cpuPercent)), samples, processCount: Math.max(0, ...samples.map((sample) => sample.processCount)) },
      cancellation: { supported: false, reason: 'Save Project and Quick Export PNG expose no production cancellation control.' },
      publication: { saveStatus: after.saveStatus, saveToast: saveTelemetry.notices.at(-1) ?? null, exportToast: exportTelemetry.notices.at(-1) ?? null },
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
const browserServer = await chromium.launchServer({ headless: true, executablePath: chromePath, args: ['--enable-webgl', '--ignore-gpu-blocklist', '--use-angle=metal', '--window-size=1440,1000'] });
const browser = await chromium.connect(browserServer.wsEndpoint());
const context = await browser.newContext({ acceptDownloads: true });
await context.addInitScript(instrumentationInit);

const fixtures = await writeFixtures();
const results = [];
try {
  if (mode === 'all' || mode === 'sample') results.push(await runCase(context, browserServer.process().pid, null, 'sample'));
  if (mode === 'all' || mode === 'png') {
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
  console.log(JSON.stringify({ path, ref: receipt.ref, cases: results.map((result) => ({ case: result.case, elapsedMs: result.elapsedMs, structure: result.structure, saveBytes: result.save.archive.archiveBytes, exportBytes: result.export.bytes, peakRssKb: result.memory.peakRssKb })) }));
} finally {
  await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await browserServer.close().catch(() => {});
  await server.close().catch(() => {});
}
