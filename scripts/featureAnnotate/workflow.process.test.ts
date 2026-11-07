import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { mkdtemp, realpath, mkdir, readFile, writeFile, rm, readdir, symlink, link } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { literal, json } from '../productFeatures/contract';
import { contract } from './contract';
import { prepare, collect, verify, context, csvRows, type Manifest, type Request } from './workflow';
const fontPath = process.env.PRODUCT_FEATURES_FONT;
describe.skipIf(!fontPath)('bounded offline preparation and collection', () => {
  let root: string, proof: string, req: Request, manifest: Manifest;
  beforeAll(async () => {
    root = await mkdtemp(join(await realpath(tmpdir()), 'feature-annotate-'));
    await mkdir(join(root, 'photos'));
    const pixels = new Uint8Array(257 * 401 * 4).fill(255);
    for (let p = 0; p < pixels.length; p += 4) { pixels[p] = (p / 4) % 256; pixels[p + 1] = Math.floor(p / 1028) % 256; }
    await writeFile(join(root, 'photos/photo.png'), encodeRgba8Png({ width: 257, height: 401, data: pixels }));
    await writeFile(join(root, 'font.ttf'), await readFile(fontPath!));
    await writeFile(join(root, 'rows.csv'), 'id,photo,title,feature1,feature2\nA,photo.png,Test object,Upper detail,Lower detail\n');
    req = { photos: join(root, 'photos'), rows: join(root, 'rows.csv'), font: join(root, 'font.ttf'), fontLicense: 'Supplied QA raster font', designer: 'QA author' };
    proof = join(root, 'proof'); await prepare(req, proof);
    manifest = JSON.parse((await readFile(join(proof, 'manifest.json'))).toString());
  }, 30000);
  afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }); });
  it('validates a complete native handoff while keeping producer approval absent', async () => {
    const ctx = context(manifest), api = contract(literal), d = api.initial(ctx), r = d.rows[0]!;
    r.features[0].region = { left: 10, top: 20, right: 50, bottom: 80 }; r.features[0].anchor = { x: 25, y: 50 };
    r.features[1].region = { left: 130, top: 220, right: 190, bottom: 290 }; r.features[1].anchor = { x: 160, y: 250 };
    for (const f of r.features) { f.numbers = api.numbers(f); f.confirmation = api.fact(ctx, r, f); }
    r.confirmation = api.product(ctx, r); d.attestation = api.author(ctx, d); d.finished = true;
    const draft = join(root, 'draft.json'); await writeFile(draft, json(d));
    const out = join(root, 'collected'); expect((await collect(proof, draft, out)).products).toBe(1);
    expect((await readdir(out)).sort()).toEqual(['COMPLETE.json', 'annotation-receipt.json', 'job.json', 'overlay.html']);
    const job = JSON.parse((await readFile(join(out, 'job.json'))).toString()); expect(job.rows[0].features[1].anchor).toEqual({ x: 160, y: 250 });
    await expect(collect(proof, draft, out)).rejects.toThrow(/exists/);
    const bounds = { left: 0, top: 0, right: 257, bottom: 401 };
    r.heroFrame = { sourceSha256: r.sourceSha256, bounds, numbers: api.boundsNumbers(bounds), confirmation: null };
    r.heroKeepClear = { sourceSha256: r.sourceSha256, regions: [{ id: 'area-1', bounds, numbers: api.boundsNumbers(bounds) }], nextId: 2, confirmation: null };
    r.layoutSelection = 'area-1'; r.confirmation = null; d.attestation = null; d.finished = false;
    await writeFile(draft, json(d)); await expect(collect(proof, draft, join(root, 'unapproved-layout'))).rejects.toThrow();
    expect(await readdir(root)).not.toContain('unapproved-layout');
    r.heroFrame.confirmation = api.scope(ctx, r, 'frame'); r.heroKeepClear.confirmation = api.scope(ctx, r, 'protection');
    r.confirmation = api.product(ctx, r); d.attestation = api.author(ctx, d); d.finished = true; await writeFile(draft, json(d));
    const layoutOut = join(root, 'layout-collected'); await collect(proof, draft, layoutOut);
    const layoutJob = JSON.parse(await readFile(join(layoutOut, 'job.json'), 'utf8'));
    expect(layoutJob.rows[0].heroFrame).toEqual({ sourceSha256: r.sourceSha256, approved: true, bounds });
    expect(layoutJob.rows[0].heroKeepClear).toEqual({ sourceSha256: r.sourceSha256, approved: true, regions: [{ id: 'area-1', bounds }] });
    expect(layoutJob.rows[0].features).toEqual(job.rows[0].features);
    d.rows[0]!.features[0].anchor = null; await writeFile(draft, json(d));
    await expect(collect(proof, draft, join(root, 'forged'))).rejects.toThrow(/anchor/);
    expect(await readdir(root)).not.toContain('forged');
  }, 30000);
  it('regenerates placement and page; refuses tampering even in private records', async () => {
    const mutations: [string, (bytes: Buffer) => Buffer][] = [
      ['manifest.json', b => { const m = JSON.parse(b.toString()); m.items[0].width++; return Buffer.from(json(m)); }],
      ['manifest.json', b => { const m = JSON.parse(b.toString()); m.items[0].placement.translateX++; return Buffer.from(json(m)); }],
      ['manifest.json', b => { const m = JSON.parse(b.toString()); m.implementation = '0'.repeat(64); return Buffer.from(json(m)); }],
      ['manifest.json', b => Buffer.from(b.toString().replace('"version": 1', '"version": 1,"version": 1'))],
      ['index.html', b => Buffer.concat([b, Buffer.from('<script>alert(1)</script>')])],
      ['A.png', b => { const fake = Buffer.from(b); fake[fake.length - 1] ^= 1; return fake; }],
      ['COMPLETE.json', b => { const m = JSON.parse(b.toString()); m.kind = 'approval'; return Buffer.from(json(m)); }],
    ];
    for (const [name, mutate] of mutations) {
      const p = join(proof, name), bytes = await readFile(p);
      try { await writeFile(p, mutate(bytes)); await expect(verify(proof)).rejects.toThrow(); }
      finally { await writeFile(p, bytes); }
    }
    await expect(verify(proof)).resolves.toHaveProperty('products', 1);
  }, 30000);
  it('refuses substituted inputs, unexpected content, links, interruption and reuse', async () => {
    for (const file of [req.font, req.rows, join(req.photos, 'photo.png')]) {
      const bytes = await readFile(file);
      try { await writeFile(file, 'invalid'); await expect(verify(proof)).rejects.toThrow(); }
      finally { await writeFile(file, bytes); }
    }
    await writeFile(join(proof, 'extra.json'), '{}'); await expect(verify(proof)).rejects.toThrow(); await rm(join(proof, 'extra.json'));
    const marker = await readFile(join(proof, 'COMPLETE.json')); await rm(join(proof, 'COMPLETE.json'));
    await expect(verify(proof)).rejects.toThrow(); await writeFile(join(proof, 'COMPLETE.json'), marker);
    await symlink(req.font, join(root, 'font-link.ttf')); await expect(prepare({ ...req, font: join(root, 'font-link.ttf') }, join(root, 'bad-link'))).rejects.toThrow(/symlink/);
    await link(req.font, join(root, 'font-hard.ttf')); await expect(verify(proof)).rejects.toThrow(/unsafe/); await rm(join(root, 'font-hard.ttf'));
    await expect(prepare(req, proof)).rejects.toThrow(/exists/);
    await expect(prepare(req, join(req.photos, 'inside'))).rejects.toThrow(/outside/);
    let calls = 0; const interrupted = join(root, 'interrupted');
    await expect(prepare(req, interrupted, () => { if (++calls === 6) throw new Error('stop'); })).rejects.toThrow('stop');
    await expect(verify(interrupted)).rejects.toThrow();
    await expect(prepare(req, join(root, 'retry'))).resolves.toHaveProperty('products', 1);
  }, 30000);
});
describe('operator CSV admission', () => {
  it('accepts five literal cells and rejects paths, collisions, claims and excess rows', async () => {
    const header = 'id,photo,title,feature1,feature2\n';
    await expect(csvRows(Buffer.from('"id,photo,title,feature1,feature2"\nA,a.jpg,Teapot,Handle,Spout'))).rejects.toThrow();
    expect((await csvRows(Buffer.from(header + 'A,a.jpg,Teapot,Handle,Spout\n')))[0]!.labels).toEqual(['Handle', 'Spout']);
    for (const rows of ['A,../a.jpg,Teapot,Handle,Spout', 'A,https://x/a.jpg,Teapot,Handle,Spout', 'A,a.jpg,<script>,Handle,Spout',
      'A,a.jpg,Teapot,Premium gold,Spout', 'A,a.jpg,Teapot,Handle,Spout\na,b.jpg,Teapot,Handle,Spout',
      'A,a.jpg,Teapot,Handle,Spout\nB,A.jpg,Teapot,Handle,Spout', Array.from({ length: 9 }, (_, i) => `A${i},a${i}.jpg,Teapot,Handle,Spout`).join('\n')]) {
      await expect(csvRows(Buffer.from(header + rows))).rejects.toThrow();
    }
  });
});
