import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, truncate, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { BatchJournal, SeparationCheckpoints, batchLock, refuseHeldOutPath, type BatchRow } from './batchJournal';
import { hash } from './identity';

const execute = promisify(execFile);

const readRows = async (destination: string): Promise<BatchRow<unknown>[]> =>
  (await readFile(join(destination, 'rows.ndjson'), 'utf8')).trim().split('\n').map(line => JSON.parse(line) as BatchRow<unknown>);

it('refuses an oversized checkpoint before reading and adds no bytes to a full campaign', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = refuseHeldOutPath(await mkdtemp(resolve('.tmp/catalogue-checkpoint-budget-')));
  try {
    const large = 'a'.repeat(64), next = 'b'.repeat(64);
    const initial = new SeparationCheckpoints(root);
    await initial.write(large, { saved: true });
    await expect(initial.read(large)).resolves.toEqual({ saved: true });
    await truncate(join(root, '.separation-checkpoints', large + '.bin'), 256 * 1024 ** 2);
    const resumed = new SeparationCheckpoints(root);
    await expect(resumed.read(large)).resolves.toBeUndefined();
    await resumed.write(next, { saved: true });
    expect(await readdir(join(root, '.separation-checkpoints'))).toEqual([large + '.bin']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('excludes a live writer, repairs a torn append, and invalidates a changed or damaged row', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = await mkdtemp(resolve('.tmp/batch-rows-'));
  try {
    const legacy = join(root, 'catalogue.lock');
    await writeFile(legacy, JSON.stringify({ pid: process.pid }));
    await expect(batchLock(root)).rejects.toThrow('legacy catalogue process');
    const exited = await execute(process.execPath, ['-p', 'process.pid']);
    await writeFile(legacy, JSON.stringify({ pid: Number(exited.stdout) }));
    const unlock = await batchLock(root);
    await expect(batchLock(root)).rejects.toThrow('locked');
    const artifact = join(root, 'image.png');
    await writeFile(artifact, 'published');
    const journal = await BatchJournal.read(root);
    await journal.append({
      key: 'a', inputSha256: 'in', configSha256: 'config', stage: 'render', status: 'completed',
      durationMs: 1, reason: null, outputs: [{ path: basename(artifact), sha256: hash(Buffer.from('published')) }], result: true,
    });
    await writeFile(join(root, 'rows.ndjson'), '{"partial":', { flag: 'a' });
    const repaired = await BatchJournal.read(root);
    await expect(repaired.reuse('a', 'in', 'config')).resolves.toMatchObject({ result: true });
    await expect(repaired.reuse('a', 'changed', 'config')).resolves.toBeUndefined();
    await expect(repaired.reuse('a', 'in', 'changed')).resolves.toBeUndefined();
    await writeFile(artifact, 'damaged');
    await expect(repaired.reuse('a', 'in', 'config')).resolves.toBeUndefined();
    expect(await readRows(root)).toHaveLength(1);
    await unlock();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('lets exactly one simultaneous contender take the lock and rejects a second sequential lock', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = await mkdtemp(resolve('.tmp/batch-lock-contest-'));
  try {
    for (let round = 0; round < 5; round++) {
      const results = await Promise.allSettled(Array.from({ length: 4 }, () => batchLock(root)));
      const winners = results.filter((result): result is PromiseFulfilledResult<() => Promise<void>> => result.status === 'fulfilled');
      const losers = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
      expect(winners).toHaveLength(1);
      expect(losers).toHaveLength(3);
      for (const loser of losers) expect(String(loser.reason)).toMatch(/locked by another run/u);
      await expect(batchLock(root)).rejects.toThrow(/locked by another run/u);
      await winners[0]!.value();
      expect(await readdir(join(root, '.batch-locks'))).toEqual([]);
      const followUp = await batchLock(root);
      await expect(batchLock(root)).rejects.toThrow(/locked by another run/u);
      await followUp();
      expect(await readdir(join(root, '.batch-locks'))).toEqual([]);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
