import { describe, expect, it, afterAll, beforeAll } from 'vitest';
import { geometry, validMarks, type Size, type Marks, type Box } from './geometry';
import { renderCrop, admit } from './pixels';
import { oraclePixel, planFit, decodedOutput } from '../graphicsPack/render';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { Raster } from '../graphicsPack/decode';
import { descriptionIssue, rectangleInput } from './authoring';
import { framing, selection, type Photo, type Row, hash, json, type Framing, type Selection } from './contract';
import { COPY } from './copy';
import { mkdtemp, mkdir, readFile, writeFile, rm, realpath, link, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { prepare, render, publish, verify, stop, type Job, type Render } from './workflow';

/** Exhaustive integer rectangles use cross products and containment, without the production interval algebra. */
function scalar(s: Size, t: Size, m: Marks): Box | null {
  let found: Box | null = null, area = -1, distance = Infinity;
  const fx = m.focus?.x ?? (Math.min(...m.regions.map(r => r.left)) + Math.max(...m.regions.map(r => r.right))) / 2;
  const fy = m.focus?.y ?? (Math.min(...m.regions.map(r => r.top)) + Math.max(...m.regions.map(r => r.bottom))) / 2;
  for (let w = t.width; w <= s.width; w++) for (let h = t.height; h <= s.height; h++) {
    if (w * t.height !== h * t.width) continue;
    for (let y = 0; y + h <= s.height; y++) for (let x = 0; x + w <= s.width; x++) {
      if (m.regions.some(r => x > r.left - m.margin || y > r.top - m.margin || x + w < r.right + m.margin || y + h < r.bottom + m.margin)) continue;
      if (m.focus && (m.focus.x < x || m.focus.x >= x + w || m.focus.y < y || m.focus.y >= y + h)) continue;
      const d = (x + w / 2 - fx) ** 2 + (y + h / 2 - fy) ** 2;
      if (w * h > area || (w * h === area && d < distance)) { area = w * h; distance = d; found = { left: x, top: y, right: x + w, bottom: y + h }; }
    }
  }
  return found;
}
describe('maximal protected geometry', () => {
  it('agrees with scalar enumeration across odd sizes, reduced ratios, fractions, margins, all edges and last pixels', () => {
    let cases = 0;
    for (let w = 3; w <= 11; w++) for (let h = 3; h <= 11; h++) for (const t of [{ width: 2, height: 2 }, { width: 3, height: 2 }, { width: 2, height: 3 }, { width: 5, height: 3 }]) {
      for (const regions of [[{ left: 0, top: 0, right: w, bottom: h }], [{ left: w - 1, top: h - 1, right: w, bottom: h }],
        [{ left: 0.125, top: 0.375, right: 2.5, bottom: 2.875 }], [{ left: 0, top: 0, right: 1, bottom: 1 }, { left: w - 1, top: h - 1, right: w, bottom: h }]]) {
        for (const margin of [0, 1]) for (const focus of [null, { x: w - 0.001, y: h - 0.001 }, { x: w / 2, y: h / 2 }]) {
          const m = { regions, margin, focus }, g = geometry({ width: w, height: h }, t, m), oracle = scalar({ width: w, height: h }, t, m);
          expect(g.status === 'ready' ? g.crop : null).toEqual(oracle); cases++;
        }
      }
    }
    expect(cases).toBe(7776);
  });
  it('holds invalid rectangles, nonfinite/far-edge focus and unrepresentable coordinates', () => {
    const m = { regions: [{ left: 0, top: 0, right: 10, bottom: 10 }], focus: null, margin: 0 };
    expect(validMarks({ width: 10, height: 10 }, { ...m, focus: { x: 10, y: 3 } })).toBe(false);
    expect(validMarks({ width: 10, height: 10 }, { ...m, margin: NaN })).toBe(false);
    expect(validMarks({ width: 10, height: 10 }, { ...m, regions: [{ left: 0.0001, top: 0, right: 10, bottom: 10 }] })).toBe(false);
  });
});
describe('crop-boundary linear pixels', () => {
  it('matches a full scalar 2D oracle and never samples the colored exterior', () => {
    const width = 17, height = 13, data = new Uint8Array(width * height * 4).fill(255);
    for (let y = 2; y < 11; y++) for (let x = 3; x < 15; x++) { const i = (y * width + x) * 4; data[i] = (x * 37 + y * 23) % 256; data[i + 1] = (x * 19 + y * 41) % 256; data[i + 2] = (x * 67 + y * 11) % 256; }
    const source: Raster = { format: 'png', width, height, data }, box = { left: 3, top: 2, right: 15, bottom: 11 }, t = { name: 'odd', width: 8, height: 6 };
    const output = renderCrop(source, box, t); const pixels = decodedOutput(output.bytes, { id: t.name, ...t, background: 'white' });
    const direct = new Uint8Array(12 * 9 * 4); for (let y = 0; y < 9; y++) direct.set(data.subarray(((y + 2) * width + 3) * 4, ((y + 2) * width + 15) * 4), y * 12 * 4);
    const cropped: Raster = { format: 'png', width: 12, height: 9, data: direct }, plan = planFit(cropped, { id: 'odd', ...t, background: 'white' });
    for (let y = 0; y < t.height; y++) for (let x = 0; x < t.width; x++) oraclePixel(cropped, plan.transform, x, y).forEach((v, c) => expect(Math.abs(v - pixels[(y * t.width + x) * 4 + c]!)).toBeLessThanOrEqual(1));
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (x < 3 || x >= 15 || y < 2 || y >= 11) { const i = (y * width + x) * 4; data[i] = 255; data[i + 1] = 0; data[i + 2] = 255; }
    expect(renderCrop(source, box, t).bytes).toEqual(output.bytes);
    const native = renderCrop(source, box, { name: 'native', width: 12, height: 9 }); expect(decodedOutput(native.bytes, { id: 'native', width: 12, height: 9, background: 'white' })).toEqual(Buffer.from(direct));
    expect(() => renderCrop(source, { ...box, right: 18 }, t)).toThrow();
  });
  it('holds even one unsafe alpha value and retains source bytes', async () => {
    const data = new Uint8Array(4 * 4 * 4).fill(255); data[3] = 254;
    const bytes = Buffer.from(encodeRgba8Png({ width: 4, height: 4, data })), before = Buffer.from(bytes);
    await expect(admit(bytes)).rejects.toThrow('source-alpha-not-opaque'); expect(bytes).toEqual(before);
  });
});

describe('authoring', () => {
const photo: Photo = { id: 'photo-001', name: 'shoe.png', sha256: 'a'.repeat(64), bytes: 100,
  width: 1969, height: 2560, orientation: 1, status: 'admitted', reason: null, preview: 'proof/photo.png' };
const frame = (scope: string, grant = true) => ({ version: 1, kind: 'photo-crop-framing', job: 'bound', photos: [{
  id: photo.id, sourceSha256: photo.sha256, width: photo.width, height: photo.height, orientation: 1,
  regions: [{ left: 1785, top: 2472, right: 1945, bottom: 2536 }], focus: { x: 950, y: 1500 }, margin: 23, grant, scope,
}] });
const row: Row = { id: 'photo-001-01-square', photo: photo.id, target: { name: 'square', width: 600, height: 600 }, status: 'ready', reason: null,
  crop: null, centered: null, file: 'candidate.png', sha256: 'b'.repeat(64), pixels: null, bytes: 10, oracleMaxError: 0 };
const choice = (note: string, decision = 'rejected') => ({ version: 1, kind: 'photo-crop-selection', render: 'bound',
  rows: [{ id: row.id, sha256: row.sha256, decision, fit: true, native: true, note }] });

describe('description trust boundaries', () => {
  it.each(['Shoe\nReflection and mark', 'Shoe\r\nReflection and mark', '  Keep “鞋”\n<script>literal</script>  ', 'x'.repeat(500)])('preserves ordinary descriptions byte for byte: %j', value => {
    expect(descriptionIssue(value, true)).toBeNull();
    expect(framing(frame(value), 'bound', [photo]).photos[0]!.scope).toBe(value);
    expect(selection(choice(value), 'bound', [row]).rows[0]!.note).toBe(value);
  });
  it.each(['x\tlogo', 'x\0logo', 'x\rlogo', 'x\x1blogo', 'x\x7flogo', 'x\x85logo', '\u200b', '\u202elogo', '\ufefflogo'])('refuses controls in grants, drafts and optional notes: %j', value => {
    for (const grant of [true, false]) expect(() => framing(frame(value, grant), 'bound', [photo])).toThrow(`${COPY.scope}: ${COPY.descriptionControls}`);
    for (const decision of ['selected', 'rejected', 'undecided']) expect(() => selection(choice(value, decision), 'bound', [row], true)).toThrow(`${COPY.reason}: ${COPY.descriptionControls}`);
  });
  it.each(['', ' \n\r\n ', '\u0301', '\ufe0f'])('refuses hollow grants/rejections while admitting ungranted drafts: %j', value => {
    expect(() => framing(frame(value), 'bound', [photo])).toThrow(COPY.descriptionRequired);
    expect(() => selection(choice(value), 'bound', [row])).toThrow(COPY.descriptionRequired);
    expect(framing(frame(value, false), 'bound', [photo]).photos[0]!.grant).toBe(false);
  });
  it('retains length, exact binding, explicit authority and region checks', () => {
    expect(() => framing(frame('x'.repeat(501)), 'bound', [photo])).toThrow(COPY.descriptionLength);
    expect(() => framing(frame('Shoe'), 'new-job', [photo])).toThrow('wrong-framing-job');
    expect(() => framing(frame('Shoe'), 'bound', [{ ...photo, sha256: 'c'.repeat(64) }])).toThrow('wrong-or-reordered');
    const hollow = frame('Shoe'); hollow.photos[0]!.regions = [];
    expect(() => framing(hollow, 'bound', [photo])).toThrow('incomplete-crop-grant');
    const malformed = frame('Shoe'); malformed.photos[0]!.regions[0]!.right = 1970;
    expect(() => framing(malformed, 'bound', [photo])).toThrow('invalid-native-protection');
  });
});
describe('atomic native rectangle input', () => {
  const values = { left: '0', top: '0', right: '1969', bottom: '2560' };
  it('accepts zero and both source edges, separately from margin and focus', () => {
    expect(rectangleInput(values, photo)).toEqual({ box: { left: 0, top: 0, right: 1969, bottom: 2560 } });
    expect(rectangleInput({ left: '1785', top: '2472', right: '1945', bottom: '2536' }, photo)).toEqual({ box: { left: 1785, top: 2472, right: 1945, bottom: 2536 } });
  });
  it.each(['', ' ', '-1', '1.5', '1e3', 'Infinity', '0x10', '1\n', '1\t'])('refuses non-integer text without coercion: %j', value => {
    expect(rectangleInput({ ...values, left: value }, photo)).toEqual({ field: 'left', issue: 'coordinateInteger' });
  });
  it('refuses overflow, crossed and empty rectangles', () => {
    expect(rectangleInput({ ...values, right: '1970' }, photo)).toEqual({ field: 'right', issue: 'coordinateBounds' });
    expect(rectangleInput({ ...values, top: '2560' }, photo)).toEqual({ field: 'bottom', issue: 'coordinateOrder' });
    expect(rectangleInput({ ...values, left: '1969' }, photo)).toEqual({ field: 'right', issue: 'coordinateOrder' });
  });
});
});

describe('workflow', () => {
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
});
