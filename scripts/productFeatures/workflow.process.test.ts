import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, realpath, readFile, writeFile, mkdir, rm, readdir, symlink, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { PNG } from 'pngjs';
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

  it('binds explicit framing to original pixels, proof, review and source identity', async () => {
    const pixels = Buffer.alloc(1600 * 1600 * 4, 255);
    for (let y = 300; y < 1500; y++) for (let x = 100; x < 1500; x++) {
      const p = (y * 1600 + x) * 4; pixels[p] = x % 256; pixels[p + 1] = y % 256;
    }
    const bytes = encode(1600, 1600, pixels), r = structuredClone(job.rows[0]) as Row;
    r.photo = 'framed.png'; r.sha256 = sha256(bytes);
    r.features[0].region = { left: 375, top: 375, right: 525, bottom: 525 };
    r.features[1].region = { left: 1025, top: 1025, right: 1175, bottom: 1175 };
    r.heroFrame = { sourceSha256: r.sha256, approved: true, bounds: { left: 100, top: 300, right: 1500, bottom: 1500 } };
    await writeFile(join(root, 'photos/framed.png'), bytes);
    const manifest = join(root, 'framed-job.json'), out = join(root, 'framed-work');
    await writeFile(manifest, json({ ...job, rows: [r] }));
    const prepared = await prepare(manifest, out, { partial: false });
    expect(prepared.ready, await readFile(join(out, 'plan.json'), 'utf8')).toBe(2);
    const v = await verify(out);
    for (const o of v.plan.outcomes) {
      const { transform: t, well, frame } = o.plan!.hero;
      const scale = Math.min(well.width / 1400, well.height / 1200);
      expect(frame).toMatchObject({ ...r.heroFrame, discardedPixels: 880_000 });
      expect(t).toEqual({ scale, translateX: well.x + Math.floor(Math.max(0, (well.width - 1400 * scale) / 2)) - 100 * scale,
        translateY: well.y + Math.floor(Math.max(0, (well.height - 1200 * scale) / 2)) - 300 * scale });
      r.features.forEach((f, index) => expect(o.plan!.markers[index]!.anchor).toEqual({
        x: f.anchor.x * scale + t.translateX, y: f.anchor.y * scale + t.translateY }));
    }
    expect(await readFile(join(out, 'proof.html'), 'utf8')).toContain('every-discarded-native-pixel');
    const a = await review(out, join(root, 'framed-approval'), ['A:square'], false, prepared.reviewDigest);
    const stage = await publish(out, a.approval, a.approvalDigest, join(root, 'framed-stage'));
    await expect(verifyPublished(out, a.approval, a.approvalDigest, stage.published)).resolves.toHaveProperty('files', 1);
    const savedPlan = await readFile(join(out, 'plan.json')), fake = JSON.parse(savedPlan.toString());
    fake.outcomes[0].plan.hero.frame.discardedPixels--;
    await writeFile(join(out, 'plan.json'), json(fake));
    await expect(verify(out)).rejects.toThrow(/plan mismatch/); await writeFile(join(out, 'plan.json'), savedPlan);
    r.heroFrame.bounds.top--;
    await writeFile(manifest, json({ ...job, rows: [r] }));
    await expect(publish(out, a.approval, a.approvalDigest, join(root, 'changed-frame-stage'))).rejects.toThrow(/binding changed/);
    expect(existsSync(join(root, 'changed-frame-stage'))).toBe(false);
    const negative = structuredClone(r); negative.heroFrame!.sourceSha256 = '0'.repeat(64);
    const badJob = join(root, 'wrong-frame-source.json'); await writeFile(badJob, json({ ...job, rows: [negative] }));
    const held = await prepare(badJob, join(root, 'wrong-frame-work'), { partial: false }); expect(held.holds).toBe(2);
    await expect(review(join(root, 'wrong-frame-work'), join(root, 'wrong-frame-approval'), ['A:square'], false, held.reviewDigest)).rejects.toThrow(/holds/);
    pixels[(1599 * 1600 + 1599) * 4] = 254;
    const faint = encode(1600, 1600, pixels); await writeFile(join(root, 'photos/framed.png'), faint);
    r.sha256 = sha256(faint); r.heroFrame.sourceSha256 = r.sha256;
    await writeFile(manifest, json({ ...job, rows: [r] }));
    const refused = await prepare(manifest, join(root, 'faint-frame-work'), { partial: false });
    expect(refused.ready).toBe(0); expect(refused.holds).toBe(2);
    const holdPlan = JSON.parse(await readFile(join(root, 'faint-frame-work/plan.json'), 'utf8'));
    expect(holdPlan.outcomes.every((o: { reason: string }) => o.reason.includes('not exactly opaque RGB white'))).toBe(true);
  }, 60_000);

  it('preserves protected hero pixels, holds impossible scopes and binds fresh selected approval', async () => {
    const r = structuredClone(job.rows[0]) as Row;
    r.heroKeepClear = { sourceSha256: r.sha256, approved: true, regions: [
      { id: 'artwork', bounds: { left: 570, top: 180, right: 850, bottom: 370 } },
    ] };
    const full = structuredClone(r); full.id = 'full';
    full.heroKeepClear!.regions[0]!.bounds = { left: 0, top: 0, right: 1600, bottom: 1600 };
    const centre = structuredClone(r); centre.id = 'centre';
    centre.heroKeepClear!.regions[0]!.bounds = { left: 440, top: 440, right: 460, bottom: 460 };
    const manifest = join(root, 'protected.json'), out = join(root, 'protected-work');
    await writeFile(manifest, json({ ...job, rows: [r, full, centre] }));
    const prepared = await prepare(manifest, out, { partial: true });
    expect(prepared.ready).toBe(2); expect(prepared.holds).toBe(4);
    const v = await verify(out);
    for (const o of v.plan.outcomes) {
      expect(o.requestedHeroKeepClear).toBeDefined();
      if (o.status === 'hold') { expect(o.reason).toMatch(/no local marker pair/); continue; }
      const p = o.plan!, base = JSON.parse(await readFile(join(work, 'plan.json'), 'utf8')).outcomes.find((b: { key: string }) => b.key === o.key).plan;
      expect(p.crops).toEqual(base.crops); expect(p.fields).toEqual(base.fields);
      expect(p.hero.transform).toEqual(base.hero.transform); expect(p.markers.map(m => m.anchor)).toEqual(base.markers.map((m: { anchor: unknown }) => m.anchor));
      const actual = PNG.sync.read(await readFile(join(out, o.file!))), before = PNG.sync.read(await readFile(join(work, o.file!)));
      for (const [i, crop] of p.crops.entries()) {
        const well = i === 0 ? (o.target === 'square' ? { x: 42, y: 838, width: 538, height: 250 } : { x: 1100, y: 176, width: 452, height: 300 })
          : (o.target === 'square' ? { x: 620, y: 838, width: 538, height: 250 } : { x: 1100, y: 706, width: 452, height: 300 });
        expect(crop).toEqual(base.crops[i]);
        for (let y = well.y; y < well.y + well.height; y++) {
          const start = (y * actual.width + well.x) * 4, end = start + well.width * 4;
          expect(actual.data.subarray(start, end).equals(before.data.subarray(start, end))).toBe(true);
        }
      }
      expect(p.hero.keepClear).toMatchObject({ sourceSha256: r.sha256, approved: true, scope: 'hero-overlays-only',
        regions: [{ id: 'artwork', changedPixels: 0, check: 'exact-pristine-hero-rgba' }] });
    }
    expect(await readFile(join(out, 'source-A.svg'), 'utf8')).toContain('#b41453');
    expect((await readdir(out)).filter(n => n.endsWith('.png')).sort()).toEqual(['A-landscape.png', 'A-square.png']);
    await expect(review(out, join(root, 'protected-no-ack'), ['A:square'], false, prepared.reviewDigest)).rejects.toThrow(/acknowledgement/);
    await expect(review(out, join(root, 'protected-held-select'), ['full:square'], true, prepared.reviewDigest)).rejects.toThrow(/ready target/);
    const a = await review(out, join(root, 'protected-approval'), ['A:square'], true, prepared.reviewDigest);
    const release = await publish(out, a.approval, a.approvalDigest, join(root, 'protected-stage'));
    expect(Object.keys(unzipSync(await readFile(release.zip)))).toEqual(['A-square.png']);
    await expect(verifyPublished(out, a.approval, a.approvalDigest, release.published)).resolves.toHaveProperty('files', 1);
    const original = await readFile(manifest);
    r.heroKeepClear.regions[0]!.bounds.left++;
    await writeFile(manifest, json({ ...job, rows: [r, full, centre] }));
    await expect(publish(out, a.approval, a.approvalDigest, join(root, 'protected-stale'))).rejects.toThrow(/binding changed/);
    expect(existsSync(join(root, 'protected-stale'))).toBe(false);
    await writeFile(manifest, original);
    const saved = await readFile(join(out, 'plan.json')), forged = JSON.parse(saved.toString());
    forged.outcomes[0].plan.hero.keepClear.regions[0].bounds.left++;
    await writeFile(join(out, 'plan.json'), json(forged));
    await expect(verify(out)).rejects.toThrow(/plan mismatch/);
    await writeFile(join(out, 'plan.json'), saved);
    const raw = JSON.stringify({ ...job, rows: [r] }).replace('"approved":true,"regions"', '"approved":false,"approved":true,"regions"');
    await writeFile(join(root, 'contradictory-protection.json'), raw);
    const duplicateOut = join(root, 'duplicate-protection-work');
    await expect(prepare(join(root, 'contradictory-protection.json'), duplicateOut, { partial: true })).rejects.toThrow(/duplicate-json-key/);
    expect(existsSync(duplicateOut)).toBe(false);
  }, 60_000);

  it('rejects contradictory plan, completion and exact-digest approval bytes', async () => {
    for (const [name, from, replacements] of [
      ['plan.json', '"partial": false', ['"partial": true, "partial": false', String.raw`"partial": true, "p\u0061rtial": false`]],
      ['COMPLETE.json', '"version": 1', ['"version": 0, "version": 1', String.raw`"version": 0, "ver\u0073ion": 1`]],
    ] as const) {
      const path = join(work, name), original = await readFile(path, 'utf8');
      try {
        for (const replacement of replacements) {
          await writeFile(path, original.replace(from, replacement));
          await expect(verify(work)).rejects.toThrow(/noncanonical saved plan|duplicate-json-key/);
        }
      } finally { await writeFile(path, original); }
    }
    const v = await verify(work), a = await review(work, join(root, 'duplicate-approval'), ['A:square'], false, v.reviewDigest);
    const original = await readFile(a.approval, 'utf8');
    for (const key of ['acknowledgeHolds', String.raw`acknowledge\u0048olds`]) {
      const raw = original.replace('"acknowledgeHolds": false', `"acknowledgeHolds": true, "${key}": false`);
      await writeFile(a.approval, raw);
      const out = join(root, 'duplicate-stage');
      await expect(publish(work, a.approval, sha256(raw), out)).rejects.toThrow('duplicate-json-key');
      expect(existsSync(out)).toBe(false);
    }
  }, 30_000);

  it('preserves explicit CSV holds through partial review and selected publication', async () => {
    const row = job.rows[0] as Row;
    const rows = [row, { ...row, id: 'B', approved: false }, { ...row, id: 'C',
      features: [{ ...row.features[0], verified: false }, row.features[1]] }];
    const cells = rows.map(r => [r.id, r.photo, r.sha256, r.title, String(r.approved), ...r.features.map(f => JSON.stringify(f))]);
    const csv = [['id', 'photo', 'sha256', 'title', 'approved', 'feature1', 'feature2'], ...cells]
      .map(c => c.map(v => `"${v.replaceAll('"', '""')}"`).join(',')).join('\n') + '\n';
    await writeFile(join(root, 'held.csv'), csv);
    const { rows: _rows, ...base } = job;
    const manifest = join(root, 'csv-job.json'), out = join(root, 'csv-work');
    await writeFile(manifest, json({ ...base, rowsCsv: 'held.csv', rowsCsvSha256: sha256(csv) }));
    const p = await prepare(manifest, out, { partial: true });
    expect(p).toMatchObject({ ready: 2, holds: 4, sourceDecodes: 1 });
    expect(await readFile(join(out, 'A-square.png'))).toEqual(await readFile(join(work, 'A-square.png')));
    await expect(review(out, join(root, 'csv-no-ack'), ['A:square'], false, p.reviewDigest)).rejects.toThrow(/acknowledgement/);
    await expect(review(out, join(root, 'csv-held'), ['B:square'], true, p.reviewDigest)).rejects.toThrow(/ready target/);
    const a = await review(out, join(root, 'csv-approval'), ['A:square'], true, p.reviewDigest);
    const stage = await publish(out, a.approval, a.approvalDigest, join(root, 'csv-stage'));
    expect(await readdir(stage.client)).toEqual(['A-square.png']);
    await expect(verifyPublished(out, a.approval, a.approvalDigest, stage.published)).resolves.toHaveProperty('files', 1);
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
