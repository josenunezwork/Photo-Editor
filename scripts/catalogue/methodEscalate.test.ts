import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { localMethodFixture, localMethodPixels } from '@/test/localMethodFixture';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { planMethodEscalation } from '@/lib/automation/generalImage/methodEscalation';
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
    expect(exception.check).toBe('subject-fill');
    expect(typeof exception.value).toBe('number');
    expect(exception.value).toBeGreaterThan(0);
  }
});

it('plans one engine request per exception at the per-photo cap and sends nothing without confirmation', async () => {
  const fetch = vi.fn(() => { throw new Error('No network'); }); vi.stubGlobal('fetch', fetch);
  const { input, out, receipt } = await failingRun();
  const planned = await escalateMethodRun({ input, out, receipt, goal: 'White background', perPhotoCapMicros: 410_000, yes: false });
  expect(planned.plan).toMatchObject({ recipient: 'engine', perPhotoCapMicros: 410_000, totalCapMicros: 2 * 410_000 });
  expect(planned.plan!.requests.map(r => [r.photo, r.check, r.capMicros])).toEqual([['a.png', 'subject-fill', 410_000], ['b.png', 'subject-fill', 410_000]]);
  expect(planned.queue).toBeNull();
  expect(await readdir(out)).not.toContain('engine-queue.json');

  const confirmed = await escalateMethodRun({ input, out, receipt, goal: 'White background', perPhotoCapMicros: 410_000, yes: true });
  const queue = JSON.parse(await readFile(confirmed.queue!, 'utf8'));
  expect(queue).toMatchObject({ schema: 'method-engine-queue-v1', totalCapMicros: 820_000, sent: 0 });
  expect(queue.requests.map((r: { image: string }) => r.image)).toEqual([join(input, 'a.png'), join(input, 'b.png')]);
  // Confirming twice never replaces a queue already written.
  await expect(escalateMethodRun({ input, out, receipt, goal: 'White background', perPhotoCapMicros: 410_000, yes: true })).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});

it('plans nothing without a valid cap or without exceptions', () => {
  const exceptions = [{ photo: 'a', check: 'subject-fill', value: 0.1 }, { photo: 'a', check: 'subject-fill', value: 0.1 }, { photo: 'b', check: 'x', value: null }];
  expect(planMethodEscalation(exceptions, 0)).toBeNull();
  expect(planMethodEscalation(exceptions, null)).toBeNull();
  expect(planMethodEscalation(exceptions, 1.5)).toBeNull();
  expect(planMethodEscalation([], 100)).toBeNull();
  expect(planMethodEscalation(exceptions, 100)).toMatchObject({ totalCapMicros: 200, requests: [{ photo: 'a' }, { photo: 'b' }] });
});
