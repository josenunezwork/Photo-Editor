import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cp, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execute } from './project';
import { admit } from './admission';
import { parseArgs } from './workflow';
import { load } from '../productFeatures/io';
import { digest, json, sha256 } from '../productFeatures/contract';
const work = process.env.FEATURE_PROJECT_WORK, approval = process.env.FEATURE_PROJECT_APPROVAL, retained = process.env.FEATURE_PROJECT_DIGEST;
const enabled = Boolean(work && approval && retained);
describe.skipIf(!enabled)('real retained-work admission', () => {
  let root: string;
  const options = () => parseArgs(['prepare', '--work', work!, '--approval', approval!, '--digest', retained!, '--select', 'C08:square', '--font-face', 'Arial', '--editor-sha', 'e5c23fea3afbaca3077632a70ce76536dc58b2fe', '--backend', 'metal', '--editor-url', process.env.FEATURE_PROJECT_EDITOR_URL ?? 'http://127.0.0.1:5193', '--out', join(root, 'unused')]);
  beforeAll(async () => { root = await mkdtemp(join(await realpath(tmpdir()), 'feature-project-admission-')); });
  afterAll(async () => { await rm(root, { recursive: true, force: true }); });
  it('binds a real original source, supplied font and prior approval', async () => {
    const v = await admit(options()); expect(v.outcome.key).toBe('C08:square'); expect(v.plan.outcomes.length).toBeGreaterThan(0);
  }, 60_000);
  it('rejects incomplete or extra-file native pilot folders before browser work', async () => {
    const empty = join(root, 'incomplete-native'); await cp(work!, empty, { recursive: true });
    await expect(execute({ ...options(), command: 'verify', out: empty })).rejects.toThrow('unexpected-or-missing');
  });
  it('rejects a stale retained approval digest before rendering', async () => {
    await expect(admit({ ...options(), digest: '0'.repeat(64) })).rejects.toThrow('digest mismatch');
  });
  it('rejects a target outside the explicit approval subset', async () => {
    const original = JSON.parse(await readFile(approval!, 'utf8'));
    const subset = { ...original, selected: ['C01:square'] }, path = join(root, 'subset.json');
    await writeFile(path, json(subset));
    await expect(admit({ ...options(), approval: path, digest: digest(subset) })).rejects.toThrow('not previously approved');
  });
  it('refuses duplicate decoded approval keys even with a matching retained digest', async () => {
    const path = join(root, 'duplicate-approval.json');
    const original = await readFile(approval!, 'utf8');
    const bytes = Buffer.from(original.replace('"version": 1,', '"version": 1, "\\u0076ersion": 1,'));
    await writeFile(path, bytes);
    await expect(admit({ ...options(), approval: path, digest: sha256(bytes) })).rejects.toThrow('duplicate-json-key');
  });
  it('never starts after an interruption', async () => {
    await expect(execute(options(), () => { throw new Error('interrupted'); })).rejects.toThrow('interrupted');
  });
  it('rejects a stale review even with a self-consistent replacement approval hash', async () => {
    const original = JSON.parse(await readFile(approval!, 'utf8'));
    const stale = { ...original, reviewDigest: '0'.repeat(64) }, path = join(root, 'stale.json');
    await writeFile(path, json(stale));
    await expect(admit({ ...options(), approval: path, digest: digest(stale) })).rejects.toThrow('stale');
  }, 60_000);
  it('rejects modified supplied font bytes and a font symlink', async () => {
    const plan = JSON.parse(await readFile(join(work!, 'plan.json'), 'utf8'));
    const job = JSON.parse(await readFile(plan.manifest, 'utf8'));
    const font = Buffer.from(await readFile(job.font.path)); font[font.length - 1] = font[font.length - 1]! ^ 1;
    const changed = join(root, 'changed-font.ttf'); await writeFile(changed, font);
    const manifest = join(root, 'changed-font-job.json');
    await writeFile(manifest, json({ ...job, font: { ...job.font, path: changed } }));
    await expect(load(manifest)).rejects.toThrow('font hash mismatch');
    const linked = join(root, 'font-link.ttf'); await symlink(job.font.path, linked);
    await writeFile(manifest, json({ ...job, font: { ...job.font, path: linked } }));
    await expect(load(manifest)).rejects.toThrow('symlink');
  });
  it('rejects a symlink approval', async () => {
    const path = join(root, 'approval-link.json'); await symlink(approval!, path);
    await expect(admit({ ...options(), approval: path })).rejects.toThrow('symlink');
  });
  it('rejects a forged plan even when an output hash is rewritten', async () => {
    const path = join(root, 'forged'); await cp(work!, path, { recursive: true });
    const plan = JSON.parse(await readFile(join(path, 'plan.json'), 'utf8'));
    plan.outcomes.find((o: { key: string }) => o.key === 'C08:square').sha256 = '0'.repeat(64);
    await writeFile(join(path, 'plan.json'), json(plan));
    await expect(admit({ ...options(), work: path })).rejects.toThrow('reconstructed plan mismatch');
  }, 60_000);
  it('rejects extra and missing completion files', async () => {
    const path = join(root, 'extra'); await cp(work!, path, { recursive: true }); await writeFile(join(path, 'extra.txt'), 'unexpected');
    await expect(admit({ ...options(), work: path })).rejects.toThrow('unexpected-or-missing');
    await rm(join(path, 'COMPLETE.json'));
    await expect(admit({ ...options(), work: path })).rejects.toThrow();
  }, 90_000);
});
