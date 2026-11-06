import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, realpath, readFile, writeFile, mkdir, rm, readdir, symlink, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { encode } from '../campaignEditions/layouts/photo';
import { sha256, json, type Job, type Row } from './contract';
import { prepare, verify, review, publish, verifyPublished } from './workflow';
import { load } from './io';

const fontPath = process.env.PRODUCT_FEATURES_FONT;
describe.skipIf(!fontPath)('real local Chromium feature workflow and publication fences', () => {
  let root: string, job: Job, work: string, sourceBytes: Buffer;
  beforeAll(async () => {
    root = await mkdtemp(join(await realpath(tmpdir()), 'product-features-')); await mkdir(join(root, 'photos'));
    const pixels = Buffer.alloc(1600 * 1600 * 4, 255);
    for (let y = 0; y < 1600; y++) for (let x = 0; x < 1600; x++) {
      const p = (y * 1600 + x) * 4; pixels[p] = x % 256; pixels[p + 1] = y % 256; pixels[p + 2] = (x + y) % 256;
    }
    sourceBytes = encode(1600, 1600, pixels); await writeFile(join(root, 'photos/photo.png'), sourceBytes);
    const font = await readFile(fontPath!); await writeFile(join(root, 'font.ttf'), font);
    const row: Row = { id: 'A', photo: 'photo.png', sha256: sha256(sourceBytes), title: 'Test object', approved: true,
      features: [{ label: 'Upper detail', verified: true, anchor: { x: 450, y: 450 }, region: { left: 350, top: 350, right: 550, bottom: 550 } },
        { label: 'Lower detail', verified: true, anchor: { x: 1100, y: 1100 }, region: { left: 1000, top: 1000, right: 1200, bottom: 1200 } }] };
    job = { version: 1, photoRoot: join(root, 'photos'), font: { path: join(root, 'font.ttf'), sha256: sha256(font), licensed: true, license: 'local raster fixture' },
      designer: { name: 'Synthetic geometry fixture', attestation: 'literal-visible-features-only', approved: true }, typography: 'editorial-v1', rows: [row] };
    await writeFile(join(root, 'job.json'), json(job)); work = join(root, 'work');
    const receipt = await prepare(join(root, 'job.json'), work, { partial: false });
    expect(receipt.ready).toBe(2); expect(receipt.sourceDecodes).toBe(1);
  }, 30_000);
  afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }); });

  it('regenerates exact pixels, publishes only a selected full PNG and verifies the ZIP', async () => {
    const v = await verify(work); expect(v.plan.outcomes.every(o => o.status === 'ready')).toBe(true);
    const a = await review(work, join(root, 'approval'), ['A:square'], false, v.reviewDigest);
    await expect(publish(work, a.approval, '0'.repeat(64), join(root, 'wrong-digest'))).rejects.toThrow(/digest/);
    const release = await publish(work, a.approval, a.approvalDigest, join(root, 'stage'));
    expect(await readdir(release.client)).toEqual(['A-square.png']);
    const zipped = unzipSync(await readFile(release.zip)); expect(Object.keys(zipped)).toEqual(['A-square.png']);
    expect(Buffer.from(zipped['A-square.png']!).equals(await readFile(join(work, 'A-square.png')))).toBe(true);
    await expect(verifyPublished(work, a.approval, a.approvalDigest, release.published)).resolves.toHaveProperty('files', 1);
    await writeFile(a.approval, json({ version: 1, reviewDigest: a.reviewDigest, selected: ['A:landscape'], acknowledgeHolds: false }));
    await expect(publish(work, a.approval, a.approvalDigest, join(root, 'tampered-approval'))).rejects.toThrow(/digest/);
  }, 60_000);

  it('refuses a counterfeit PNG even when its saved record hash is rewritten', async () => {
    const path = join(work, 'A-landscape.png'), original = await readFile(path), planPath = join(work, 'plan.json'), originalPlan = await readFile(planPath);
    try {
      const fake = Buffer.from(original); fake[fake.length - 1] ^= 1; await writeFile(path, fake);
      const altered = JSON.parse(originalPlan.toString()); altered.outcomes[0].sha256 = sha256(fake); await writeFile(planPath, json(altered));
      await expect(verify(work)).rejects.toThrow(/reconstructed artifact/);
    } finally { await writeFile(path, original); await writeFile(planPath, originalPlan); }
  }, 30_000);

  it('refuses changed source, tampered geometry, extra files and incomplete work', async () => {
    const src = join(root, 'photos/photo.png');
    await writeFile(src, Buffer.from('changed'));
    await expect(verify(work)).rejects.toThrow(/plan mismatch/); await writeFile(src, sourceBytes);
    const p = join(work, 'plan.json'), saved = await readFile(p), altered = JSON.parse(saved.toString());
    altered.outcomes[0].plan.crops[0].bounds.left++;
    await writeFile(p, json(altered)); await expect(verify(work)).rejects.toThrow(/plan mismatch/); await writeFile(p, saved);
    await writeFile(join(work, 'extra.txt'), 'private'); await expect(verify(work)).rejects.toThrow(/unexpected/); await rm(join(work, 'extra.txt'));
    const marker = await readFile(join(work, 'COMPLETE.json')); await rm(join(work, 'COMPLETE.json'));
    await expect(verify(work)).rejects.toThrow(); await writeFile(join(work, 'COMPLETE.json'), marker);
  }, 60_000);

  it('holds rows and targets independently, requires partial acknowledgement, preserves literals', async () => {
    const row = structuredClone(job.rows[0]) as Row; row.features[0].label = 'MMMMMMMMMMM';
    const held = { ...job, rows: [row, { ...row, id: 'B', photo: 'missing.png' }] };
    const path = join(root, 'partial.json'); await writeFile(path, json(held)); const out = join(root, 'partial');
    const receipt = await prepare(path, out, { partial: true }); expect(receipt.holds).toBe(3); expect(receipt.ready).toBe(1);
    await expect(review(out, join(root, 'unacknowledged'), ['A:square'], false, receipt.reviewDigest)).rejects.toThrow(/acknowledgement/);
    await expect(review(out, join(root, 'held-selection'), ['A:landscape'], true, receipt.reviewDigest)).rejects.toThrow(/ready target/);
    await expect(review(out, join(root, 'partial-approval'), ['A:square'], true, receipt.reviewDigest)).resolves.toHaveProperty('approvalDigest');
  }, 60_000);

  it('refuses unsafe files, paths, case collisions, font changes and byte ceilings before rendering', async () => {
    await symlink(join(root, 'photos/photo.png'), join(root, 'photos/link.png'));
    await expect(load(join(root, 'job.json'))).rejects.toThrow(/link/); await rm(join(root, 'photos/link.png'));
    await expect(prepare(join(root, 'job.json'), join(root, 'WORK'), { partial: false })).rejects.toThrow(/exists|collides/);
    const invalid = join(root, 'invalid.json');
    await writeFile(invalid, json({ ...job, font: { ...job.font, sha256: '0'.repeat(64) } })); await expect(load(invalid)).rejects.toThrow(/font hash/);
    await writeFile(invalid, json({ ...job, photoRoot: '../photos' })); await expect(load(invalid)).rejects.toThrow(/unsafe/);
    await writeFile(join(root, 'photos/large.png'), ''); await truncate(join(root, 'photos/large.png'), 33 * 1024 ** 2);
    await expect(load(join(root, 'job.json'))).rejects.toThrow(/cap/); await rm(join(root, 'photos/large.png'));
    await expect(prepare(join(root, 'job.json'), join(root, 'photos/output'), { partial: false })).rejects.toThrow(/outside/);
    await expect(prepare(join(root, 'job.json'), work, { partial: false })).rejects.toThrow(/exists/);
  });

  it('never completes a stopped preparation and refuses in-place continuation', async () => {
    const out = join(root, 'stopped'); let checks = 0;
    await expect(prepare(join(root, 'job.json'), out, { partial: false, checkStop: () => { if (++checks === 3) throw new Error('test stop'); } })).rejects.toThrow(/test stop/);
    expect(await readdir(out)).not.toContain('COMPLETE.json');
    await expect(verify(out)).rejects.toThrow();
    await expect(prepare(join(root, 'job.json'), out, { partial: false })).rejects.toThrow(/exists/);
  }, 30_000);

  it('retracts completion when the source changes after staging', async () => {
    const v = await verify(work), a = await review(work, join(root, 'race-approval'), ['A:square'], false, v.reviewDigest);
    const out = join(root, 'race-stage'); let changed = false;
    try {
      await expect(publish(work, a.approval, a.approvalDigest, out, () => {
        if (!changed && existsSync(join(out, 'client/A-square.png'))) {
          changed = true; writeFileSync(join(root, 'photos/photo.png'), 'changed after copy');
        }
      })).rejects.toThrow(/changed/);
      expect(changed).toBe(true); expect(existsSync(join(out, 'COMPLETE.json'))).toBe(false);
    } finally { await writeFile(join(root, 'photos/photo.png'), sourceBytes); }
  }, 30_000);

  it('holds a low-resolution hero while allowing an unrelated ready row in a partial job', async () => {
    const small = Buffer.alloc(400 * 400 * 4, 255);
    for (let p = 0; p < small.length; p += 4) small[p] = p % 251;
    const bytes = encode(400, 400, small); await writeFile(join(root, 'photos/tiny.png'), bytes);
    const row = structuredClone(job.rows[0]) as Row; row.id = 'tiny'; row.photo = 'tiny.png'; row.sha256 = sha256(bytes);
    row.features = [{ label: 'Upper detail', verified: true, anchor: { x: 50, y: 50 }, region: { left: 20, top: 20, right: 80, bottom: 80 } },
      { label: 'Lower detail', verified: true, anchor: { x: 300, y: 300 }, region: { left: 260, top: 260, right: 340, bottom: 340 } }];
    const path = join(root, 'tiny-job.json'); await writeFile(path, json({ ...job, rows: [row, ...job.rows] }));
    const result = await prepare(path, join(root, 'tiny-work'), { partial: true });
    expect(result.ready).toBe(2); expect(result.holds).toBe(2);
    const plan = JSON.parse(await readFile(join(root, 'tiny-work/plan.json'), 'utf8'));
    expect(plan.outcomes.slice(0, 2).map((o: { reason: string }) => o.reason)).toEqual(['upscale-required', 'upscale-required']);
  }, 30_000);
});
