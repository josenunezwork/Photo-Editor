import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { buildLook, paintRect } from '@/lib/automation/generalImage/methodLocalMarginTextTestFixtures';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import {
  learnRecurringCatalogueCaptions,
  measureCaptionPhoto,
  type CaptionPhoto,
  type CaptionWorker,
} from './methodRecurringCaptions';
import { validateLocalMethodMarkEvidence } from '@/lib/automation/generalImage/methodLocalSubject';
import { buildLocalMethodMarkEvidence, BRAND_MARK_RULES, buildApprovedMarginTextSetting, encodeApprovedMarginMarkPng, matchApprovedMarginMark, proposeDetachedMarginMarks, type BrandMarkRaster, type BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import { runMethodFiles } from './methodRun';
import { executeMethodWork, createMethodWorker } from './methodWorker';
import { createHash } from 'node:crypto';
import { describe } from 'vitest';
import { deserialize, serialize } from 'node:v8';
import { APPROVED_MARGIN_MARK_RULES } from '@/lib/marketplace/brandMarks';
import { decodeSourceSrgb, startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';
import { readRegularMethodFile } from './methodFileIO';

const roots: string[] = [];
afterEach(async () => { for (const path of roots.splice(0)) await rm(path, { recursive: true, force: true }); });
// One default margin run is shared by the tests that only read it (inputs and outputs are never mutated).
let sharedDefault = null as Promise<{ options: Awaited<ReturnType<typeof setup>>; result: Awaited<ReturnType<typeof runMethodFiles>> }> | null;
function defaultRun() {
  sharedDefault ??= (async () => {
    const options = await setup();
    roots.splice(roots.indexOf(options.root), 1);
    return { options, result: await runMethodFiles(options) };
  })();
  return sharedDefault;
}
afterAll(async () => { if (sharedDefault) await rm((await sharedDefault).options.root, { recursive: true, force: true }); });
function photo(variant: number, kind = 'margin') {
  const rgba = new Uint8Array(600 * 600 * 4).fill(255);
  paintRect(rgba, 600, 290, 60, 240, 480, kind === 'margin' ? [68 + variant, 76, 88] : [185 + variant, 190, 198]);
  const x0 = kind === 'overlay' ? 230 : kind === 'touch' ? 230 : 36;
  for (let i = 0; i < (kind === 'margin' ? 8 : 14); i++) {
    const x = x0 + i * 15;
    paintRect(rgba, 600, x, 200, 2, 18, kind === 'margin' ? [90, 90, 90] : [195, 25, 25]);
    paintRect(rgba, 600, x, 200 + (i % 3) * 8, 10, 2, kind === 'margin' ? [90, 90, 90] : [195, 25, 25]);
  }
  return rgba;
}
async function setup(kind = 'margin', explicitCheck = false) {
  const root = await mkdtemp(join(tmpdir(), 'catalogue-captions-')); roots.push(root);
  const input = join(root, 'in'); await mkdir(input);
  for (let i = 0; i < 3; i++) await writeFile(join(input, `${i}.png`), encodeRgba8Png({ width: 600, height: 600, data: photo(i, kind) }));
  return { root, input, out: join(root, 'out'), jobs: 1, brandMarks: 'off' as const, execute: executeMethodWork,
    method: await buildLook({ width: 600, height: 600, margin: 0.05, maxEnlargement: 1.25, ...(explicitCheck ? { marginText: 'check' as const } : {}) }) };
}
it('removes recurring detached captions by default and records actual erasures', async () => {
  const { options, result } = await defaultRun();
  expect(result.written).toBe(3);
  for (const row of result.rows) expect(row.execution).toMatchObject({ derived: { marginTextLeftOut: true } });
  expect(JSON.parse(await readFile(join(options.out, 'run.json'), 'utf8'))).toHaveProperty('recurringCaptions');
}, 180_000);
it('keeps touching text and overlays held', async () => {
  for (const kind of ['touch', 'overlay']) {
    const options = await setup(kind);
    const result = await runMethodFiles(options);
    expect(result.written, kind + JSON.stringify(result.rows.map(row => row.failures))).toBe(0);
    expect(result.rows.every(row => row.status === 'needs-check')).toBe(true);
  }
}, 180_000);
it('binds opt-out changes on resume and preserves unaffected output bytes', async () => {
  const shared = await defaultRun();
  await expect(runMethodFiles({ ...shared.options, resume: true, keepCaptions: true })).rejects.toThrow('settings or prepared inputs changed');
  expect(shared.result.written).toBe(3);
  const options = await setup();
  const clean = new Uint8Array(600 * 600 * 4).fill(255);
  paintRect(clean, 600, 290, 60, 240, 480, [68, 76, 88]);
  await writeFile(join(options.input, 'clean.png'), encodeRgba8Png({ width: 600, height: 600, data: clean }));
  const a = await runMethodFiles({ ...options, out: join(options.root, 'a') });
  const b = await runMethodFiles({ ...options, out: join(options.root, 'b'), keepCaptions: true });
  expect(a.rows.find(row => row.source === 'clean.png')!.outputs).toEqual(b.rows.find(row => row.source === 'clean.png')!.outputs);
}, 180_000);

it('exposes default removal and --keep-captions through the shipped CLI', async () => {
  const options = await setup();
  const method = join(options.root, 'catalogue.look.json');
  const settings = join(options.root, 'engine.json');
  await writeFile(method, JSON.stringify(options.method));
  await writeFile(settings, '{}');
  const args = ['node_modules/vite-node/vite-node.mjs', 'scripts/method.ts', 'run', '--method', method,
    '--in', options.input, '--jobs', '1', '--brand-marks', 'off', '--json'];
  const env = { ...process.env, GIMPSHOP_ENGINE_SETTINGS: settings, GIMPSHOP_LOCAL_OBJECT_MODEL: 'off' };
  const run = promisify(execFile);
  const [passed, held] = await Promise.all([
    run(process.execPath, [...args, '--out', options.out], { env }),
    run(process.execPath, [...args, '--out', join(options.root, 'kept'), '--keep-captions'], { env })
      .catch((error: { code: number; stdout: string }) => error),
  ]);
  expect(JSON.parse(passed.stdout)).toMatchObject({ count: 3, written: 3, needsCheck: 0, providerRequests: 0 });
  expect(JSON.parse(held.stdout)).toMatchObject({ count: 3, written: 0, needsCheck: 3, providerRequests: 0 });
}, 180_000);

describe('methodRecurringCaptions', () => {
const roots: string[] = [];
afterEach(async () => { for (const path of roots.splice(0)) await rm(path, { recursive: true, force: true }); });

/**
 * The single-process loop this module ran before photos were measured on workers, kept word for word as the
 * reference: the worker path must return exactly what this returns.
 */
async function serialReference(
  input: string, entries: readonly string[], maximumBytes: number, markSet?: BrandMarkSet, signal?: AbortSignal,
) {
  const groups: { crop: BrandMarkRaster; witnesses: Set<string> }[] = [];
  let overflow = false;
  const sources: { source: string; sha256: string }[] = [];
  const reasons: Record<string, number> = {};
  let decoder = null as Promise<BrowserColorDecoder> | null;
  try {
    for (const source of entries) {
      signal?.throwIfAborted();
      if (!/\.(png|jpe?g|webp)$/iu.test(source)) continue;
      const path = join(input, source);
      if (/hold[-_]?out|held[-_]?out/iu.test(path)) throw new Error('Caption discovery requires development or user input paths.');
      const bytes = await readRegularMethodFile(path, maximumBytes).catch(() => null);
      if (!bytes) { reasons['read-refused'] = (reasons['read-refused'] ?? 0) + 1; continue; }
      const digest = createHash('sha256').update(bytes).digest('hex');
      sources.push({ source, sha256: digest });
      const decoded = await decodeSourceSrgb(bytes, () => decoder ??= startBrowserColorDecoder()).catch(() => null);
      if (!decoded?.ok) { reasons['decode-refused'] = (reasons['decode-refused'] ?? 0) + 1; continue; }
      let image = decoded.source;
      const pixelDigest = createHash('sha256').update(image.rgba).digest('hex');
      if (markSet) {
        const evidence = await buildLocalMethodMarkEvidence(image, markSet, pixelDigest);
        const validated = validateLocalMethodMarkEvidence(image, pixelDigest, evidence);
        if (validated.ok && validated.mark?.cleanedRgba) image = { ...image, rgba: validated.mark.cleanedRgba };
      }
      const proposal = proposeDetachedMarginMarks(image);
      const reason = proposal.found ? 'proposed' : proposal.reasonIfRejected ?? 'not-proposed';
      reasons[reason] = (reasons[reason] ?? 0) + 1;
      for (const mark of proposal.marks) {
        if (mark.ambiguous) { reasons.ambiguous = (reasons.ambiguous ?? 0) + 1; continue; }
        const group = groups.find(candidate => matchApprovedMarginMark(image, mark, candidate.crop));
        if (group) group.witnesses.add(`${image.width}x${image.height}:${pixelDigest}`);
        else if (groups.length < APPROVED_MARGIN_MARK_RULES.maxReviewableMarks) {
          groups.push({ crop: mark.crop, witnesses: new Set([`${image.width}x${image.height}:${pixelDigest}`]) });
        } else overflow = true;
      }
    }
  } finally { if (decoder) await (await decoder.catch(() => null))?.close(); }
  const recurring = groups.filter(group => group.witnesses.size >= BRAND_MARK_RULES.minimumWitnesses);
  let setting = null as Awaited<ReturnType<typeof buildApprovedMarginTextSetting>> | null;
  if (!overflow && recurring.length) {
    try { setting = await buildApprovedMarginTextSetting(await Promise.all(recurring.map(group => encodeApprovedMarginMarkPng(group.crop)))); }
    catch { reasons['template-storage-refused'] = 1; }
  }
  return { setting, receipt: { policy: 'recurring-margin-captions-v1', sources, reasons,
    groups: groups.length, recurringGroups: recurring.length, overflow, digest: setting?.leaveOut ?? null } };
}

type Caption = 'strip' | 'tall' | 'touching' | 'none';
/** A product on white with one of two detached caption strips, a strip that touches the product, or none. */
function photo(variant: number, caption: Caption) {
  const rgba = new Uint8Array(600 * 600 * 4).fill(255);
  paintRect(rgba, 600, 290, 60, 240, 480, [68 + variant, 76, 88]);
  if (caption === 'none') return rgba;
  const x0 = caption === 'touching' ? 230 : 36;
  const y0 = caption === 'tall' ? 380 : 200;
  const strokes = caption === 'strip' ? 8 : caption === 'tall' ? 6 : 14;
  for (let i = 0; i < strokes; i++) {
    const x = x0 + i * 15;
    paintRect(rgba, 600, x, y0, 2, caption === 'tall' ? 26 : 18, [90, 90, 90]);
    paintRect(rgba, 600, x, y0 + (i % 3) * 8, 10, 2, [90, 90, 90]);
  }
  return rgba;
}

const CAPTIONS: readonly Caption[] = [
  'strip', 'none', 'tall', 'strip', 'touching', 'strip', 'tall', 'none', 'strip', 'tall', 'touching', 'strip',
];
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'recurring-captions-')); roots.push(root);
  const input = join(root, 'in'); await mkdir(input);
  const entries: string[] = [];
  for (const [index, caption] of CAPTIONS.entries()) {
    const name = `${String(index).padStart(2, '0')}.png`;
    await writeFile(join(input, name), encodeRgba8Png({ width: 600, height: 600, data: photo(index, caption) }));
    entries.push(name);
  }
  // Entries the scan must count or skip in place: a photo that will not decode, one that is missing, and a non-photo.
  await writeFile(join(input, '05-broken.png'), 'not a png');
  await writeFile(join(input, 'notes.txt'), 'not a photo');
  entries.push('05-broken.png', '07-missing.png', 'notes.txt');
  return { input, entries: entries.sort() };
}
const noBrowser = () => Promise.reject(new Error('These photos decode without a browser.'));

/** Workers that answer out of order and pass every reply through the structured clone the child process uses. */
function shuffledWorkers(count: number) {
  let calls = 0;
  const caption = vi.fn(async (request: CaptionPhoto) => {
    const delay = 30 - (calls++ % 4) * 10;
    const measure = await measureCaptionPhoto(deserialize(serialize(request)) as CaptionPhoto, noBrowser);
    await new Promise(resolve => setTimeout(resolve, delay));
    return deserialize(serialize(measure)) as typeof measure;
  });
  return { caption, workers: Array.from({ length: count }, (): CaptionWorker => ({ caption })) };
}

it('learns the same captions from workers answering out of order as the serial loop does', async () => {
  const { input, entries } = await setup();
  const reference = await serialReference(input, entries, 10_000_000);
  // The fixture has to exercise grouping, or equality would prove nothing.
  expect(reference.receipt).toMatchObject({ recurringGroups: 2, overflow: false,
    reasons: { 'decode-refused': 1, 'read-refused': 1 } });
  expect(reference.setting).not.toBeNull();
  expect(reference.receipt.sources).toHaveLength(13);

  expect(await learnRecurringCatalogueCaptions(input, entries, 10_000_000)).toEqual(reference);
  const { caption, workers } = shuffledWorkers(4);
  const parallel = await learnRecurringCatalogueCaptions(input, entries, 10_000_000, undefined, undefined, workers);
  expect(parallel).toEqual(reference);
  // The receipt is hashed into run.json, so key order counts as well as values.
  expect(JSON.stringify(parallel.receipt)).toBe(JSON.stringify(reference.receipt));
  expect(caption).toHaveBeenCalledTimes(13);
}, 180_000);

it('learns the same captions on real worker processes', async () => {
  const { input, entries } = await setup();
  const reference = await serialReference(input, entries, 10_000_000);
  const workers = [createMethodWorker(), createMethodWorker()];
  try {
    const parallel = await learnRecurringCatalogueCaptions(input, entries, 10_000_000, undefined, undefined, workers);
    expect(parallel).toEqual(reference);
    expect(JSON.stringify(parallel.receipt)).toBe(JSON.stringify(reference.receipt));
  } finally {
    await Promise.all(workers.map(worker => worker.close()));
  }
}, 180_000);
});
