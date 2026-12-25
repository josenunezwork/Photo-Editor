import { LOOK_RUN_CODE_DIGEST } from '../methodLocalDigest/runCode';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import jpeg from 'jpeg-js';
import { afterEach, expect, it, vi } from 'vitest';
import { localMethodFixture, localMethodPixels } from '@/test/localMethodFixture';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { learnBrandMarks, serializeBrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import * as methodBrandMarksModule from '@/lib/automation/generalImage/methodBrandMarks';
import { localMethodIdentity } from '@/lib/automation/generalImage/methodLocalCatalog';
import { SAM31_BACKEND, SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID } from '@/lib/segmentation/localSamIdentity';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import * as capabilitySandbox from './capabilityNodeSandbox';
import * as localMethod from './localMethod';
import * as methodWorker from './methodWorker';
import { executeMethodWork } from './methodWorker';
import * as methodRecurringCaptions from './methodRecurringCaptions';
import { openCompletedMethodRun, planMethodFiles, runMethodFiles, runRoleProgramMethodFiles } from './methodRun';
import { METHOD_EXCEPTION_ACTION_TEXT, METHOD_LOGO_VISIBILITY_REASON } from './report';
import { SOURCE_WORKERS } from '../batchBuild/sourceWorkers';
import { applyOrientation, decodeSourceSrgb } from '../marketplaceBatch/decode';

const roots: string[] = [];
afterEach(async () => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'local-method-')); roots.push(root);
  const input = join(root, 'in'), out = join(root, 'out'); await mkdir(input);
  const source = localMethodPixels(), bytes = encodeRgba8Png({ ...source, data: source.rgba });
  await writeFile(join(input, 'product.png'), bytes);
  return { root, input, out, source, bytes, jobs: 1, execute: executeMethodWork, method: await localMethodFixture() };
}

it('binds supplied mattes to upright JPEG pixels for both swapped and unchanged dimensions', async () => {
  const fixture = await setup();
  const { width, height } = fixture.source;
  const rgba = new Uint8Array(width * height * 4).fill(255);
  const matte = new Uint8Array(rgba.length);
  for (let y = 28; y < 119; y++) {
    for (let x = 31; x < 107; x++) {
      const offset = (y * width + x) * 4;
      rgba.set([x < 70 ? 55 : 125, 75, 110, 255], offset);
      matte[offset + 3] = 255;
    }
  }
  const compressed = jpeg.encode({ width, height, data: rgba }, 98).data;
  const mattes = join(fixture.root, 'mattes');
  await mkdir(mattes);
  const sources: string[] = [];
  for (const orientation of [3, 6]) {
    const exif = Buffer.from('ffe100224578696600004d4d002a00000008000101120003000000010000000000000000', 'hex');
    exif.writeUInt16BE(orientation, 28);
    const oriented = Buffer.concat([compressed.subarray(0, 2), exif, compressed.subarray(2)]);
    const decoded = await decodeSourceSrgb(oriented);
    if (!decoded.ok) throw new Error(decoded.reason);
    expect(decoded.source.orientation).toBe(orientation);
    const upright = decoded.source;
    const uprightMatte = applyOrientation(matte, width, height, orientation);
    const mattePng = encodeRgba8Png({ ...uprightMatte, data: uprightMatte.rgba });
    const reference = encodeRgba8Png({ width: upright.width, height: upright.height, data: upright.rgba });
    for (const [name, bytes] of [[`camera-${orientation}.jpg`, oriented], [`upright-${orientation}.png`, reference]] as const) {
      await writeFile(join(fixture.input, name), bytes);
      await writeFile(join(mattes, `${hash(bytes)}.png`), mattePng);
      sources.push(name);
    }
  }
  const result = await runRoleProgramMethodFiles({ ...fixture, sources, mattes, brandMarks: 'off' });
  expect(result?.failedInputs).toEqual([]);
  expect(result?.photos).toHaveLength(4);
  for (const orientation of [3, 6]) {
    expect(await readFile(join(fixture.out, `camera-${orientation}-result.png`)))
      .toEqual(await readFile(join(fixture.out, `upright-${orientation}-result.png`)));
  }
});

const admission = {
  localMethodImplementationDigest: LOOK_RUN_CODE_DIGEST,
  sam31: { enabled: false, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: SAM31_BACKEND },
  isNet: { enabled: false, modelId: SALIENT_OBJECT_MODEL.id, sha256: SALIENT_OBJECT_MODEL.sha256, url: SALIENT_OBJECT_MODEL.url },
};

// The route check spans cold worker starts for both enabled and disabled settings.
it('binds the actual CLI route settings and refuses to resume after either route is enabled or disabled', async () => {
  const fixture = await setup();
  const settings = join(fixture.root, 'engine.json');
  vi.stubEnv('GIMPSHOP_ENGINE_SETTINGS', settings);
  vi.stubEnv('GIMPSHOP_LOCAL_OBJECT_MODEL', 'off');
  const cli = { ...fixture, execute: undefined };
  await runMethodFiles(cli);
  expect(JSON.parse(await readFile(join(cli.out, 'run.json'), 'utf8')).subjectAdmission).toEqual(admission);

  await writeFile(settings, JSON.stringify({ 'sam31-python': '/test/python', 'sam31-checkpoint': '/test/checkpoint', 'sam31-code-root': '/test/sam' }));
  await expect(runMethodFiles({ ...cli, resume: true })).rejects.toThrow(/SAM 3\.1.*enabled state/i);
  vi.stubEnv('GIMPSHOP_LOCAL_OBJECT_MODEL', 'on');
  await expect(runMethodFiles({ ...cli, resume: true })).rejects.toThrow(/SAM 3\.1.*IS-Net.*enabled state/i);

  const fresh = { ...cli, out: join(fixture.root, 'fresh') };
  await runMethodFiles(fresh);
  expect(JSON.parse(await readFile(join(fresh.out, 'run.json'), 'utf8')).subjectAdmission).toEqual({
    // The python under test has no compiled Core ML encoder beside it, so the run binds the MPS encoder.
    ...admission, sam31: { ...admission.sam31, enabled: true, encoder: 'mps' }, isNet: { ...admission.isNet, enabled: true },
  });
  expect((await runMethodFiles({ ...fresh, resume: true })).written).toBe(1);
  vi.stubEnv('GIMPSHOP_LOCAL_OBJECT_MODEL', 'off');
  await expect(runMethodFiles({ ...fresh, resume: true })).rejects.toThrow(/IS-Net.*enabled state/i);
}, 180_000);

