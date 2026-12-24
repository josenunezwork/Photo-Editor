import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { localMethodFixture, localMethodPixels } from '@/test/localMethodFixture';
import { canvas, paintRect } from '@/test/brandMarksFixture';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { planMethodEscalation, readMethodReviewQueue } from '@/lib/automation/generalImage/methodEscalation';
import { executeMethodWork } from './methodWorker';
import { runMethodFiles } from './methodRun';
import { escalateMethodRun } from './methodEscalate';

const roots: string[] = [];
afterEach(async () => { vi.unstubAllGlobals(); await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

/** Two photos; a zero tolerance on product size makes the method's own proof check fail on both. */
async function failingRun() {
  const root = await mkdtemp(join(tmpdir(), 'method-escalate-')); roots.push(root);
  const input = join(root, 'in'), out = join(root, 'out'); await mkdir(input);
  const source = localMethodPixels(), bytes = encodeRgba8Png({ ...source, data: source.rgba });
  await writeFile(join(input, 'a.png'), bytes); await writeFile(join(input, 'b.png'), bytes);
  const fixture = await localMethodFixture();
  const { localMethodIdentity } = await import('@/lib/automation/generalImage/methodLocalCatalog');
  const method = { ...fixture, artifact: { ...fixture.artifact,
    targetProfile: { ...fixture.artifact.targetProfile, width: 119, height: 119 },
    checks: [...fixture.artifact.checks, { ...await localMethodIdentity('subject-fill'), scope: 'subject' as const, unit: 'fraction' as const, required: true, tolerance: 0 }] } };
  const receipt = await runMethodFiles({ method, input, out, jobs: 1, execute: executeMethodWork });
  return { input, out, receipt };
}

it('lists every photo that failed a proof check, with the check and its measured value, beside the run output', async () => {
  const { out, receipt } = await failingRun();
  expect(receipt).toMatchObject({ count: 2, needsCheck: 2 });
  const ledger = JSON.parse(await readFile(join(out, 'exceptions.json'), 'utf8'));
  expect(ledger).toMatchObject({ schema: 'local-method-exceptions-v1', methodDigest: receipt.methodDigest, count: 2 });
  expect(ledger.exceptions.map((e: { photo: string }) => e.photo)).toEqual(['a.png', 'b.png']);
  for (const exception of ledger.exceptions) {
    expect(exception).toMatchObject({ check: 'subject-fill', reason: 'subject-fill', recommendedNextStep: 'manual-crop' });
    expect(typeof exception.value).toBe('number');
    expect(exception.value).toBeGreaterThan(0);
  }
  expect(ledger.groups).toEqual([{ reason: 'subject-fill', recommendedNextStep: 'manual-crop', count: 2, photos: ['a.png', 'b.png'] }]);
});

it('plans one engine request per overlay at the per-photo cap and queues only overlays on confirmation', async () => {
  const fetch = vi.fn(() => { throw new Error('No network'); }); vi.stubGlobal('fetch', fetch);
  const { input, out, receipt: localRun } = await failingRun();
  const held = localRun.rows[0]!;
  const failureBoxes = [{ x: 4, y: 6, width: 12, height: 8 }];
  const receipt = { ...localRun, rows: [
    ...localRun.rows,
    { ...held, source: 'c.png', execution: { ...held.execution!, checks: [], failures: ['overlay-text'], failureBoxes }, failures: ['overlay-text'] },
    { ...held, source: 'd.png', execution: undefined, failures: ['possible-overlay-text'] },
    { ...held, source: 'e.png', execution: undefined, failures: ['source-enlargement-required'] },
    { ...held, source: 'f.png', execution: undefined, failures: ['more-than-one-product'] },
  ] };
  const planned = await escalateMethodRun({ input, out, receipt, method: 'white-background.look.json', perPhotoCapMicros: 410_000, yes: false });
  expect(planned.plan).toMatchObject({ recipient: 'engine', perPhotoCapMicros: 410_000, totalCapMicros: 2 * 410_000 });
  expect(planned.plan!.requests.map(r => [r.photo, r.check, r.capMicros])).toEqual([['c.png', 'overlay-text', 410_000], ['d.png', 'possible-overlay-text', 410_000]]);
  expect(planned.groups.map(group => group.reason)).toContain('source-enlargement-required');
  expect(planned.queue).toBeNull();
  expect(await readdir(out)).not.toContain('engine-queue.json');

  const confirmed = await escalateMethodRun({ input, out, receipt, method: 'white-background.look.json', perPhotoCapMicros: 410_000, yes: true });
  const queue = JSON.parse(await readFile(confirmed.queue!, 'utf8'));
  expect(queue).toMatchObject({ schema: 'method-engine-queue-v1', totalCapMicros: 820_000, sent: 0 });
  expect(queue.requests.map((r: { image: string }) => r.image)).toEqual([join(input, 'c.png'), join(input, 'd.png')]);
  expect(queue.requests[0]).toMatchObject({
    goal: 'Remove the overlay text and stray marks while preserving the product and its original labels. Do not reframe or add graphics.',
    method: resolve('white-background.look.json'), methodDigest: receipt.methodDigest,
    failureBoxes, then: { command: 'method run', sources: ['c.png'] },
  });
  expect(queue.requests[1]).not.toHaveProperty('failureBoxes');
  expect(queue.requests[1]).toMatchObject({ then: { command: 'method run', sources: ['d.png'] } });
  expect(confirmed.followUpHint).toMatch(/--witness-sources/);
  expect(confirmed.followUpHint).toMatch(/--save-brand-marks.*--brand-marks/);
  const method = join(out, 'local.look.json');
  await writeFile(method, JSON.stringify(await localMethodFixture()));
  await writeFile(join(input, 'c.png'), await readFile(join(input, 'a.png')));
  const { command, sources } = queue.requests[0].then as { command: string; sources: string[] };
  const list = join(out, 'follow-up.json');
  await writeFile(list, JSON.stringify(sources));
  const { stdout } = await promisify(execFile)(process.execPath, [
    'node_modules/vite-node/vite-node.mjs', 'scripts/method.ts', command.split(' ')[1]!,
    '--method', method, '--in', input, '--out', join(out, 'follow-up'), '--dry-run', '--sources', '@' + list,
  ]);
  expect(JSON.parse(stdout)).toMatchObject({ count: 1, photos: [{ source: 'c.png' }], providerRequests: 0 });
  const legacyQueue = { ...queue, requests: queue.requests.map(
    ({ photo, check }: { photo: string; check: string }) => ({ photo, check })) };
  expect(readMethodReviewQueue(queue)).toMatchObject({ requests: [
    { photo: 'c.png', reasons: ['overlay-text'] }, { photo: 'd.png', reasons: ['possible-overlay-text'] },
  ] });
  expect(readMethodReviewQueue(legacyQueue)).toEqual(readMethodReviewQueue(queue));
  // Confirming twice never replaces a queue already written.
  await expect(escalateMethodRun({ input, out, receipt, method: 'white-background.look.json', perPhotoCapMicros: 410_000, yes: true })).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});

/** A drawn product; `crimson` letters run across its edge, `stamp` is one blue word shared by the whole folder. */
function lettered(kind: 'crimson' | 'stamp', variant = 0) {
  const image = canvas(400, 400);
  if (kind === 'crimson') {
    paintRect(image, 110, 70, 160, 250, [178, 182, 188]);
    for (let k = 0; k < 8; k++) {
      const x = 95 + k * 30, y = 165 + (k % 2) * 4;
      paintRect(image, x, y, 18, 5, [215, 92, 90]);
      paintRect(image, x, y + 5, 5, 18, [215, 92, 90]);
    }
  } else {
    if (variant === 0) paintRect(image, 110, 70, 180, 260, [122, 92, 68]);
    else if (variant === 1) { paintRect(image, 60, 130, 280, 130, [72, 126, 84]); paintRect(image, 165, 70, 70, 60, [48, 86, 56]); }
    else if (variant === 3) { paintRect(image, 70, 150, 90, 190, [138, 82, 112]); paintRect(image, 160, 60, 180, 200, [110, 66, 90]); }
    else { paintRect(image, 90, 80, 220, 80, [158, 128, 62]); paintRect(image, 150, 160, 100, 170, [92, 74, 38]); }
    ['###', '#..', '##.', '#..', '###'].forEach((line, row) => [...line].forEach((ink, column) => {
      if (ink === '#') for (let letter = 0; letter < 6; letter++) paintRect(image, 112 + letter * 30 + column * 7, 180 + row * 7, 7, 7, [20, 68, 210]);
    }));
  }
  return encodeRgba8Png({ width: 400, height: 400, data: image.rgba });
}

it('says where the lettering is in each queued request, found again on device from the unchanged original', async () => {
  const root = await mkdtemp(join(tmpdir(), 'method-escalate-')); roots.push(root);
  const input = join(root, 'in'), out = join(root, 'out'); await mkdir(input);
  await writeFile(join(input, 'crimson.png'), lettered('crimson'));
  for (const variant of [0, 1, 2, 3]) await writeFile(join(input, `stamp${variant}.png`), lettered('stamp', variant));
  const receipt = await runMethodFiles({ method: await localMethodFixture(), input, out, jobs: 1, execute: executeMethodWork });
  expect(receipt.rows.map(row => row.failures[0])).toEqual(Array(5).fill('overlay-text'));
  // Changed since the run: its boxes would describe a different picture.
  await writeFile(join(input, 'stamp3.png'), lettered('crimson'));
  const { queue: path, followUpHint } = await escalateMethodRun({ input, out, receipt, method: 'x.look.json', perPhotoCapMicros: 1, yes: true });
  const { requests } = JSON.parse(await readFile(path!, 'utf8')) as { requests: { photo: string; failureBoxes?: { x: number; y: number; width: number; height: number }[] }[] };
  const covers = (photo: string, x: number, y: number) => requests.find(request => request.photo === photo)!.failureBoxes
    ?.some(box => x >= box.x && y >= box.y && x < box.x + box.width && y < box.y + box.height);
  expect(covers('crimson.png', 187, 170)).toBe(true);
  expect(covers('stamp0.png', 180, 195)).toBe(true);
  expect(covers('stamp1.png', 180, 195)).toBe(true);
  expect(covers('stamp2.png', 180, 195)).toBe(true);
  expect(covers('stamp3.png', 180, 195)).toBeUndefined();
  expect(followUpHint).toContain('Nothing was sent');
});

it('does not write an engine queue for a run with only local review suggestions', async () => {
  const { input, out, receipt } = await failingRun();
  expect(await escalateMethodRun({ input, out, receipt, method: 'white-background.look.json', perPhotoCapMicros: 410_000, yes: true }))
    .toMatchObject({ plan: null, queue: null, groups: [{ reason: 'subject-fill', count: 2 }] });
  expect(await readdir(out)).not.toContain('engine-queue.json');
});

it('plans nothing without a valid cap or without exceptions', () => {
  const exceptions = [{ photo: 'a', check: 'subject-fill', value: 0.1 }, { photo: 'a', check: 'subject-fill', value: 0.1 }, { photo: 'b', check: 'x', value: null }];
  expect(planMethodEscalation(exceptions, 0)).toBeNull();
  expect(planMethodEscalation(exceptions, null)).toBeNull();
  expect(planMethodEscalation(exceptions, 1.5)).toBeNull();
  expect(planMethodEscalation([], 100)).toBeNull();
  expect(planMethodEscalation(exceptions, 100)).toMatchObject({ totalCapMicros: 200, requests: [{ photo: 'a' }, { photo: 'b' }] });
});
