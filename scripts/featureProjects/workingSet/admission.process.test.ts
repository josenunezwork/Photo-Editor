import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Page } from 'playwright';
import { admit } from './admission';
import { execute } from './run';
import { checkSource, dependencies } from './source';
import { construct } from '../construct';
import { json } from '../../productFeatures/contract';

const work = process.env.FEATURE_PROJECT_WORK, approval = process.env.FEATURE_PROJECT_APPROVAL, digest = process.env.FEATURE_PROJECT_DIGEST;
describe.skipIf(!work || !approval || !digest)('retained working-set refusals', () => {
  let root: string;
  const options = () => ({ command: 'prepare' as const, work: work!, approval: approval!, digest: digest!, selected: ['C01:landscape', 'C08:square'], out: join(root, 'unused') });
  beforeAll(async () => { root = await mkdtemp(join(await realpath(tmpdir()), 'working-set-refusals-')); });
  afterAll(async () => { await rm(root, { recursive: true, force: true }); });
  it('checks the real complete eight-row work once and admits exactly two', async () => {
    const v = await admit(options(), () => {});
    expect(v.inputs.job.rows).toHaveLength(8); expect(v.targets.map(t => t.outcome.key)).toEqual(options().selected);
    const target = structuredClone(v.targets[0]!);
    target.outcome.plan!.hero.keepClear = { unqualified: true } as unknown as NonNullable<typeof target.outcome.plan>['hero']['keepClear'];
    await expect(construct(target, {} as Page)).rejects.toThrow('heroKeepClear');
  }, 60000);
  it('refuses wrong approval and an out-of-scope or missing target before construction', async () => {
    await expect(admit({ ...options(), digest: '0'.repeat(64) }, () => {})).rejects.toThrow('digest');
    for (const target of ['C07:square', 'missing:square']) await expect(admit({ ...options(), selected: [target] }, () => {})).rejects.toThrow('not previously approved');
  });
  it('refuses duplicates even outside the CLI', async () => {
    await expect(admit({ ...options(), selected: ['C08:square', 'C08:square'] }, () => {})).rejects.toThrow('distinct');
  });
  it('refuses forged geometry on a private copy without rewriting source approval', async () => {
    const copy = join(root, 'geometry'); await cp(work!, copy, { recursive: true });
    const plan = JSON.parse(await readFile(join(copy, 'plan.json'), 'utf8'));
    plan.outcomes.find((o: { key: string }) => o.key === 'C01:landscape').plan.hero.transform.translateX++;
    await writeFile(join(copy, 'plan.json'), json(plan));
    await expect(admit({ ...options(), work: copy }, () => {})).rejects.toThrow('reconstructed plan mismatch');
  }, 60000);
  it('refuses an incomplete native working set before producer reconstruction', async () => {
    await expect(execute({ ...options(), command: 'verify', out: root })).rejects.toThrow('unexpected-or-missing');
  });
  it('never starts after cancellation', async () => {
    await expect(execute(options(), () => { throw new Error('interrupted'); })).rejects.toThrow('interrupted');
  });
});

describe('working-set local source and dependency refusals', () => {
  let root: string;
  beforeAll(async () => { root = await mkdtemp(join(await realpath(tmpdir()), 'working-set-local-refusals-')); });
  afterAll(async () => { await rm(root, { recursive: true, force: true }); });
  it('rejects unqualified local source bytes, independent of any git claim', async () => {
    const copy = join(root, 'wrong-source'); await cp(new URL('./editor-source.json', import.meta.url), join(root, 'pin.json'));
    const pin = JSON.parse(await readFile(join(root, 'pin.json'), 'utf8'));
    await mkdir(dirname(join(copy, pin.files[0].path)), { recursive: true });
    await writeFile(join(copy, pin.files[0].path), 'unqualified');
    await expect(checkSource(copy)).rejects.toThrow('source mismatch');
  });
  it('refuses installed runtime bytes that do not match the qualified dependency artifact', async () => {
    const copy = join(root, 'wrong-dependencies'); await mkdir(copy);
    await writeFile(join(copy, 'package.json'), '{}');
    await expect(dependencies(copy)).rejects.toThrow('dependencies mismatch');
  });
});