it('stops when a worker sees different settings from the ones bound by the run', async () => {
  const fixture = await setup();
  const settings = join(fixture.root, 'engine.json');
  vi.stubEnv('GIMPSHOP_ENGINE_SETTINGS', settings);
  vi.stubEnv('GIMPSHOP_LOCAL_OBJECT_MODEL', 'off');
  const openSupport = localMethod.openCatalogueSubjectSupport;
  const changeSettings = vi.spyOn(localMethod, 'openCatalogueSubjectSupport').mockImplementationOnce(async options => {
    const support = await openSupport(options);
    await writeFile(settings, JSON.stringify({ 'sam31-python': '/test/python', 'sam31-checkpoint': '/test/checkpoint', 'sam31-code-root': '/test/sam' }));
    return support;
  });
  try {
    await expect(runMethodFiles({ ...fixture, execute: undefined })).rejects.toThrow(/SAM 3\.1.*enabled state/i);
    expect(await readFile(join(fixture.out, 'rows.ndjson'), 'utf8')).toBe('');
    expect((await readdir(fixture.out)).sort()).toEqual(['rows.ndjson', 'run.json']);
  } finally {
    changeSettings.mockRestore();
  }
});

/** Ten photos run through stand-in workers, so the test counts the workers a run starts without starting any. */
async function workerRun(photos: number) {
  const fixture = await setup();
  for (let i = 1; i < photos; i++) await writeFile(join(fixture.input, `${i}.png`), fixture.bytes);
  vi.stubEnv('GIMPSHOP_ENGINE_SETTINGS', join(fixture.root, 'engine.json'));
  vi.stubEnv('GIMPSHOP_LOCAL_OBJECT_MODEL', 'off');
  const noBrowser = () => Promise.reject(new Error('These photos decode without a browser.'));
  const prepare = vi.spyOn(methodWorker, 'prepareMethodSetPhoto');
  const captions = vi.spyOn(methodRecurringCaptions, 'learnRecurringCatalogueCaptions');
  const execute = vi.fn(executeMethodWork);
  const started = vi.spyOn(methodWorker, 'createMethodWorker').mockImplementation(() => ({
    prepare: photo => methodWorker.prepareMethodSetPhoto(photo, noBrowser),
    caption: photo => methodRecurringCaptions.measureCaptionPhoto(photo, noBrowser),
    execute: (photo, context) => execute({ ...context.run, ...photo }),
    person: () => Promise.reject(new Error('unused')),
    close: async () => {},
  }));
  const budget = vi.spyOn(methodWorker, 'methodWorkerCount').mockReturnValue(8);
  const { execute: _inProcess, jobs: _jobs, ...options } = fixture;
  return { options, prepare, captions, execute, started, budget, restore: () => [prepare, captions, started, budget].forEach(spy => spy.mockRestore()) };
}
/** In-flight `execute` calls, so a test can see how many workers photo work reached at once. */
function trackConcurrency(execute: ReturnType<typeof vi.fn>, real: typeof executeMethodWork) {
  const seen = { now: 0, max: 0 };
  execute.mockImplementation(async (work: Parameters<typeof executeMethodWork>[0]) => {
    seen.max = Math.max(seen.max, ++seen.now);
    await new Promise(resolve => setTimeout(resolve, 15));
    try { return await real(work); } finally { seen.now--; }
  });
  return seen;
}

it('sizes the set scans to the set and photo work to the photos left, with --jobs capping both', async () => {
  const { options, execute, started, budget, restore } = await workerRun(40);
  try {
    const crash = { ...options, onProgress: (progress: { completed: number }) => {
      if (progress.completed === 38) throw new Error('simulated-crash');
    } };
    await expect(runMethodFiles(crash)).rejects.toThrow('simulated-crash');
    started.mockClear(); execute.mockClear();
    const seen = trackConcurrency(execute, executeMethodWork);
    expect(await runMethodFiles({ ...options, resume: true })).toMatchObject({ count: 40, written: 40 });
    expect(started).toHaveBeenCalledTimes(8);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(seen.max).toBeLessThanOrEqual(2);

    // An explicit --jobs 3 is a hard cap on both.
    budget.mockImplementation(requested => requested ?? 8);
    await expect(runMethodFiles({ ...crash, jobs: 3, out: join(options.root, 'capped') })).rejects.toThrow('simulated-crash');
    started.mockClear(); execute.mockClear();
    const capped = trackConcurrency(execute, executeMethodWork);
    await runMethodFiles({ ...options, jobs: 3, out: join(options.root, 'capped'), resume: true });
    expect(started).toHaveBeenCalledTimes(3);
    expect(capped.max).toBeLessThanOrEqual(2);
  } finally { restore(); }
}, 180_000);

