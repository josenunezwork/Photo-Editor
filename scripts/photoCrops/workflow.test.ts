import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, writeFile, rm, realpath, link, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { prepare, render, publish, verify, stop, type Job, type Render } from './workflow';
import { framing, selection, hash, json, type Framing, type Selection } from './contract';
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
});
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
});
