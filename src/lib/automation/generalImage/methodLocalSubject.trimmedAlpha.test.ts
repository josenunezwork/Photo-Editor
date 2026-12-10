import { describe, expect, it } from 'vitest';
import { measureSourceEdgeContacts } from '@/lib/marketplace/qualification';
import { deriveClassicalSubject, deriveLocalSubjectEvidence, localMethodWorkingSource, sourceHasTransparentExterior } from './methodLocalSubject';

/** A rounded box at full alpha whose outline sits `left/top/right/bottom` px inside the frame; `outside` alpha elsewhere. */
function trimmedProduct(width: number, height: number, radius: number,
  inset: { left?: number; top?: number; right?: number; bottom?: number } = {}, outside = 0) {
  const { left = 0, top = 0, right = 0, bottom = 0 } = inset;
  const x0 = left, x1 = width - 1 - right, y0 = top, y1 = height - 1 - bottom;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const dx = Math.max(x0 + radius - x, 0, x - (x1 - radius)), dy = Math.max(y0 + radius - y, 0, y - (y1 - radius));
    const isIn = x >= x0 && x <= x1 && y >= y0 && y <= y1 && dx * dx + dy * dy <= radius * radius;
    rgba.set([90, 110, 130, isIn ? 255 : outside], (y * width + x) * 4);
  }
  return { width, height, rgba };
}

function workingEdges(source: { width: number; height: number; rgba: Uint8Array }) {
  const working = localMethodWorkingSource(source);
  return measureSourceEdgeContacts(Uint8Array.from({ length: working.width * working.height }, (_, i) => working.data[i * 4 + 3]!), working);
}

describe('deriveClassicalSubject on a cut-out trimmed to its own outline', () => {
  it('admits a flat-sided cut-out whose matte touches all four frame edges, with the source alpha and a trimmed mark', () => {
    const source = trimmedProduct(400, 600, 80);
    expect(sourceHasTransparentExterior(source.rgba)).toBe(true);
    const edges = workingEdges(source);
    expect(Math.min(edges.top, edges.bottom, edges.left, edges.right)).toBeGreaterThan(0.2);
    const classical = deriveClassicalSubject(source);
    expect(classical.evidence.reason).toBeNull();
    expect(classical.evidence.route).toBe('source-alpha');
    expect(classical.evidence.confidence).toBe(1);
    expect(classical.evidence.trimmedCutout).toBe(true);
    // The measured contact is still reported; only its refusal is skipped.
    expect(classical.evidence.borderContact).toBeGreaterThan(0.2);
    expect(classical.evidence.alpha?.every((value, i) => value === source.rgba[i * 4 + 3])).toBe(true);
  });

  it('admits the trimmed cut-out on an anchor-flush Look too, still marked trimmed', () => {
    const classical = deriveClassicalSubject(trimmedProduct(400, 600, 80), true);
    expect(classical.evidence).toMatchObject({ reason: null, route: 'source-alpha', trimmedCutout: true });
  });

  it('keeps refusing a cut-out the camera cut on one edge (contact below the border ceiling)', () => {
    // Clear on left, right and top; the product runs off the bottom edge only.
    const source = trimmedProduct(400, 600, 30, { left: 60, right: 60, top: 60 });
    const edges = workingEdges(source);
    expect([edges.left, edges.right, edges.top]).toEqual([0, 0, 0]);
    expect(edges.bottom).toBeGreaterThan(0.025);
    const classical = deriveClassicalSubject(source);
    expect(classical.evidence.reason).toBe('cropped-at-source-frame');
    expect(classical.evidence.trimmedCutout).toBeUndefined();
  });

  it('keeps refusing a cut-out touching two edges', () => {
    const classical = deriveClassicalSubject(trimmedProduct(400, 600, 30, { left: 40, top: 40 }));
    expect(classical.evidence.reason).toMatch(/cropped-at-source-frame|touches .* of the frame border/);
    expect(classical.evidence.trimmedCutout).toBeUndefined();
  });

  it('keeps refusing an opaque full-bleed photo', () => {
    const opaque = trimmedProduct(300, 300, 0, {}, 255);
    for (let i = 0; i < opaque.rgba.length; i += 4) opaque.rgba[i] = (i >> 2) % 300 < 150 ? 40 : 200;
    const classical = deriveClassicalSubject(opaque);
    expect(classical.hasAlpha).toBe(false);
    expect(classical.evidence.reason).not.toBeNull();
    expect(classical.evidence.trimmedCutout).toBeUndefined();
  });

  it('keeps refusing sham alpha: a full-frame matte with under 1% clear pixels', () => {
    const sham = trimmedProduct(400, 600, 12);
    expect(sourceHasTransparentExterior(sham.rgba)).toBe(false);
    const classical = deriveClassicalSubject(sham);
    expect(classical.hasAlpha).toBe(true);
    expect(classical.evidence.reason).toMatch(/^mask covers/);
    expect(classical.evidence.trimmedCutout).toBeUndefined();
  });

  it('keeps the minimum-coverage refusal for a trimmed speck', () => {
    // A 2 x 2 px dot trimmed to its frame would be the whole frame; a thin four-edge outline is the speck case.
    const source = trimmedProduct(400, 600, 0, {}, 0);
    source.rgba.fill(0);
    for (const [x, y] of [[200, 0], [200, 599], [0, 300], [399, 300]] as const) source.rgba.set([90, 110, 130, 255], (y * 400 + x) * 4);
    const classical = deriveClassicalSubject(source);
    expect(classical.evidence.reason).not.toBeNull();
    expect(classical.evidence.alpha).toBeNull();
  });
});