it('round-trips a look with logos, maxEnlargement and whenTooSmall and supports auto, off and saved-file --brand-marks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'local-method-marks-'));
  roots.push(root);
  const input = join(root, 'in'), outAuto = join(root, 'out-auto');
  await mkdir(input);
  const rasters: Array<{ width: number; height: number; rgba: Uint8Array }> = [];
  const specs = [
    { name: 'a.png', px: 56, py: 44, pw: 92, ph: 112, rgb: [55, 75, 105] },
    { name: 'b.png', px: 76, py: 54, pw: 72, ph: 96, rgb: [125, 65, 55] },
    { name: 'c.png', px: 48, py: 68, pw: 110, ph: 72, rgb: [45, 105, 70] },
  ] as const;
  for (const s of specs) {
    const width = 220, height = 220, rgba = new Uint8Array(width * height * 4).fill(255);
    for (let y = s.py; y < s.py + s.ph; y++) {
      for (let x = s.px; x < s.px + s.pw; x++) rgba.set([s.rgb[0], s.rgb[1], s.rgb[2], 255], (y * width + x) * 4);
    }
    const mx = width - 54, my = height - 20, mw = 46, mh = 15;
    for (let y = my; y < my + mh; y++) {
      for (let x = mx; x < mx + mw; x++) {
        const inner = y >= my + 5 && y < my + 10 && x >= mx + 8 && x < mx + mw - 8 && ((x - mx) % 6) < 4;
        rgba.set(inner ? [255, 255, 255, 255] : [18, 72, 138, 255], (y * width + x) * 4);
      }
    }
    rasters.push({ width, height, rgba });
    await writeFile(join(input, s.name), encodeRgba8Png({ width, height, data: rgba }));
  }

  const baseMethod = await localMethodFixture();
  const methodWithNewFields = {
    ...baseMethod,
    artifact: {
      ...baseMethod.artifact,
      targetProfile: { ...baseMethod.artifact.targetProfile, width: 240, height: 240 },
      logos: { policy: 'remove' as const },
      maxEnlargement: 1.25,
      whenTooSmall: 'keep-size' as const,
    },
  };
  const methodPath = join(root, 'look.json');
  await writeFile(methodPath, JSON.stringify(methodWithNewFields, null, 2));
  const roundTripped = JSON.parse(await readFile(methodPath, 'utf8'));

  // Auto-learns across --in because marks are always learned from the input set unless opted out.
  const autoReceipt = await runMethodFiles({ method: roundTripped, input, out: outAuto, jobs: 1, execute: executeMethodWork });
  expect(autoReceipt).toMatchObject({ count: 3, written: 3, needsCheck: 0 });
  const runBinding = JSON.parse(await readFile(join(outAuto, 'run.json'), 'utf8')) as { brandMarksDigest?: string };
  expect(runBinding.brandMarksDigest).toMatch(/^[a-f0-9]{64}$/);
  const outPng = await decodeRgba8Png(await readFile(join(outAuto, '0001-a.png-result.png')));
  // Old bottom-right corner mark was cleanly removed on the output canvas.
  const checkOffset = ((240 - 12) * 240 + (240 - 24)) * 4;
  expect(Array.from(outPng.data.slice(checkOffset, checkOffset + 4))).toEqual([255, 255, 255, 255]);

  // Resume with a different --brand-marks setting fails the binding check.
  await expect(runMethodFiles({ method: roundTripped, input, out: outAuto, jobs: 1, execute: executeMethodWork, brandMarks: 'off', resume: true }))
    .rejects.toThrow('existing-output-hash-mismatch');

  // A saved set learned from at least three different photos stands in for learning; the run reads it from the file.
  expect('parseBrandMarkSet' in methodBrandMarksModule).toBe(false);
  const marksFile = join(root, 'marks.json');
  const savedSet = serializeBrandMarkSet(learnBrandMarks(rasters));
  await writeFile(marksFile, savedSet);
  const fileReceipt = await runMethodFiles({
    method: roundTripped,
    input,
    out: join(root, 'out-file'),
    jobs: 1,
    execute: executeMethodWork,
    brandMarks: marksFile,
  });
  expect(fileReceipt).toMatchObject({ count: 3, written: 3, needsCheck: 0,
    brandMarks: { mode: 'file', source: 'marks.json', digest: hash(new TextEncoder().encode(savedSet)), photos: 3, templates: 1 } });

  // CLI help documents the saved-file form and notes that marks are learned from at least three different photos.
  const execFileAsync = promisify(execFile);
  const helpResult = await execFileAsync(process.execPath, [
    './node_modules/vite-node/vite-node.mjs',
    'scripts/method.ts',
    '--help',
  ], { cwd: process.cwd() });
  expect(helpResult.stdout).toContain('--brand-marks auto|off|FILE');
  expect(helpResult.stdout).toContain('--save-brand-marks FILE');
  expect(helpResult.stdout).toContain('[--allow-smaller]');
  expect(helpResult.stdout).toMatch(/at least three different photos/i);

  // A look WITHOUT a `logos` field still learns marks by default on the CLI (`keep` behaviour), while `--brand-marks off` opts out and records `off` in receipt.json.
  const outDefaultNoLogos = join(root, 'out-default-no-logos'), outOptedOut = join(root, 'out-off');
  const methodWithoutLogos = {
    ...baseMethod,
    artifact: {
      ...baseMethod.artifact,
      targetProfile: { ...baseMethod.artifact.targetProfile, width: 240, height: 240 },
      maxEnlargement: 1.25,
      whenTooSmall: 'keep-size' as const,
    },
  };
  expect(methodWithoutLogos.artifact).not.toHaveProperty('logos');
  const defaultNoLogosReceipt = await runMethodFiles({ method: methodWithoutLogos, input, out: outDefaultNoLogos, jobs: 1, execute: executeMethodWork });
  expect(defaultNoLogosReceipt).toMatchObject({
    count: 3,
    written: 3,
    needsCheck: 0,
    brandMarks: { mode: 'auto', photos: 3, templates: 1 },
  });
  const firstExecution = defaultNoLogosReceipt.rows[0]!.execution as { derived?: { markAction?: string } };
  expect(firstExecution.derived?.markAction).toBe('kept');

  const offReceipt = await runMethodFiles({ method: methodWithoutLogos, input, out: outOptedOut, jobs: 1, execute: executeMethodWork, brandMarks: 'off' });
  expect(offReceipt.brandMarks).toBe('off');
  expect(JSON.parse(await readFile(join(outOptedOut, 'receipt.json'), 'utf8')).brandMarks).toBe('off');
  // Without mark learning, the detached corner badge triggers more-than-one-product rather than sneaking into the matte.
  expect(offReceipt).toMatchObject({ count: 3, written: 0, needsCheck: 3 });
  expect(offReceipt.rows.every(r => r.failures.includes('more-than-one-product'))).toBe(true);
});

/** Paints one product on white with an optional bottom-right corner badge. */
function shopPhoto(product: { x: number; y: number; pw: number; ph: number; rgb: readonly [number, number, number] }, badge: 'shop' | 'other' | null) {
  const w = 600, h = 600, rgba = new Uint8Array(w * h * 4).fill(255);
  for (let y = product.y; y < product.y + product.ph; y++) {
    for (let x = product.x; x < product.x + product.pw; x++) rgba.set([...product.rgb, 255], (y * w + x) * 4);
  }
  for (let y = h - 54; y < h - 14; y++) {
    for (let x = w - 138; x < w - 14; x++) {
      const rx = x - (w - 138), ry = y - (h - 54);
      if (badge === 'shop') {
        const border = rx < 3 || rx >= 121 || ry < 3 || ry >= 37;
        const letter = ry >= 10 && ry < 30 && ((rx >= 14 && rx < 34) || (rx >= 46 && rx < 68) || (rx >= 80 && rx < 106));
        if (border || letter) rgba.set([36, 72, 132, 255], (y * w + x) * 4);
      } else if (badge === 'other' && ry >= 6 && ry < 34 && rx >= 30 && rx < 124) {
        rgba.set([214, 120, 24, 255], (y * w + x) * 4);
      }
    }
  }
  return encodeRgba8Png({ width: w, height: h, data: rgba });
}

/** Three photos sharing the shop badge, single-photo SKU folders with the same or a different badge, and a replace Look. */
async function savedMarkFixture() {
  const root = await mkdtemp(join(tmpdir(), 'local-method-saved-marks-'));
  roots.push(root);
  const folders = { learn: join(root, 'learn'), sku: join(root, 'sku-1'), other: join(root, 'sku-2') };
  await Promise.all(Object.values(folders).map(folder => mkdir(folder)));
  await writeFile(join(folders.learn, 'locker-1.png'), shopPhoto({ x: 160, y: 60, pw: 280, ph: 460, rgb: [64, 82, 108] }, 'shop'));
  await writeFile(join(folders.learn, 'locker-2.png'), shopPhoto({ x: 110, y: 65, pw: 310, ph: 450, rgb: [128, 76, 62] }, 'shop'));
  await writeFile(join(folders.learn, 'locker-3.png'), shopPhoto({ x: 190, y: 50, pw: 240, ph: 440, rgb: [54, 114, 78] }, 'shop'));
  const skuBytes = Buffer.from(shopPhoto({ x: 140, y: 70, pw: 300, ph: 430, rgb: [92, 60, 120] }, 'shop'));
  const otherBytes = Buffer.from(shopPhoto({ x: 170, y: 55, pw: 260, ph: 450, rgb: [70, 110, 120] }, 'other'));
  await writeFile(join(folders.sku, 'mailbox.png'), skuBytes);
  await writeFile(join(folders.other, 'mailbox.png'), otherBytes);
  const logo = new Uint8Array(80 * 20 * 4);
  for (let y = 4; y < 16; y++) for (let x = 4; x < 76; x++) logo.set([20, 42, 74, 255], (y * 80 + x) * 4);
  const mark = await methodBrandMarksModule.encodeReplacementMarkPng({ width: 80, height: 20, rgba: logo, corner: 'bottom-right', size: 0.2 });
  const base = await localMethodFixture();
  const method = { ...base, artifact: { ...base.artifact,
    targetProfile: { ...base.artifact.targetProfile, width: 1000, height: 1000 },
    logos: { policy: 'replace' as const, mark }, maxEnlargement: 1.25, whenTooSmall: 'keep-size' as const } };
  return { root, folders, method, skuBytes, otherBytes, marks: join(root, 'shop-marks.json') };
}

