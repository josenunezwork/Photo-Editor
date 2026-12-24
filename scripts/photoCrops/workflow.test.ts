import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, writeFile, rm, realpath, link, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { prepare, render, publish, verify, stop, type Job, type Render } from './workflow';
import { framing, selection, hash, json, type Framing, type Selection } from './contract';
// The tool's own source digest and page script cannot change while this file runs. Each step reads hundreds of files for
// them again, which took most of the time here and passed the hook's limit on a busy machine: read them once.
vi.mock('./io', async original => { const io = await original<typeof import('./io')>(); let once: Promise<string> | undefined;
  return { ...io, implementation: () => once ??= io.implementation() }; });
vi.mock('./presentation', async original => { const page = await original<typeof import('./presentation')>(); let once: Promise<string> | undefined;
  return { ...page, script: () => once ??= page.script() }; });
let root: string, job: Job, result: Render, frames: Framing, choices: Selection;
const ts = [{ name: 'landscape', width: 12, height: 8 }, { name: 'square', width: 10, height: 10 }];
const read = async <T>(name: string): Promise<T> => JSON.parse(await readFile(join(root, name), 'utf8')) as T;
beforeAll(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), 'photo-crops-test-')); await mkdir(join(root, 'input'));
  const data = new Uint8Array(30 * 20 * 4); for (let i = 0; i < data.length; i += 4) { data[i] = (i * 13) % 256; data[i + 1] = (i * 17) % 256; data[i + 2] = (i * 19) % 256; data[i + 3] = 255; }
  await writeFile(join(root, 'input/photo.png'), encodeRgba8Png({ width: 30, height: 20, data }));
  data[3] = 0; await writeFile(join(root, 'input/unsafe.png'), encodeRgba8Png({ width: 30, height: 20, data }));
  expect((await prepare(join(root, 'input'), ts, join(root, 'job'))).admitted).toBe(1); job = await read<Job>('job/plan.json');
  frames = { version: 1, kind: 'photo-crop-framing', job: hash(job), photos: job.photos.map(p => ({ id: p.id, sourceSha256: p.sha256,
    width: p.width, height: p.height, orientation: 1, regions: p.status === 'admitted' ? [{ left: 1, top: 1, right: 29, bottom: 19 }] : [],
    focus: null, margin: 0, grant: p.status === 'admitted', scope: 'Synthetic test subject' })) };
  await writeFile(join(root, 'framing.json'), json(frames));
}, 30_000);
afterAll(async () => { await rm(root, { recursive: true, force: true }); });
describe.sequential('checked ordinary workflow', () => {
  it('verifies prepare, renders once per photo with ready siblings, seals only selected bytes and exact ZIP', async () => {
    expect((await verify(join(root, 'job'))).status).toBe(2);
    const response = await render(join(root, 'job'), join(root, 'framing.json'), join(root, 'render'));
    expect(response).toMatchObject({ status: 2, planned: 4, ready: 1, decodeCount: 2, renderCount: 2 }); result = await read<Render>('render/plan.json');
    choices = { version: 1, kind: 'photo-crop-selection', render: hash(result), rows: result.rows.map(r => ({ id: r.id, sha256: r.sha256,
      decision: r.status === 'ready' ? 'selected' : 'held', fit: r.status === 'ready', native: r.status === 'ready', note: 'Synthetic pipeline test; not customer approval' })) };
    await writeFile(join(root, 'selection.json'), json(choices));
    expect((await publish(join(root, 'render'), join(root, 'selection.json'), join(root, 'delivery'))).selected).toBe(1);
    expect((await verify(join(root, 'delivery'))).selected).toBe(1);
    const zipped = unzipSync(await readFile(join(root, 'delivery/delivery.zip'))); expect(Object.keys(zipped)).toEqual([`${result.rows[0]!.id}.png`]);
    expect(Buffer.from(Object.values(zipped)[0]!)).toEqual(await readFile(join(root, 'render', result.rows[0]!.file!)));
  });
  it('refuses stale/cross-photo/reordered/incomplete/wildcard/unknown framing and selections', () => {
    for (const change of [(v: Framing) => { v.job = 'a'.repeat(64); }, (v: Framing) => { v.photos.reverse(); },
      (v: Framing) => { v.photos[0]!.sourceSha256 = 'b'.repeat(64); }, (v: Framing) => { v.photos.pop(); },
      (v: Framing) => { v.photos[0]!.id = '*'; }, (v: Framing) => { v.photos[0]!.orientation = 2 as 1; }]) {
      const v = structuredClone(frames); change(v); expect(() => framing(v, hash(job), job.photos)).toThrow();
    }
    for (const change of [(v: Selection) => { v.rows.reverse(); }, (v: Selection) => { v.rows[0]!.decision = 'undecided'; },
      (v: Selection) => { v.rows[1]!.decision = 'selected'; }, (v: Selection) => { v.rows[0]!.native = false; },
      (v: Selection) => { v.rows[0]!.sha256 = 'a'.repeat(64); }, (v: Selection) => { v.rows.pop(); },
      (v: Selection) => { v.render = '*'; }, (v: Selection) => { v.rows[0]!.decision = 'rejected'; v.rows[0]!.note = ''; }]) {
      const v = structuredClone(choices); change(v); expect(() => selection(v, hash(result), result.rows)).toThrow();
    }
    expect(() => framing({ ...frames, retouch: true }, hash(job), job.photos)).toThrow();
  });
  it('keeps absent photo grants held and refuses an empty selected subset', async () => {
    const f = structuredClone(frames); f.photos[0]!.grant = false; await writeFile(join(root, 'no-grant.json'), json(f));
    expect((await render(join(root, 'job'), join(root, 'no-grant.json'), join(root, 'no-grant'))).ready).toBe(0);
    const s = structuredClone(choices); s.rows[0]!.decision = 'rejected'; await writeFile(join(root, 'rejected.json'), json(s));
    await expect(publish(join(root, 'render'), join(root, 'rejected.json'), join(root, 'empty'))).rejects.toThrow('no-selected-files');
  });
  it('refuses output tampering, incomplete state and explicit Stop', async () => {
    const path = join(root, 'render', result.rows[0]!.file!), bytes = await readFile(path); const changed = Buffer.from(bytes); changed[50] = changed[50]! ^ 1;
    await writeFile(path, changed); await expect(verify(join(root, 'render'))).rejects.toThrow('digest'); await writeFile(path, bytes);
    await mkdir(join(root, 'incomplete')); await expect(verify(join(root, 'incomplete'))).rejects.toThrow();
    await stop(join(root, 'no-grant')); await expect(verify(join(root, 'no-grant'))).rejects.toThrow('job-stopped');
    await expect(render(join(root, 'job'), join(root, 'framing.json'), join(root, 'input/child'))).rejects.toThrow('outside');
    await expect(prepare(join(root, 'input'), ts, join(root, 'job'))).rejects.toThrow();
  });
  it('refuses linked or changed originals without rewriting them', async () => {
    await mkdir(join(root, 'linked')); await link(join(root, 'input/photo.png'), join(root, 'linked/photo.png'));
    await expect(prepare(join(root, 'linked'), ts, join(root, 'hardlink-job'))).rejects.toThrow(); await rm(join(root, 'linked/photo.png'));
    await symlink(join(root, 'input/photo.png'), join(root, 'linked/photo.png')); await expect(prepare(join(root, 'linked'), ts, join(root, 'symlink-job'))).rejects.toThrow();
    const source = join(root, 'input/photo.png'), bytes = await readFile(source); await writeFile(source, bytes);
    await expect(verify(join(root, 'job'))).rejects.toThrow('snapshot'); expect(await readFile(source)).toEqual(bytes);
  });
  it('crops from a supplied mask with no person, and holds a photo whose mask is for another size', async () => {
    const paint = (width: number, height: number, inside: (x: number, y: number) => boolean) => { const data = new Uint8Array(width * height * 4).fill(255);
      for (let i = 0; i < width * height; i++) if (!inside(i % width, Math.floor(i / width))) data.fill(0, i * 4, i * 4 + 3); return encodeRgba8Png({ width, height, data }); };
    for (const folder of ['shop', 'masks']) await mkdir(join(root, folder));
    for (const name of ['left+mug@2x.png', 'other.png', 'unmarked.png']) await writeFile(join(root, 'shop', name), paint(300, 200, () => true));
    await writeFile(join(root, 'masks/left_mug_2x.png'), paint(300, 200, (x, y) => x >= 20 && x < 90 && y >= 60 && y < 140));
    // Another photo's mask, although a Mac opens it as unmarked.png.
    await writeFile(join(root, 'masks/Unmarked.png'), paint(300, 200, x => x < 50));
    await writeFile(join(root, 'masks/other.png'), paint(200, 200, x => x < 50));
    const prepared = await prepare(join(root, 'shop'), [{ name: 'square', width: 100, height: 100 }], join(root, 'masked'), undefined, { maskDir: join(root, 'masks'), boxesPath: null });
    expect(prepared.status).toBe(2); expect(prepared.results.map(r => r.verdict)).toEqual(['pass', 'held', 'look']);
    expect(prepared.results[1]!.reason).toContain('mask-size-mismatch');
    expect(await render(join(root, 'masked'), null, join(root, 'masked-render'))).toMatchObject({ planned: 3, ready: 1 });
    const rows = (await read<Render>('masked-render/plan.json')).rows; expect(rows[0]!.crop).toEqual({ left: 0, top: 0, right: 200, bottom: 200 });
    // The mask misses an item that the crop's new right edge slices at x = 200.
    const verdict = async () => (await read<{ photos: { verdict: string; reason: string | null }[] }>('masked-render/report.json')).photos[0]!;
    expect(await verdict()).toMatchObject({ verdict: 'pass', reason: null });
    await writeFile(join(root, 'shop/left+mug@2x.png'), paint(300, 200, (x, y) => x < 180 || x > 220 || y < 80 || y > 120));
    await prepare(join(root, 'shop'), [{ name: 'square', width: 100, height: 100 }], join(root, 'sliced'), undefined, { maskDir: join(root, 'masks'), boxesPath: null });
    expect((await render(join(root, 'sliced'), null, join(root, 'sliced-render'))).results[0]).toMatchObject({ verdict: 'look', reason: expect.stringContaining('crop-cuts-through-something: square') });
    await writeFile(join(root, 'masks/left_mug_2x.png'), paint(300, 200, x => x > 200));
    await expect(render(join(root, 'sliced'), null, join(root, 'stale-mask'))).rejects.toThrow('supplied-marks-changed');
  });
});
