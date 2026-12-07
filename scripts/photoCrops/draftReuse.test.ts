import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, writeFile, rm, realpath, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { prepare, render, verify, type Job, type Render } from './workflow';
import { hash, json, sha256, selection, type Framing } from './contract';
import { Pass } from './io';
import { readHistorical, seedDraft } from './draftReuse';
// implementation() re-hashes the producer's whole import graph on every call (about a second each, many calls here).
// The sources do not change during this file, so compute it once; everything else in ./io stays real.
vi.mock('./io', async importOriginal => {
  const actual = await importOriginal<typeof import('./io')>(); let once: Promise<string> | null = null;
  return { ...actual, implementation: () => (once ??= actual.implementation()) };
});
let root: string, job: Job, historical: Awaited<ReturnType<typeof readHistorical>>, frames: Framing;
const ts = [{ name: 'square', width: 10, height: 10 }];
const read = async <T>(name: string): Promise<T> => JSON.parse(await readFile(join(root, name), 'utf8')) as T;
const request = () => ({ renderPath: join(root, 'render'), framingPath: join(root, 'framing.json') });
async function historicalRead() { const pass = new Pass(); try { return await readHistorical(request(), pass); } finally { pass.close(); } }
async function reseal(folder: string) {
  const marker = await read<{ plan: string; files: { file: string; bytes: number; sha256: string }[] }>(folder + '/COMPLETE.json');
  marker.plan = hash(await read(folder + '/plan.json'));
  for (const f of marker.files) { const b = await readFile(join(root, folder, f.file)); f.bytes = b.length; f.sha256 = sha256(b); }
  await writeFile(join(root, folder, 'COMPLETE.json'), json(marker));
}
beforeAll(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), 'crop-draft-')); await mkdir(join(root, 'input'));
  const data = new Uint8Array(30 * 20 * 4).fill(255); data[0] = 0;
  await writeFile(join(root, 'input/a.png'), encodeRgba8Png({ width: 30, height: 20, data })); data[1] = 0;
  await writeFile(join(root, 'input/b.png'), encodeRgba8Png({ width: 30, height: 20, data }));
  await prepare(join(root, 'input'), ts, join(root, 'job')); job = await read<Job>('job/plan.json');
  frames = { version: 1, kind: 'photo-crop-framing', job: hash(job), photos: job.photos.map(p => ({ id: p.id, sourceSha256: p.sha256,
    width: p.width, height: p.height, orientation: 1, regions: [{ left: 5.125, top: 3, right: 20, bottom: 17 }],
    focus: { x: 10.123, y: 9 }, margin: 1, grant: true, scope: '  Test supplied words\r\n<script>inert</script>  ' })) };
  await writeFile(join(root, 'framing.json'), json(frames)); await render(join(root, 'job'), join(root, 'framing.json'), join(root, 'render'));
  historical = await historicalRead();
});
afterAll(async () => { await rm(root, { recursive: true, force: true }); });
describe.sequential('historical drafts carry geometry without authority', () => {
  it('creates a new bound job, all held until fresh grants; still holds impossible aspects', async () => {
    await prepare(join(root, 'input'), [...ts, { name: 'strip', width: 20, height: 2 }], join(root, 'new'), request());
    const fresh = await read<Job>('new/plan.json'); expect(fresh.version).toBe(2); expect(hash(fresh)).not.toBe(hash(job));
    expect(fresh.draft!.rows.map(r => r.frame)).toEqual(frames.photos.map(f => ({ ...f, grant: false })));
    expect((await verify(join(root, 'new'))).status).toBe(0);
    for (const draft of [null, false, 0, '']) {
      await writeFile(join(root, 'new/plan.json'), json({ ...fresh, draft })); await reseal('new');
      await expect(verify(join(root, 'new'))).rejects.toThrow();
    }
    await writeFile(join(root, 'new/plan.json'), json(fresh)); await reseal('new');
    const f: Framing = { ...frames, job: hash(fresh), photos: fresh.draft!.rows.map(r => r.frame!) };
    await writeFile(join(root, 'fresh.json'), json(f));
    expect((await render(join(root, 'new'), join(root, 'fresh.json'), join(root, 'held'))).ready).toBe(0);
    f.photos.forEach(v => { v.grant = true; }); await writeFile(join(root, 'granted.json'), json(f));
    expect((await render(join(root, 'new'), join(root, 'granted.json'), join(root, 'ready'))).ready).toBe(2);
    const r = await read<Render>('ready/plan.json');
    const pass = new Pass();
    try { await expect(readHistorical({ renderPath: join(root, 'ready'), framingPath: join(root, 'granted.json') }, pass)).rejects.toThrow(); } finally { pass.close(); }
    expect(() => selection({ version: 1, kind: 'photo-crop-selection', render: hash(historical.render), rows: [] }, hash(r), r.rows)).toThrow('selection-render');
    await expect(render(join(root, 'new'), join(root, 'framing.json'), join(root, 'old-return'))).rejects.toThrow('wrong-framing-job');
  });
  it('matches reordered renamed copies by full bytes and leaves new/changed/held/ambiguous rows empty', async () => {
    await mkdir(join(root, 'reordered'));
    await copyFile(join(root, 'input/b.png'), join(root, 'reordered/first.png')); await copyFile(join(root, 'input/a.png'), join(root, 'reordered/last.png'));
    await writeFile(join(root, 'reordered/new.txt'), 'held');
    await prepare(join(root, 'reordered'), ts, join(root, 'reordered-job'), request());
    const j = await read<Job>('reordered-job/plan.json');
    expect(j.draft!.rows[0]!.frame!.sourceSha256).toBe(job.photos[1]!.sha256);
    expect(j.draft!.rows[1]!.frame!.sourceSha256).toBe(job.photos[0]!.sha256);
    expect(j.draft!.rows[2]).toMatchObject({ reason: 'current-source-held', frame: null });
    for (const edit of [(p: Job['photos'][number]) => { p.sha256 = 'a'.repeat(64); }, (p: Job['photos'][number]) => { p.width--; }, (p: Job['photos'][number]) => { p.orientation = 2 as 1; }, (p: Job['photos'][number]) => { p.status = 'held'; }]) {
      const photos = structuredClone(job.photos); edit(photos[0]!); expect(seedDraft(historical, photos).rows[0]!.frame).toBeNull();
    }
    const dup = [...job.photos, { ...job.photos[0]!, id: 'photo-003' }];
    expect(seedDraft(historical, dup).rows.filter(r => r.reason === 'duplicate-current-source')).toHaveLength(2);
    const old = structuredClone(historical); old.job.photos.push({ ...old.job.photos[0]!, id: 'photo-003' });
    old.framing.photos.push({ ...old.framing.photos[0]!, regions: [{ left: 0, top: 0, right: 1, bottom: 1 }] });
    expect(seedDraft(old, job.photos).rows[0]).toMatchObject({ reason: 'duplicate-prior-source', frame: null });
  });
  it('accepts old producer identity as historical data, never rewrites it to the current producer', async () => {
    const j = await read<Job>('job/plan.json'), r = await read<Render>('render/plan.json');
    const f = structuredClone(frames); j.implementation = '1'.repeat(64); f.job = hash(j);
    await writeFile(join(root, 'framing.json'), json(f)); r.job = hash(j); r.implementation = j.implementation; r.framing = f; r.framingSha256 = sha256(json(f));
    await writeFile(join(root, 'job/plan.json'), json(j)); await reseal('job'); await writeFile(join(root, 'render/plan.json'), json(r)); await reseal('render');
    const old = await historicalRead(); expect(seedDraft(old, job.photos).priorImplementation).toBe('1'.repeat(64));
    await expect(verify(join(root, 'job'))).rejects.toThrow('implementation-changed');
    await expect(verify(join(root, 'new'))).rejects.toThrow('draft-provenance');
  });
  it('refuses missing files, bad checksum, unknown schemas and mismatched framing without output creation', async () => {
    const review = join(root, 'render/review.html'), bytes = await readFile(review);
    await writeFile(review, 'changed'); await expect(historicalRead()).rejects.toThrow('digest'); await writeFile(review, bytes);
    await rm(review); await expect(historicalRead()).rejects.toThrow('missing-output'); await writeFile(review, bytes);
    const fp = join(root, 'framing.json'), f = await readFile(fp); await writeFile(fp, '{}'); await expect(historicalRead()).rejects.toThrow('framing-digest'); await writeFile(fp, f);
    const r = await read<Render>('render/plan.json'); await writeFile(join(root, 'render/plan.json'), json({ ...r, version: 99 })); await reseal('render');
    await expect(historicalRead()).rejects.toThrow('unsupported-historical-render-schema');
    await writeFile(join(root, 'render/plan.json'), json(r)); await reseal('render');
    const source = join(root, 'input/a.png'), b = await readFile(source); await rm(source);
    await expect(historicalRead()).rejects.toThrow('historical-source-snapshot'); await writeFile(source, b);
    await expect(verify(join(root, 'new'))).rejects.toThrow('snapshot');
  });
});