const ENOENT = { code: 'ENOENT' };

it('saves marks learned on three photos and imports them on a one-photo folder without learning there', async () => {
  const fixture = await savedMarkFixture();
  const run = (input: string, out: string, extra: Partial<Parameters<typeof runMethodFiles>[0]> = {}) =>
    runMethodFiles({ method: fixture.method, input, out: join(fixture.root, out), jobs: 1, execute: executeMethodWork, ...extra });

  const learned = await run(fixture.folders.learn, 'out-learn', { saveBrandMarks: fixture.marks });
  expect(learned).toMatchObject({ count: 3, written: 3, needsCheck: 0, brandMarks: { mode: 'auto', photos: 3, templates: 1 } });
  const savedBytes = await readFile(fixture.marks);
  expect((await stat(fixture.marks)).mode & 0o777).toBe(0o600);
  const saved = methodBrandMarksModule.deserializeBrandMarkSet(savedBytes.toString('utf8'))!;
  expect(saved).toMatchObject({ photos: 3, templates: [expect.objectContaining({ witnesses: 3 })] });
  expect(savedBytes.toString('utf8')).toBe(serializeBrandMarkSet(saved));

  // Saving never replaces a file, and only a learned set with shared marks can be saved; each refusal happens before --out exists.
  await expect(run(fixture.folders.learn, 'out-again', { saveBrandMarks: fixture.marks })).rejects.toThrow(/never overwritten/);
  await expect(readdir(join(fixture.root, 'out-again'))).rejects.toMatchObject(ENOENT);
  expect(await readFile(fixture.marks)).toEqual(savedBytes);
  const fresh = join(fixture.root, 'fresh-marks.json');
  await expect(run(fixture.folders.sku, 'out-too-few', { saveBrandMarks: fresh })).rejects.toThrow(/--save-brand-marks.*no shared marks/);
  await expect(run(fixture.folders.learn, 'out-off', { saveBrandMarks: fresh, brandMarks: 'off' })).rejects.toThrow(/--save-brand-marks.*--brand-marks auto/);
  await expect(run(fixture.folders.learn, 'out-file', { saveBrandMarks: fresh, brandMarks: fixture.marks })).rejects.toThrow(/--save-brand-marks.*--brand-marks auto/);
  await expect(run(fixture.folders.learn, 'out-inside', { saveBrandMarks: join(fixture.folders.learn, 'marks.json') })).rejects.toThrow(/outside the input and output/);
  for (const out of ['out-too-few', 'out-off', 'out-file', 'out-inside']) await expect(readdir(join(fixture.root, out))).rejects.toMatchObject(ENOENT);
  await expect(readFile(fresh)).rejects.toMatchObject(ENOENT);

  const learner = vi.spyOn(methodBrandMarksModule, 'createBrandMarkLearner');
  try {
    const imported = await run(fixture.folders.sku, 'out-sku', { brandMarks: fixture.marks });
    expect(learner).not.toHaveBeenCalled();
    expect(imported).toMatchObject({ count: 1, written: 1, needsCheck: 0, providerRequests: 0, providerSpend: 0,
      brandMarks: { mode: 'file', source: 'shop-marks.json', digest: hash(savedBytes), photos: 3, templates: 1 } });
    expect((imported.rows[0]!.execution as { derived?: { markAction?: string } }).derived?.markAction).toBe('replaced');
    const receiptText = await readFile(join(fixture.root, 'out-sku', 'receipt.json'), 'utf8');
    expect(receiptText).not.toContain(fixture.root);
    const png = await decodeRgba8Png(await readFile(join(fixture.root, 'out-sku', '0001-mailbox.png-result.png')));
    // The shop badge's blue is gone and the replacement's navy fills its 72 × 12 ink share of the 200 × 50 logo box.
    let oldBlue = 0, newNavy = 0;
    for (let y = 850; y < 1000; y++) for (let x = 700; x < 1000; x++) {
      const o = (y * 1000 + x) * 4, [r, g, b] = [png.data[o]!, png.data[o + 1]!, png.data[o + 2]!];
      if (Math.abs(r - 36) < 12 && Math.abs(g - 72) < 12 && Math.abs(b - 132) < 12) oldBlue++;
      if (r === 20 && g === 42 && b === 74) newNavy++;
    }
    expect(oldBlue).toBe(0);
    expect(newNavy).toBeGreaterThan(4500);
    expect(await readFile(join(fixture.folders.sku, 'mailbox.png'))).toEqual(fixture.skuBytes);
  } finally {
    learner.mockRestore();
  }
}, 180_000);

it('holds a photo whose corner mark differs from an imported set and writes no product pixels', async () => {
  const fixture = await savedMarkFixture();
  await runMethodFiles({ method: fixture.method, input: fixture.folders.learn, out: join(fixture.root, 'out-learn'),
    jobs: 1, execute: executeMethodWork, saveBrandMarks: fixture.marks });
  const out = join(fixture.root, 'out-other');
  const receipt = await runMethodFiles({ method: fixture.method, input: fixture.folders.other, out, jobs: 1,
    execute: executeMethodWork, brandMarks: fixture.marks });
  expect(receipt).toMatchObject({ count: 1, written: 0, needsCheck: 1, providerRequests: 0, providerSpend: 0 });
  // The other badge is set aside as a corner mark before the product count (cx/batchlogo), but the imported set does
  // not explain it and the corner is not empty, so the replace Look refuses it as an unverified logo and holds the photo.
  expect(receipt.rows[0]).toMatchObject({ status: 'needs-check', failures: ['logo-uncertain'], outputs: [], originalUnchanged: true });
  expect((await readdir(out, { recursive: true })).filter(path => /\.(png|gimpshop)$/.test(path))).toEqual([]);
  expect(await readFile(join(fixture.folders.other, 'mailbox.png'))).toEqual(fixture.otherBytes);
}, 180_000);

