import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, expect, it } from 'vitest';
import { buildLook, paintRect } from '@/lib/automation/generalImage/methodLocalMarginTextTestFixtures';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { learnRecurringCatalogueCaptions } from './methodRecurringCaptions';
import { decodeApprovedMarginMarkSpecs } from '@/lib/automation/generalImage/methodLocalSubject';
import { cleanApprovedDetachedMarginMarks } from '@/lib/automation/generalImage/methodBrandMarks';
import { runMethodFiles } from './methodRun';
import { executeMethodWork } from './methodWorker';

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
}, 60_000);
it('keeps touching text and overlays held', async () => {
  for (const kind of ['touch', 'overlay']) {
    const options = await setup(kind);
    const result = await runMethodFiles(options);
    expect(result.written, kind + JSON.stringify(result.rows.map(row => row.failures))).toBe(0);
    expect(result.rows.every(row => row.status === 'needs-check')).toBe(true);
  }
}, 60_000);
it('restores margin holds with the CLI off switch and explicit Look check policy', async () => {
  const options = await setup();
  const result = await runMethodFiles({ ...options, keepCaptions: true });
  expect(result.written).toBe(0);
  expect(result.rows.every(row => row.failures.includes('margin-text'))).toBe(true);
  const explicit = await runMethodFiles(await setup('margin', true));
  expect(explicit.written).toBe(0);
}, 60_000);

it('the native eraser changes only caption pixels, including padded-neighbour refusals', async () => {
  const options = await setup();
  const learned = await learnRecurringCatalogueCaptions(options.input, ['0.png', '1.png', '2.png'], 10_000_000);
  expect(learned.receipt.reasons.proposed).toBe(3);
  expect(learned.receipt.recurringGroups).toBe(1);
  const decoded = await decodeApprovedMarginMarkSpecs(learned.setting ?? undefined);
  if (decoded.status !== 'approved') throw new Error('No recurring template');
  let erasures = 0;
  for (let variant = 0; variant < 3; variant++) {
    const rgba = photo(variant);
    const erased = cleanApprovedDetachedMarginMarks({ width: 600, height: 600, rgba }, decoded.marks);
    expect(erased.cleaned).toBe(true);
    const clean = erased.cleanedRgba!;
    let changed = 0, productChanged = 0, outsideCaptionChanged = 0;
    for (let i = 0; i < 600 * 600; i++) {
      const x = i % 600, y = Math.floor(i / 600);
      if (rgba.subarray(i * 4, i * 4 + 4).some((v, c) => v !== clean[i * 4 + c])) {
        changed++;
        if (x >= 290 && x < 530 && y >= 60 && y < 540) productChanged++;
        if (x < 34 || x > 153 || y < 198 || y > 220) outsideCaptionChanged++;
      }
    }
    expect(changed).toBeGreaterThan(0);
    expect(productChanged).toBe(0);
    expect(outsideCaptionChanged).toBe(0);
    erasures++;
  }
  expect(erasures).toBe(3);
  for (const rgb of [[90, 90, 90], [220, 220, 220]] as const) {
    const rgba = photo(0);
    paintRect(rgba, 600, 153, 195, 137, 32, rgb);
    const erased = cleanApprovedDetachedMarginMarks({ width: 600, height: 600, rgba }, decoded.marks);
    expect(erased.cleaned).toBe(false);
    expect(erased.cleanedRgba).toBeNull();
  }
}, 60_000);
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
}, 60_000);

it('does not treat duplicate photographs as recurring independent witnesses', async () => {
  const options = await setup();
  for (const name of ['1.png', '2.png']) await writeFile(join(options.input, name), await readFile(join(options.input, '0.png')));
  const result = await runMethodFiles(options);
  expect(result.written).toBe(0);
  expect(result.rows.every(row => row.failures.includes('margin-text'))).toBe(true);
}, 60_000);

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
}, 60_000);
