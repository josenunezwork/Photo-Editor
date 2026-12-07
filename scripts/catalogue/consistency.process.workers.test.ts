import { execFile, spawn } from 'node:child_process';
import { readFile, rename, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';
import { PersistentPhotoWorker } from './batchSupervisor';
import { reportCatalogue, fixCatalogue, worker } from './consistencyIO';
import { fixture, policy } from './consistency.process.shared';

vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});

function expectClosedWorkers(count: number) {
  const children = vi.mocked(spawn).mock.results.filter(result => result.type === 'return').map(result => result.value);
  expect(children).toHaveLength(count);
  for (const child of children) {
    expect(child.pid).toBeDefined();
    expect(() => process.kill(child.pid!, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
  }
}

it('writes identical ordered artifacts with one and three workers despite uneven image delays', async () => {
  const { root, input } = await fixture();
  const report = join(root, 'report'), fixed = join(root, 'fixed');
  const reportPath = join(report, 'report.json');
  const request = PersistentPhotoWorker.prototype.request;
  let active = 0, peak = 0;
  const finished: string[] = [];
  let releaseThird = null as (() => void) | null;
  const thirdFinished = new Promise<void>(resolve => { releaseThird = resolve; });
  let reorder = false;
  const dispatch = vi.spyOn(PersistentPhotoWorker.prototype, 'request').mockImplementation(async function (this: PersistentPhotoWorker<unknown, unknown>, work) {
    const { id } = work as Parameters<typeof worker>[0];
    peak = Math.max(peak, ++active);
    try {
      const result = await request.call(this, work);
      await delay((Math.imul(Number(id) + 3, 2654435761) >>> 0) % 83);
      if (reorder && id === '000000' && peak > 1) await thirdFinished;
      finished.push(id);
      return result;
    } finally {
      active--;
      if (reorder && id === '000002') releaseThird?.();
    }
  });
  try {
    vi.mocked(spawn).mockClear();
    await reportCatalogue(input, report, policy, 'product-groups', false, false, undefined, undefined, 1);
    await fixCatalogue(reportPath, fixed, false, 1);
    expectClosedWorkers(2);
    expect(peak).toBe(1);
    await rename(report, report + '-serial');
    await rename(fixed, fixed + '-serial');

    vi.mocked(spawn).mockClear();
    peak = 0;
    finished.length = 0;
    reorder = true;
    await reportCatalogue(input, report, policy, 'product-groups', false, false, undefined, undefined, 3);
    expect(peak).toBe(3);
    expect(finished.indexOf('000002')).toBeLessThan(finished.indexOf('000000'));
    reorder = false;
    peak = 0;
    await fixCatalogue(reportPath, fixed, false, 3);
    expect(peak).toBe(3);
    expectClosedWorkers(6);

    for (const [dir, artifact] of [[report, 'report.json'], [fixed, 'manifest.json']] as const) {
      const files = [artifact, 'contact-sheet.html', 'triage.html', 'triage.json'];
      for (const subdir of ['previews', 'images']) {
        const pngs = (await readdir(join(dir, subdir))).sort();
        expect(pngs).toEqual((await readdir(join(dir + '-serial', subdir))).sort());
        files.push(...pngs.map(png => join(subdir, png)));
      }
      for (const path of files) {
        expect(await readFile(join(dir, path)), path).toEqual(await readFile(join(dir + '-serial', path)));
      }
    }
  } finally {
    dispatch.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);

it('rejects an environment error and closes all started workers in both stages', async () => {
  const { root, input } = await fixture();
  const request = PersistentPhotoWorker.prototype.request;
  const error = Object.assign(new Error('Volume is full'), { code: 'ENOSPC' });
  async function failFirst(this: PersistentPhotoWorker<unknown, unknown>, work: unknown) {
    const result = await request.call(this, work);
    if ((work as Parameters<typeof worker>[0]).id === '000000') throw error;
    return result;
  }
  const dispatch = vi.spyOn(PersistentPhotoWorker.prototype, 'request').mockImplementation(failFirst);
  try {
    vi.mocked(spawn).mockClear();
    await expect(reportCatalogue(input, join(root, 'failed-report'), policy, 'product-groups', false, false, undefined, undefined, 3))
      .rejects.toBe(error);
    expectClosedWorkers(3);

    dispatch.mockRestore();
    await reportCatalogue(input, join(root, 'report'), policy);
    vi.spyOn(PersistentPhotoWorker.prototype, 'request').mockImplementation(failFirst);
    vi.mocked(spawn).mockClear();
    await expect(fixCatalogue(join(root, 'report', 'report.json'), join(root, 'failed-fix'), false, 3)).rejects.toBe(error);
    expectClosedWorkers(3);
  } finally {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);

it('rejects worker counts outside the supported integer range at CLI entry', async () => {
  const cli = promisify(execFile);
  for (const count of ['0', '17', '1.5']) {
    await expect(cli(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/consistencyCli.ts',
      '--report', 'missing.json', '--out', 'unused', '--concurrency', count])).rejects.toMatchObject({
      code: 1, stderr: expect.stringContaining('--concurrency must be an integer from 1 to 16'),
    });
  }
});