it('rejects malformed, altered, under-witnessed, oversized and symlinked mark files before any work or output', async () => {
  const fixture = await savedMarkFixture();
  await runMethodFiles({ method: fixture.method, input: fixture.folders.learn, out: join(fixture.root, 'out-learn'),
    jobs: 1, execute: executeMethodWork, saveBrandMarks: fixture.marks });
  const text = await readFile(fixture.marks, 'utf8');
  const set = methodBrandMarksModule.deserializeBrandMarkSet(text)!;
  const cases: Record<string, string | Uint8Array> = {
    'broken.json': '{broken',
    'duplicate-key.json': text.replace('{', '{"photos":3,'),
    'pretty.json': JSON.stringify(JSON.parse(text), null, 2),
    'wrong-schema.json': text.replace('brand-mark-set-v1', 'brand-mark-set-v0'),
    'truncated-patch.json': text.replace(/"patchInkBase64":"[A-Za-z0-9+/]{8}/, '"patchInkBase64":"'),
    'empty.json': serializeBrandMarkSet({ photos: 3, templates: [] }),
    'two-photos.json': serializeBrandMarkSet({ ...set, photos: 2 }),
    'two-witnesses.json': serializeBrandMarkSet({ ...set, templates: set.templates.map(template => ({ ...template, witnesses: 2 })) }),
    'oversized.json': new Uint8Array(2_500_001).fill(0x20),
  };
  for (const [name, bytes] of Object.entries(cases)) await writeFile(join(fixture.root, name), bytes);
  await symlink(fixture.marks, join(fixture.root, 'linked.json'));
  for (const name of [...Object.keys(cases), 'linked.json']) {
    const execute = vi.fn(executeMethodWork);
    const out = join(fixture.root, `out-${name}`);
    const options = { method: fixture.method, input: fixture.folders.sku, out, jobs: 1, execute, brandMarks: join(fixture.root, name) };
    await expect(runMethodFiles(options), name).rejects.toThrow(/--brand-marks/);
    await expect(planMethodFiles(options), name).rejects.toThrow(/--brand-marks/);
    expect(execute, name).not.toHaveBeenCalled();
    await expect(readdir(out), name).rejects.toMatchObject(ENOENT);
  }
}, 180_000);

it('refuses to resume when the imported mark set or mark mode changes', async () => {
  const fixture = await savedMarkFixture();
  await runMethodFiles({ method: fixture.method, input: fixture.folders.learn, out: join(fixture.root, 'out-learn'),
    jobs: 1, execute: executeMethodWork, saveBrandMarks: fixture.marks });
  const set = methodBrandMarksModule.deserializeBrandMarkSet(await readFile(fixture.marks, 'utf8'))!;
  const otherMarks = join(fixture.root, 'other-marks.json');
  await writeFile(otherMarks, serializeBrandMarkSet({ ...set, templates: set.templates.map(template => ({ ...template, witnesses: 4 })) }));
  const out = join(fixture.root, 'out-sku');
  const options = { method: fixture.method, input: fixture.folders.sku, out, jobs: 1, brandMarks: fixture.marks };
  const first = await runMethodFiles({ ...options, execute: executeMethodWork });
  const before = await Promise.all(['run.json', 'rows.ndjson', 'receipt.json'].map(name => readFile(join(out, name))));
  const execute = vi.fn(executeMethodWork);
  await expect(runMethodFiles({ ...options, execute, resume: true })).resolves.toEqual(first);
  for (const brandMarks of [otherMarks, 'auto', 'off'] as const) {
    // The bound set is checked before the journal or any report is read.
    await expect(runMethodFiles({ ...options, execute, resume: true, brandMarks }), brandMarks)
      .rejects.toThrow('existing-output-hash-mismatch: The look, settings or prepared inputs changed');
  }
  expect(execute).not.toHaveBeenCalled();
  expect(await Promise.all(['run.json', 'rows.ndjson', 'receipt.json'].map(name => readFile(join(out, name))))).toEqual(before);
}, 180_000);

it('validates a saved mark file and a save path in a CLI dry run without writing either', async () => {
  const fixture = await savedMarkFixture();
  await runMethodFiles({ method: fixture.method, input: fixture.folders.learn, out: join(fixture.root, 'out-learn'),
    jobs: 1, execute: executeMethodWork, saveBrandMarks: fixture.marks });
  const look = join(fixture.root, 'shop.look.json');
  await writeFile(look, JSON.stringify(fixture.method));
  const cli = (args: readonly string[]) => promisify(execFile)(process.execPath, ['./node_modules/vite-node/vite-node.mjs', 'scripts/method.ts',
    'run', '--method', look, ...args], { env: { ...SOURCE_WORKERS, PATH: process.env.PATH, HOME: process.env.HOME, GIMPSHOP_LOCAL_OBJECT_MODEL: 'off' }, timeout: 60_000 });
  const plan = await cli(['--in', fixture.folders.sku, '--out', join(fixture.root, 'plan-sku'), '--dry-run', '--brand-marks', fixture.marks]);
  expect(JSON.parse(plan.stdout)).toMatchObject({ type: 'dry-run', count: 1, planned: 1, providerRequests: 0 });
  const save = join(fixture.root, 'next-marks.json');
  await cli(['--in', fixture.folders.learn, '--out', join(fixture.root, 'plan-learn'), '--dry-run', '--save-brand-marks', save]);
  await expect(readFile(save)).rejects.toMatchObject(ENOENT);
  await expect(cli(['--in', fixture.folders.sku, '--out', join(fixture.root, 'plan-bad'), '--dry-run', '--brand-marks', look]))
    .rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('--brand-marks') });
  for (const out of ['plan-sku', 'plan-learn', 'plan-bad']) await expect(readdir(join(fixture.root, out))).rejects.toMatchObject(ENOENT);
}, 180_000);

it('tells the person in plain words when the CLI is given an earlier-version method file and does not run it', async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const execFileAsync = promisify(execFile);
  const fixture = await setup();
  const staleMethod = structuredClone(fixture.method);
  const PRIOR_DIGEST = '2aee6b0e09c75b751a76d14bc37595b29674410c41748a0c42bdaacdeb2885fb';
  (staleMethod.artifact.helpers[0] as { digest: string }).digest = PRIOR_DIGEST;
  const stalePath = join(fixture.root, 'old.look.json');
  await writeFile(stalePath, JSON.stringify(staleMethod, null, 2));

  let exitCode = 0;
  let stderr = '';
  let stdout = '';
  try {
    await execFileAsync(process.execPath, [
      './node_modules/vite-node/vite-node.mjs',
      'scripts/method.ts',
      'run',
      '--method',
      stalePath,
      '--in',
      fixture.input,
      '--out',
      fixture.out,
    ], { cwd: process.cwd() });
  } catch (error) {
    const failed = error as { code?: number; stderr?: string; stdout?: string };
    exitCode = failed.code ?? 1;
    stderr = failed.stderr ?? '';
    stdout = failed.stdout ?? '';
  }
  expect(exitCode).toBe(1);
  expect(stdout.trim()).toBe('');
  expect(stderr).not.toContain('local-capability-mismatch');
  expect(stderr).toMatch(/made with an earlier version of the editor/i);
  expect(stderr).toMatch(/Make These Consistent.*try the look on samples again.*updated method file/i);
  expect(await readdir(fixture.root)).toEqual(['in', 'old.look.json']);
});

