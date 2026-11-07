import { describe, expect, it } from 'vitest';
import { parseJob, parseRow, type Row } from './contract';
import { cropFor, design, markerFor, crosses } from './design';
import { heroFrameProof } from './render';
const row: Row = { id: 'A', photo: 'photo.jpg', sha256: 'a'.repeat(64), title: 'Low-top shoe', approved: true,
  features: [{ label: 'Round eyelets', verified: true, anchor: { x: 500, y: 500 }, region: { left: 400, top: 400, right: 600, bottom: 600 } },
    { label: 'Heel panel', verified: true, anchor: { x: 1200, y: 1100 }, region: { left: 1100, top: 1000, right: 1300, bottom: 1200 } }] };
const job = { version: 1, photoRoot: '/photos', font: { path: '/font.ttf', sha256: 'a'.repeat(64), licensed: true, license: 'local raster use' },
  designer: { name: 'Designer', attestation: 'literal-visible-features-only', approved: true }, typography: 'editorial-v1', rows: [row] };
describe('closed approved feature geometry', () => {
  it('preserves exact literals and disjoint source regions', () => {
    expect(parseJob(job).rows).toEqual([row]); expect(parseRow(row, 2000, 2000)).toEqual(row);
  });
  it.each([
    (r: Row) => { r.features[0].anchor.x = 2001; },
    (r: Row) => { r.features[0].region.left = -1; },
    (r: Row) => { r.features[1] = structuredClone(r.features[0]); },
    (r: Row) => { r.features[0].label = 'Certified diamond'; },
    (r: Row) => { Object.assign(r.features[0], { verified: false }); },
    (r: Row) => { Object.assign(r, { approved: false }); },
    (r: Row) => { r.features[0].region.right = 410; },
    (r: Row) => { Object.assign(r.features[0], { hiddenClaim: 'new' }); },
  ])('holds invalid source instructions without rewriting them', mutate => {
    const r = structuredClone(row); mutate(r); expect(() => parseRow(r, 2000, 2000)).toThrow();
  });
  it('refuses traversal, collision, unknown sizes and extra job authority', () => {
    expect(() => parseJob({ ...job, targets: [{ width: 240, height: 180 }] })).toThrow();
    expect(() => parseJob({ ...job, rows: [row, { ...row, id: 'a' }] })).toThrow();
    expect(() => parseJob({ ...job, rows: [{ ...row, photo: '../source.jpg' }] })).toThrow();
    expect(() => parseJob({ ...job, provider: 'remote' })).toThrow();
    for (const authority of ['path', 'crop', 'trim', 'threshold', 'background', 'provider', 'script']) {
      expect(() => parseJob({ ...job, rows: [{ ...row, [authority]: 'inferred' }] })).toThrow();
    }
  });
  it('keeps all evidence inside two source-anchored non-upscaled crops in both layouts', () => {
    for (const target of ['landscape', 'square'] as const) {
      const d = design(target);
      for (const [i, f] of row.features.entries()) {
        const c = cropFor(f, 2000, 2000, d.details[i]!);
        expect(c.bounds.left).toBeLessThanOrEqual(f.region.left); expect(c.bounds.top).toBeLessThanOrEqual(f.region.top);
        expect(c.bounds.right).toBeGreaterThanOrEqual(f.region.right); expect(c.bounds.bottom).toBeGreaterThanOrEqual(f.region.bottom);
        expect(c.scale).toBeLessThanOrEqual(1);
        expect(c.bounds.left * c.scale + c.originalToOutput.translateX).toBe(c.output.x);
        expect(c.bounds.top * c.scale + c.originalToOutput.translateY).toBe(c.output.y);
      }
    }
  });
  it('holds impossible crop sources and prevents crossing leaders', () => {
    expect(() => cropFor(row.features[0], 400, 400, design('square').details[0]!)).toThrow();
    expect(crosses({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 })).toBe(true);
    const a = markerFor(row.features[0], { scale: 0.4, translateX: 0, translateY: 0 }, 25, { x: 0, y: 0, width: 800, height: 800 });
    const b = markerFor(row.features[1], { scale: 0.4, translateX: 0, translateY: 0 }, 25, { x: 0, y: 0, width: 800, height: 800 }, a);
    expect(crosses(...a.leader, ...b.leader)).toBe(false);
  });
});