describe('trimmed cut-out review round 1', () => {
  it('F1: survives the admitted-matte recheck of its own classical evidence', () => {
    const source = trimmedProduct(120, 160, 30);
    const initial = deriveClassicalSubject(source).evidence;
    expect(initial).toMatchObject({ reason: null, trimmedCutout: true });
    const rechecked = deriveLocalSubjectEvidence(source, initial);
    expect(rechecked).toMatchObject({ reason: null, route: 'source-alpha', trimmedCutout: true });
    expect(rechecked.alpha?.every((value, i) => value === source.rgba[i * 4 + 3])).toBe(true);
  });

  it('F1: the recheck still refuses a source-alpha matte the camera cut on one edge', () => {
    const source = trimmedProduct(400, 600, 30, { left: 60, right: 60, top: 60 });
    const alpha = Uint8Array.from({ length: 400 * 600 }, (_, i) => source.rgba[i * 4 + 3]!);
    const rechecked = deriveLocalSubjectEvidence(source, { alpha, confidence: 1, reason: null, route: 'source-alpha', borderContact: 0 });
    expect(rechecked.reason).toBe('cropped-at-source-frame');
    expect(rechecked.trimmedCutout).toBeUndefined();
  });

  it('F2: a full-bleed opaque photo with a transparent corner notch is not a whole product', () => {
    const w = 200, h = 200, rgba = new Uint8Array(w * h * 4).fill(255);
    for (let y = 0; y < 40; y += 1) for (let x = 0; x < 40; x += 1) rgba[(y * w + x) * 4 + 3] = 0;
    const evidence = deriveClassicalSubject({ width: w, height: h, rgba }).evidence;
    expect(evidence.reason).not.toBeNull();
    expect(evidence.trimmedCutout).toBeUndefined();
  });

  it('F2: a full-bleed opaque photo with an interior transparent hole is not a whole product', () => {
    const w = 200, h = 200, rgba = new Uint8Array(w * h * 4).fill(255);
    for (let y = 80; y < 120; y += 1) for (let x = 80; x < 120; x += 1) rgba[(y * w + x) * 4 + 3] = 0;
    const evidence = deriveClassicalSubject({ width: w, height: h, rgba }).evidence;
    expect(evidence.reason).not.toBeNull();
    expect(evidence.trimmedCutout).toBeUndefined();
  });

  it('F2: a flat-bottomed cut-out with two clear top corners is still a trimmed cut-out', () => {
    const source = trimmedProduct(400, 600, 80);
    for (let i = 300 * 400; i < 600 * 400; i += 1) source.rgba[i * 4 + 3] = 255;
    expect(sourceHasTransparentExterior(source.rgba)).toBe(true);
    expect(deriveClassicalSubject(source).evidence).toMatchObject({ reason: null, route: 'source-alpha', trimmedCutout: true });
  });
});

describe('trimmed cut-out review round 2', () => {
  function cutoutWithCornerMark() {
    const w = 400, h = 400, rgba = new Uint8Array(w * h * 4);
    const fill = (x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) rgba.set([90, 60, 40, 255], (y * w + x) * 4);
    };
    fill(120, 120, 280, 300); fill(12, 12, 36, 36);
    return { width: w, height: h, rgba };
  }

  it('N1: a source-alpha matte whose corner mark was set aside upstream is admitted by a recheck without the flag', () => {
    const source = cutoutWithCornerMark();
    const initial = deriveClassicalSubject(source, false, null, undefined, undefined, true).evidence;
    expect(initial).toMatchObject({ reason: null, route: 'source-alpha', cornerMarksSetAside: 1 });
    const rechecked = deriveLocalSubjectEvidence(source,
      { alpha: initial.alpha, confidence: initial.confidence, reason: null, route: 'source-alpha', borderContact: 0 }, false);
    expect(rechecked.reason).toBeNull();
    expect(rechecked.alpha![20 * 400 + 20]).toBe(0);
    expect(rechecked.alpha![200 * 400 + 200]).toBe(255);
  });

  it('N1: without an upstream set-aside the same source still counts two pieces', () => {
    const source = cutoutWithCornerMark();
    const full = Uint8Array.from({ length: 400 * 400 }, (_, i) => source.rgba[i * 4 + 3]!);
    expect(deriveLocalSubjectEvidence(source,
      { alpha: full, confidence: 1, reason: null, route: 'source-alpha', borderContact: 0 }, false).reason).toBe('more-than-one-product');
  });
});