it('auto-learns brand marks on large images one at a time without retaining decoded full-resolution buffers', async () => {
  const root = await mkdtemp(join(tmpdir(), 'local-method-mem-'));
  roots.push(root);
  const input = join(root, 'in'), out = join(root, 'out');
  await mkdir(input);
  const w = 1600, h = 1200; // 7.68 MB RGBA each; 8 files = 61.44 MB decoded if kept in an array
  for (let i = 0; i < 8; i++) {
    const rgba = new Uint8Array(w * h * 4).fill(255);
    const px = 320 + i * 28, py = 160 + i * 10, pw = 620, ph = 680;
    const r = 45 + i * 22, g = 80 + (i % 3) * 35, b = 150 - i * 10;
    for (let y = py; y < py + ph; y++) {
      for (let x = px; x < px + pw; x++) rgba.set([r, g, b, 255], (y * w + x) * 4);
    }
    const mx = w - 340, my = h - 110, mw = 300, mh = 84;
    for (let y = my; y < my + mh; y++) {
      for (let x = mx; x < mx + mw; x++) {
        const inner = y >= my + 24 && y < my + 56 && x >= mx + 40 && x < mx + mw - 40 && ((x - mx) % 36) < 22;
        rgba.set(inner ? [255, 255, 255, 255] : [18, 72, 138, 255], (y * w + x) * 4);
      }
    }
    await writeFile(join(input, `large-${i}.png`), encodeRgba8Png({ width: w, height: h, data: rgba }));
  }

  let capturedMarkSet: { photos: number; templates: readonly { sample: { width: number; height: number } }[] } | undefined;
  const execute = vi.fn(async (work: Parameters<typeof executeMethodWork>[0]) => {
    capturedMarkSet ??= work.markSet;
    return { status: 'needs-check' as const, receipt: { originalByteDigest: '0'.repeat(64), failures: ['probe'] }, outputs: [] };
  });
  const baseMethod = await localMethodFixture();
  const receipt = await runMethodFiles({ method: baseMethod, input, out, jobs: 1, execute });
  expect(receipt.brandMarks).toEqual({ mode: 'auto', photos: 8, templates: 1 });
  expect(capturedMarkSet?.templates).toHaveLength(1);
  // Sample was cropped from the bounded downscaled copy (<= 768 px long edge), never the 1600 px full raster.
  expect(capturedMarkSet!.templates[0]!.sample.width).toBeLessThan(200);
});

it('keeps asymmetric replacement-logo insets and reports low contrast without withholding CLI output', async () => {
  const root = await mkdtemp(join(tmpdir(), 'local-method-insets-'));
  roots.push(root);
  const input = join(root, 'in'), out = join(root, 'out');
  await mkdir(input);
  const w = 600, h = 600;
  const paintSharedCornerBadge = (rgba: Uint8Array) => {
    for (let y = h - 54; y < h - 14; y++) {
      for (let x = w - 138; x < w - 14; x++) {
        const rx = x - (w - 138), ry = y - (h - 54);
        const border = rx < 3 || rx >= 121 || ry < 3 || ry >= 37;
        const letter = ry >= 10 && ry < 30 && ((rx >= 14 && rx < 34) || (rx >= 46 && rx < 68) || (rx >= 80 && rx < 106));
        if (border || letter) rgba.set([36, 72, 132, 255], (y * w + x) * 4);
      }
    }
  };
  const products = [
    { name: 'locker-1.png', x: 160, y: 60, pw: 280, ph: 460, rgb: [64, 82, 108] as const },
    { name: 'locker-2.png', x: 110, y: 65, pw: 310, ph: 450, rgb: [128, 76, 62] as const },
    { name: 'locker-3.png', x: 190, y: 50, pw: 240, ph: 440, rgb: [54, 114, 78] as const },
  ];
  for (const p of products) {
    const rgba = new Uint8Array(w * h * 4).fill(255);
    for (let y = p.y; y < p.y + p.ph; y++) {
      for (let x = p.x; x < p.x + p.pw; x++) rgba.set([p.rgb[0], p.rgb[1], p.rgb[2], 255], (y * w + x) * 4);
    }
    paintSharedCornerBadge(rgba);
    await writeFile(join(input, p.name), encodeRgba8Png({ width: w, height: h, data: rgba }));
  }

  const logoRgba = new Uint8Array(80 * 20 * 4);
  for (let y = 0; y < 20; y++) for (let x = 0; x < 80; x++) {
    logoRgba.set(x < 56 ? [252, 252, 252, 255] : [20, 42, 74, 255], (y * 80 + x) * 4);
  }
  const mark = await methodBrandMarksModule.encodeReplacementMarkPng({
    width: 80, height: 20, rgba: logoRgba, corner: 'bottom-right', size: 0.23, insetX: 0.015, insetY: 0.021,
  });

  const baseMethod = await localMethodFixture();
  const method = {
    ...baseMethod,
    artifact: {
      ...baseMethod.artifact,
      targetProfile: { ...baseMethod.artifact.targetProfile, width: 1000, height: 1000 },
      logos: { policy: 'replace' as const, mark },
      maxEnlargement: 1.25,
      whenTooSmall: 'keep-size' as const,
    },
  };
  const receipt = await runMethodFiles({ method, input, out, jobs: 1, execute: executeMethodWork, brandMarks: 'auto' });
  expect(receipt).toMatchObject({ count: 3, written: 3, needsCheck: 0, providerRequests: 0 });
  const exceptions = JSON.parse(await readFile(join(out, 'exceptions.json'), 'utf8'));
  expect(exceptions.count).toBe(3);
  for (const exception of exceptions.exceptions) {
    expect(exception).toMatchObject({ reason: METHOD_LOGO_VISIBILITY_REASON, advisory: true, failures: [] });
    expect(exception.value).toBeCloseTo(0.7, 1);
  }
  const sheet = await readFile(join(out, 'needs-check.html'), 'utf8');
  expect(sheet).toContain('Result for locker-1.png');
  expect(sheet).toContain(METHOD_EXCEPTION_ACTION_TEXT['review-logo-contrast']);
  const outPng = await decodeRgba8Png(await readFile(join(out, '0001-locker-1.png-result.png')));
  // At 1000x1000, 23% width = 230x58, insetX = 15 -> x=755..984, insetY = 21 -> y=921..978.
  const insideLogo = (950 * 1000 + 980) * 4;
  expect(Array.from(outPng.data.slice(insideLogo, insideLogo + 3))).toEqual([20, 42, 74]);
  const faintLogo = (950 * 1000 + 800) * 4;
  expect(outPng.data.slice(faintLogo, faintLogo + 3)).toEqual(Uint8Array.of(252, 252, 252));
  const rightMargin = (950 * 1000 + 990) * 4;
  expect(Array.from(outPng.data.slice(rightMargin, rightMargin + 3))).toEqual([255, 255, 255]);
  const bottomMargin = (985 * 1000 + 900) * 4;
  expect(Array.from(outPng.data.slice(bottomMargin, bottomMargin + 3))).toEqual([255, 255, 255]);

  // With brandMarks off (no shared logo learned), replace holds every photo rather than staging a replacement.
  const outOff = join(root, 'out-off');
  const offReceipt = await runMethodFiles({ method, input, out: outOff, jobs: 1, execute: executeMethodWork, brandMarks: 'off' });
  expect(offReceipt).toMatchObject({ count: 3, written: 0, needsCheck: 3 });
  const explicitOut = join(root, 'explicit');
  const explicit = await runRoleProgramMethodFiles({ method, input, out: explicitOut, brandMarks: 'auto' });
  expect(explicit?.failedInputs).toEqual([]);
  expect(explicit?.photos).toHaveLength(3);
  for (const photo of explicit?.photos ?? []) {
    expect(photo.measurement.cornerMarkResidual).toBe(0);
    expect(photo.measurement.center?.[0]).toBeCloseTo(0.5, 2);
    expect(photo.outlier?.reasons ?? []).not.toContain('corner-mark-residual');
    expect(photo.outlier?.reasons ?? []).not.toContain('centering-outlier');
  }
  for (const row of receipt.rows) {
    const flatName = `${row.source.replace(/\.[^.]+$/, '')}-result.png`;
    const saved = row.outputs.find(output => output.path.endsWith('-result.png'))!;
    expect(await readFile(join(explicitOut, flatName))).toEqual(await readFile(join(out, saved.path)));
  }
  const heldLook = { ...method, artifact: { ...method.artifact,
    targetProfile: { ...method.artifact.targetProfile, width: 119, height: 119 },
    checks: [...method.artifact.checks, { ...await localMethodIdentity('subject-fill'), scope: 'subject', unit: 'fraction', required: true, tolerance: 0 }],
  } };
  const heldOut = join(root, 'held-explicit');
  const held = await runRoleProgramMethodFiles({ method: heldLook, input, out: heldOut, brandMarks: 'auto' });
  expect(held?.photos).toHaveLength(0);
  expect(held?.failedInputs).toHaveLength(3);
  expect(held?.failedInputs.every(row => row.reason.includes('subject-fill'))).toBe(true);
  expect(await readdir(heldOut)).toEqual(['set-summary.json']);
}, 180_000);