describe('explicit original-coordinate hero framing', () => {
  const framed = (): Row => ({ ...structuredClone(row), heroFrame: { sourceSha256: row.sha256, approved: true,
    bounds: { left: 100, top: 300, right: 1800, bottom: 1800 } } });
  it('admits a source-bound frame while retaining the original feature coordinates', () => {
    const r = framed();
    expect(parseJob({ ...job, rows: [r] }).rows).toEqual([r]);
    expect(parseRow(r, 2000, 2000).features).toEqual(row.features);
  });
  it.each([
    { bounds: [0, 0, 2000, 2000] }, { bounds: null },
    { bounds: { left: 0, top: 0, right: 2000 } },
    { bounds: { left: -1, top: 0, right: 2000, bottom: 2000 } },
    { bounds: { left: 0, top: 0, right: 2001, bottom: 2000 } },
    { bounds: { left: 0, top: 0, right: 2000, bottom: 2001 } },
    { bounds: { left: 0, top: 0, right: 0, bottom: 2000 } },
    { bounds: { left: 2000, top: 0, right: 0, bottom: 2000 } },
    { bounds: { left: 0, top: 2000, right: 2000, bottom: 2000 } },
    { bounds: { left: 0.1, top: 0, right: 2000, bottom: 2000 } },
    { bounds: { left: NaN, top: 0, right: Infinity, bottom: 2000 } },
    { bounds: { left: 0, top: 0, right: Number.MAX_SAFE_INTEGER + 1, bottom: 2000 } },
    { bounds: { left: 0, top: 401, right: 2000, bottom: 2000 } },
    { bounds: { left: 0, top: 501, right: 2000, bottom: 2000 } },
    { approved: false }, { sourceSha256: 'b'.repeat(64) }, { sourceSha256: 'A'.repeat(64) },
    { threshold: 254 }, { path: '/foreign/photo.jpg' }, { background: 'near-white' },
  ])('holds malformed, unsafe, unapproved, mismatched or evidence-cutting frames: %j', patch => {
    const r = framed(); Object.assign(r.heroFrame!, patch);
    expect(() => parseRow(r, 2000, 2000)).toThrow();
  });
  it.each([null, false, {}, [], undefined])('holds a present invalid frame rather than treating it as absent: %j', heroFrame => {
    expect(() => parseRow({ ...row, heroFrame }, 2000, 2000)).toThrow();
  });
  it('checks every discarded pixel on all four sides, including a single 254 or nonopaque pixel', () => {
    const r = parseRow(framed(), 2000, 2000), data = new Uint8Array(2000 * 2000 * 4).fill(255);
    const source = { format: 'png' as const, width: 2000, height: 2000, data };
    const retained = (600 * 2000 + 700) * 4; data[retained] = 0;
    expect(heroFrameProof(r, source)).toMatchObject({ discardedPixels: 1_450_000, discardedRgba: [255, 255, 255, 255] });
    for (const [x, y] of [[0, 600], [700, 0], [1999, 600], [700, 1999], [99, 600], [700, 299], [1800, 600], [700, 1800]]) {
      for (let channel = 0; channel < 4; channel++) {
        const p = (y! * 2000 + x!) * 4 + channel; data[p] = 254;
        expect(() => heroFrameProof(r, source)).toThrow(/not exactly opaque RGB white/); data[p] = 255;
      }
    }
    expect(heroFrameProof(row, source)).toBeUndefined();
    expect(data[retained]).toBe(0);
  });
});
