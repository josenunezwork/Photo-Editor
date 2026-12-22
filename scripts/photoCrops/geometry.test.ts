import { describe, expect, it } from 'vitest';
import { geometry, validMarks, type Size, type Marks, type Box } from './geometry';
import { renderCrop } from './pixels';
import { admitPhoto } from './admission';
import { oraclePixel, planFit, decodedOutput } from '../graphicsPack/render';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { embedPngIccProfile } from '@/lib/export/metadata';
import { buildMatrixTrcIccProfile, srgbIccProfile } from '@/lib/export/srgbProfile';
import { MAX_EMBEDDED_ICC_PROFILE_BYTES } from '@/lib/image/documentColorSettings';
import { crc32, type Raster } from '../graphicsPack/decode';
import { descriptionIssue, rectangleInput } from './authoring';
import { framing, parse, selection, type Photo, type Row } from './contract';
import { COPY } from './copy';
import { deflateSync } from 'node:zlib';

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
    expect(await admitPhoto(bytes)).toMatchObject({ ok: false, reason: expect.stringContaining('source-alpha-not-opaque') }); expect(bytes).toEqual(before);
  });
});
describe('colour profiles', () => {
  const data = new Uint8Array(4 * 4 * 4).fill(255); for (let i = 0; i < data.length; i += 4) { data[i] = 200; data[i + 1] = i; data[i + 2] = 30; }
  const plain = encodeRgba8Png({ width: 4, height: 4, data });
  const tagged = async (profile: Uint8Array) => admitPhoto(Buffer.from(await embedPngIccProfile(plain, profile, 'Source ICC')));
  it('takes sRGB as it is and converts another profile instead of reading it as sRGB', async () => {
    const srgb = await tagged(srgbIccProfile()); if (!srgb.ok) throw new Error(srgb.reason);
    expect(Buffer.from(srgb.raster.data)).toEqual(Buffer.from(data));
    const gamma = (x: number): number => Math.max(0, x) ** 2.2;
    const wide = await tagged(buildMatrixTrcIccProfile({ description: 'Wide test', red: [0.6097, 0.3111, 0.0195], green: [0.2053, 0.6257, 0.0609], blue: [0.1492, 0.0632, 0.7446], toLinear: gamma }));
    if (!wide.ok) throw new Error(wide.reason);
    expect(wide.colorProfile).toBe('Wide test'); expect(wide.raster.data[0]).toBeGreaterThan(210);
  });
  it('holds a truncated or oversized profile', async () => {
    const huge = new Uint8Array(MAX_EMBEDDED_ICC_PROFILE_BYTES + 1); huge.set(srgbIccProfile());
    for (const profile of [srgbIccProfile().slice(0, 60), huge]) {
      expect(await tagged(profile)).toMatchObject({ ok: false, reason: expect.stringContaining('colour-profile-unreadable') });
    }
  });
});
describe('hostile files', () => {
  const chunk = (type: string, body: Buffer): Buffer => { const out = Buffer.alloc(12 + body.length); out.writeUInt32BE(body.length); out.write(type, 4, 'latin1');
    body.copy(out, 8); out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length); return out; };
  const header = (side: number, interlace: number): Buffer => { const b = Buffer.alloc(13); b.writeUInt32BE(side); b.writeUInt32BE(side, 4); b.set([8, 2, 0, 0, interlace], 8); return chunk('IHDR', b); };
  const png = (inflated: number, ...headers: Buffer[]): Buffer => Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), ...headers, chunk('IDAT', deflateSync(Buffer.alloc(inflated))), chunk('IEND', Buffer.alloc(0))]);
  it('holds a PNG whose later header or interlaced data asks for more than its first header says', async () => {
    expect(await admitPhoto(png(207, header(8, 1)))).toMatchObject({ ok: true });
    for (const bytes of [png(1 << 20, header(8, 1)), png(64 * 193, header(8, 0), header(64, 0))]) {
      expect(await admitPhoto(bytes)).toMatchObject({ ok: false, reason: expect.stringContaining('photo-unreadable') });
    }
  });
  it('reads back the JSON of a full 512-photo job and still refuses repeated keys', () => {
    const rows = Array.from({ length: 2048 }, (_, i) => ({ id: String(i), crop: { left: 0, top: 0, right: i, bottom: i }, note: 'a "quoted": {brace}' }));
    expect(parse(Buffer.from(JSON.stringify(rows)))).toEqual(rows);
    expect(() => parse(Buffer.from('{"a":{"b":1},"\\u0061":2}'))).toThrow('duplicate-json-key');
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