// The parity check starts separate sandboxes for serial, parallel, and resumed runs.
it('executes saved capabilities (including photo-and-set-summary) through the Node sandbox in runMethodFiles', async () => {
  const { buildMethodCapabilityBinding } = await import('@/lib/automation/generalImage/methodRecipeProtocol');
  const { CAPABILITY_RUNTIME_DIGEST } = await import('@/lib/automation/generalImage/capability/capabilityProof');

  const root = await mkdtemp(join(tmpdir(), 'local-method-cap-'));
  roots.push(root);
  const input = join(root, 'in');
  const out = join(root, 'out');
  await mkdir(input);

  // 3 normal product photos + 1 wider product photo so the verdict capability passes 3 and holds 1.
  const normal = localMethodPixels();
  await writeFile(join(input, 'a-normal-1.png'), encodeRgba8Png({ width: normal.width, height: normal.height, data: normal.rgba }));
  const normal2 = { ...normal, rgba: normal.rgba.slice() };
  for (let i = 0; i < normal2.rgba.length; i += 4) {
    if (normal2.rgba[i]! < 200) normal2.rgba[i] = 40;
  }
  await writeFile(join(input, 'b-normal-2.png'), encodeRgba8Png({ width: normal2.width, height: normal2.height, data: normal2.rgba }));
  const normal3 = { ...normal, rgba: normal.rgba.slice() };
  for (let i = 0; i < normal3.rgba.length; i += 4) {
    if (normal3.rgba[i]! < 200) normal3.rgba[i + 1] = 80;
  }
  await writeFile(join(input, 'c-normal-3.png'), encodeRgba8Png({ width: normal3.width, height: normal3.height, data: normal3.rgba }));

  const wideW = normal.width + 20, wideH = normal.height;
  const wideRgba = new Uint8Array(wideW * wideH * 4).fill(255);
  for (let y = Math.floor(wideH * 0.2); y < Math.floor(wideH * 0.8); y++) {
    for (let x = Math.floor(wideW * 0.2); x < Math.floor(wideW * 0.8); x++) {
      wideRgba.set([30, 50, 90, 255], (y * wideW + x) * 4);
    }
  }
  await writeFile(join(input, 'd-wide-4.png'), encodeRgba8Png({ width: wideW, height: wideH, data: wideRgba }));

  const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 4_000_000, maxMilliseconds: 500 } as const;
  const setVerdictCap = await buildMethodCapabilityBinding({
    capabilityId: 'cap-cli-set-verdict',
    name: 'Check Width Against Set',
    sentence: 'Verifies at least 3 photos are in the set and holds photos wider than the standard width.',
    runtime: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
    stage: 'pre-check',
    inputKind: 'photo-and-set-summary',
    outputKind: 'verdict',
    limits,
    setReducerSource: [
      'function reduceSet(rasters, std) {',
      '  const out = std.u8(2);',
      '  out[0] = rasters.count >= 3 ? 1 : 0;',
      '  out[1] = rasters.count > 255 ? 255 : rasters.count;',
      '  return out;',
      '}',
    ].join('\n'),
    source: [
      'function run(photo, std, summary) {',
      '  const o = std.u8(2);',
      `  const ok = summary && summary.length >= 2 && summary[0] === 1 && photo.width <= ${normal.width};`,
      '  o[0] = ok ? 1 : 0;',
      '  o[1] = ok ? 0 : 1;',
      '  return o;',
      '}',
    ].join('\n'),
    proofDigest: 'a'.repeat(64),
  });

  const baseMethod = await localMethodFixture();
  const method = {
    ...baseMethod,
    artifact: {
      ...baseMethod.artifact,
      capabilities: [setVerdictCap],
    },
  };

  const settings = join(root, 'engine.json');
  vi.stubEnv('GIMPSHOP_ENGINE_SETTINGS', settings);
  vi.stubEnv('GIMPSHOP_LOCAL_OBJECT_MODEL', 'off');
  const setSandbox = vi.spyOn(capabilitySandbox, 'openNodeCapabilitySandbox');
  const concurrency = vi.spyOn(methodWorker, 'methodWorkerCount').mockReturnValue(2);
  concurrency.mockReturnValueOnce(1);
  try {
    const receipt = await runMethodFiles({ method, input, out, jobs: 1 });
    expect(receipt.rows.map(r => ({ source: r.source, status: r.status, failures: r.failures }))).toEqual([
      { source: 'a-normal-1.png', status: 'written', failures: [] },
      { source: 'b-normal-2.png', status: 'written', failures: [] },
      { source: 'c-normal-3.png', status: 'written', failures: [] },
      { source: 'd-wide-4.png', status: 'needs-check', failures: [`capability-verdict:${setVerdictCap.name}`] },
    ]);
    expect(receipt).toMatchObject({ count: 4, written: 3, needsCheck: 1 });
    expect(setSandbox).toHaveBeenCalledTimes(1);

    const parallelOut = join(root, 'parallel');
    const parallel = await runMethodFiles({ method, input, out: parallelOut, jobs: 2 });
    expect(parallel).toEqual(receipt);
    expect(setSandbox).toHaveBeenCalledTimes(2);
    const paths = ['run.json', 'rows.ndjson', 'receipt.json', 'exceptions.json', 'needs-check.html',
      ...receipt.rows.flatMap(row => row.outputs.map(output => output.path))];
    for (const path of paths) {
      expect(hash(await readFile(join(parallelOut, path)))).toBe(hash(await readFile(join(out, path))));
    }
    const resumed = await runMethodFiles({ method, input, out, jobs: 2, resume: true });
    expect(resumed).toEqual(receipt);
    expect(setSandbox).toHaveBeenCalledTimes(3);
    const explicitOut = join(root, 'explicit');
    const explicit = await runRoleProgramMethodFiles({ method, input, out: explicitOut });
    expect(explicit?.photos.map(photo => photo.photoId)).toEqual(['a-normal-1.png', 'b-normal-2.png', 'c-normal-3.png']);
    expect(explicit?.failedInputs).toEqual([{ photo: 'd-wide-4.png', reason: `capability-verdict:${setVerdictCap.name}` }]);
    expect(explicit?.providerCalls).toBe(0);
    for (const row of receipt.rows.filter(item => item.status === 'written')) {
      const saved = row.outputs.find(output => output.path.endsWith('-result.png'))!;
      const flatName = `${row.source.replace(/\.[^.]+$/, '')}-result.png`;
      expect(await readFile(join(explicitOut, flatName))).toEqual(await readFile(join(out, saved.path)));
    }
    const summaryOut = join(root, 'summary');
    const summaryOnly = await runRoleProgramMethodFiles({ method, input, out: summaryOut }, false, 'summary');
    expect(summaryOnly?.failedInputs).toEqual(explicit?.failedInputs);
    expect(summaryOnly?.summary).toEqual(explicit?.summary);
    expect(summaryOnly?.photos.map(photo => photo.photoId)).toEqual(explicit?.photos.map(photo => photo.photoId));
    expect(summaryOnly?.photos.every(photo => !('raster' in photo) && !('program' in photo))).toBe(true);
    for (const row of receipt.rows.filter(item => item.status === 'written')) {
      const flatName = `${row.source.replace(/\.[^.]+$/, '')}-result.png`;
      expect(await readFile(join(summaryOut, flatName))).toEqual(await readFile(join(explicitOut, flatName)));
    }
  } finally {
    concurrency.mockRestore();
    setSandbox.mockRestore();
  }
}, 180_000);

