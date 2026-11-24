import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { parseCliArgs } from './run';
import { sharedBaselineRegistry } from './sharedBaseline';

const main = 'a'.repeat(40);
const nextMain = 'b'.repeat(40);
let root: string;
let ledger: string;
let scores: string[];

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'engine-eval-baseline-')));
  ledger = join(root, 'budget.json');
  scores = [join(root, 'a.json'), join(root, 'b.json')];
  await writeFile(ledger, '{}');
  await Promise.all(scores.map((path, index) => writeFile(path, JSON.stringify({
    version: 2, revision: main, protocol: 'test protocol', cohortDigest: 'c'.repeat(64),
    receiptDigest: String(index).repeat(64), devCohortDigest: 'd'.repeat(64), devReceiptDigest: 'e'.repeat(64),
  }))));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

it('shares a complete fresh pair and refuses to register either arm again', async () => {
  const registry = sharedBaselineRegistry(root, main);
  await expect(registry.pair()).rejects.toThrow('No complete shared main baseline');
  await expect(registry.begin('b', main, ledger)).rejects.toThrow('Register Main A');
  await expect(registry.begin('a', nextMain, ledger)).rejects.toThrow('exact local main');
  const a = await registry.begin('a', main, ledger);
  await expect(registry.begin('a', main, ledger)).rejects.toThrow('locked');
  await a.publish(scores[0]!);
  await a.release();
  await expect(registry.begin('a', main, ledger)).rejects.toThrow('already registered');
  await expect(registry.pair()).rejects.toThrow('No complete shared main baseline');
  await expect(registry.begin('b', main, scores[0]!)).rejects.toThrow('same budget ledger');
  const b = await registry.begin('b', main, ledger);
  expect(b.baseline).toBe(scores[0]);
  await b.publish(scores[1]!);
  await b.release();
  await expect(registry.pair()).resolves.toEqual({ baseline: scores[0], baselineNoise: scores[1] });
  await expect(registry.begin('b', main, ledger)).rejects.toThrow('already registered');
  await expect(sharedBaselineRegistry(root, nextMain).pair()).rejects.toThrow('No complete shared main baseline');

  await writeFile(scores[0]!, (await readFile(scores[0]!, 'utf8')) + '\n');
  await expect(registry.pair()).rejects.toThrow('score digest differs');
  await expect(registry.begin('a', main, ledger)).rejects.toThrow('already registered');
});

it('preserves the registration slot for a retry after an incomplete or mismatched run', async () => {
  const registry = sharedBaselineRegistry(root, main);
  const attempted = await registry.begin('a', main, ledger);
  await attempted.release();
  await expect(registry.begin('a', main, scores[0]!)).rejects.toThrow('same budget ledger');
  const retry = await registry.begin('a', main, ledger);
  await retry.publish(scores[0]!);
  await retry.release();
  const b = await registry.begin('b', main, ledger);
  await expect(b.publish(scores[0]!)).rejects.toThrow('protocol-matched');
  await b.release();
  await expect(registry.pair()).rejects.toThrow('No complete shared main baseline');
});

it('pins the next round without changing the settings of existing scoring commands', () => {
  const args = ['--out', '/tmp/score', '--budget-micros', '2000000', '--docker-image', 'worker-image'];
  expect(parseCliArgs([...args, '--screen', '--shared-baseline', '--agy-judge'])).toMatchObject({
    concurrency: 4, taskTimeoutSec: 900, plannerTurnTimeoutSec: 600, screen: true,
  });
  const legacy = [...args, '--screen', '--baseline', '/tmp/a', '--baseline-noise', '/tmp/b', '--task-timeout-sec', '1200'];
  expect(parseCliArgs(legacy)).toMatchObject({ sharedBaseline: false, taskTimeoutSec: 1200 });
  expect(() => parseCliArgs([...legacy, '--shared-baseline'])).toThrow('no explicit baseline paths');
  expect(() => parseCliArgs([...args, '--score', '--shared-baseline', '--task-timeout-sec', '1200'])).toThrow('900 s task deadline');
  expect(() => parseCliArgs([...args, '--score', '--shared-baseline', '--register-main', 'a'])).toThrow('requires --budget-ledger');
});