it('reports own-size writes through the worker, journal, completed run and CLI', async () => {
  const fixture = await setup();
  const edge = 1000;
  const product = (left: number, top: number, width: number, height: number) => {
    const pixels = new Uint8Array(edge * edge * 4);
    for (let y = top; y < top + height; y++) {
      for (let x = left; x < left + width; x++) pixels.set([70, 90, 110, 255], 4 * (y * edge + x));
    }
    return encodeRgba8Png({ width: edge, height: edge, data: pixels });
  };
  const ownSize = product(216, 226, 546, 528);
  await writeFile(join(fixture.input, 'product.png'), ownSize);
  await writeFile(join(fixture.input, 'ordinary.png'), product(100, 100, 800, 800));
  await writeFile(join(fixture.input, 'tiny.png'), product(300, 300, 400, 400));
  const method = { ...fixture.method, artifact: { ...fixture.method.artifact,
    whenTooSmall: 'keep-size' as const, keepSizeMinFill: 0.5,
    targetProfile: { ...fixture.method.artifact.targetProfile, width: edge, height: edge },
  } };
  const fetch = vi.fn(() => { throw new Error('No network'); });
  vi.stubGlobal('fetch', fetch);
  const work = await executeMethodWork({ method, bytes: ownSize, parameters: { margin: 0.075 } });
  const ownSizeFields = { keptOwnSize: true, outputFill: expect.closeTo(0.546, 3) };
  const framing = { derived: { transform: { scale: 1 }, marginAdjusted: true } };
  expect(work).toMatchObject({ status: 'checks-passed', receipt: framing, ...ownSizeFields });
  expect(work).not.toHaveProperty('fallback');

  const options = { ...fixture, method, parameters: { margin: 0.075 }, brandMarks: 'off' as const };
  const first = await runMethodFiles(options);
  expect(first).toMatchObject({ written: 2, needsCheck: 1, keptOwnSize: 1, providerRequests: 0, providerSpend: 0 });
  const [ordinary, native, held] = first.rows;
  expect(ordinary).toMatchObject({ source: 'ordinary.png', status: 'written' });
  expect(ordinary).not.toHaveProperty('keptOwnSize');
  expect(held).toMatchObject({ source: 'tiny.png', status: 'needs-check', outputs: [] });
  expect(held).not.toHaveProperty('keptOwnSize');
  expect(native).toMatchObject({ source: 'product.png', sourceSha256: hash(ownSize), originalUnchanged: true,
    status: 'written', execution: framing, ...ownSizeFields });
  expect(native).not.toHaveProperty('fallback');
  expect(native!.outputs).toHaveLength(2);
  for (const output of native!.outputs) expect(hash(await readFile(join(fixture.out, output.path)))).toBe(output.sha256);

  const journal = await readFile(join(fixture.out, 'rows.ndjson'), 'utf8');
  expect(journal.trimEnd().split('\n').map(line => JSON.parse(line))).toEqual(first.rows);
  const receiptPath = join(fixture.out, 'receipt.json');
  expect(JSON.parse(await readFile(receiptPath, 'utf8'))).toEqual(first);
  expect((await openCompletedMethodRun(options)).rows).toEqual(first.rows);

  const execute = vi.fn(executeMethodWork);
  expect(await runMethodFiles({ ...options, execute, resume: true })).toEqual(first);
  expect(execute).not.toHaveBeenCalled();
  expect(await readFile(join(fixture.out, 'rows.ndjson'), 'utf8')).toBe(journal);
  expect(await readFile(join(fixture.input, 'product.png'))).toEqual(Buffer.from(ownSize));
  const look = join(fixture.root, 'studio.look.json');
  await writeFile(look, JSON.stringify(method));
  const command = ['./node_modules/vite-node/vite-node.mjs', 'scripts/method.ts', 'run', '--method', look,
    '--in', fixture.input, '--out', join(fixture.root, 'cli-output'), '--brand-marks', 'off', '--parameters', '{"margin":0.075}', '--json'];
  let stdout = '', stderr = '';
  try {
    await promisify(execFile)(process.execPath, command, { env: { ...SOURCE_WORKERS, PATH: process.env.PATH, HOME: process.env.HOME }, timeout: 60_000 });
    throw new Error('A held photo must exit with status 2.');
  } catch (error) {
    ({ stdout, stderr } = error as { stdout: string; stderr: string });
    expect(error, stderr).toMatchObject({ code: 2 });
  }
  expect(JSON.parse(stdout)).toMatchObject({ type: 'summary', keptOwnSize: 1, written: 2, resumed: 0,
    photos: [expect.anything(), { source: 'product.png', ...ownSizeFields }, expect.anything()] });
  expect(stderr).toContain('Kept at own size: 1');
  expect(fetch).not.toHaveBeenCalled();

  for (const keptOwnSize of [0, undefined]) {
    await writeFile(receiptPath, JSON.stringify({ ...first, keptOwnSize }, null, 2) + '\n');
    await expect(openCompletedMethodRun(options)).rejects.toThrow('The method receipt does not match its journal.');
    await expect(runMethodFiles({ ...options, execute, resume: true })).rejects.toThrow('A report does not match the journal');
  }
}, 180_000);
