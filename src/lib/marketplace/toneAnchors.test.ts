import { describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from './color';
import { applyAnchorTone, countNewClipping, extractToneAnchors, planAnchorToneMatch, type AnchorToneSample } from './toneAnchors';

const width = 300, height = 300;
type RGB = readonly [number, number, number];

function photo(body: RGB) {
  const rgba = new Uint8Array(width * height * 4);
  const subjectAlpha = new Uint8Array(width * height);
  const box = (x: number, y: number, w: number, h: number, rgb: RGB, alpha = 255) => {
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) {
      const i = yy * width + xx;
      rgba.set([...rgb, 255], i * 4);
      subjectAlpha[i] = alpha;
    }
  };
  box(0, 0, width, height, [255, 255, 255], 0);
  box(60, 60, 180, 180, body);
  return { width, height, rgba, subjectAlpha, backdrop: { uniformFraction: 1 }, box };
}

function hardware(image: ReturnType<typeof photo>, hi = 178, lo = 48) {
  image.box(121, 107, 30, 38, [lo, lo, lo]);
  image.box(121, 107, 10, 38, [hi, hi, hi]);
  image.box(141, 107, 10, 38, [hi, hi, hi]);
}

function sample(id: string, image: ReturnType<typeof photo>, productGroup: string | null = null): AnchorToneSample {
  return { id, productGroup, ...extractToneAnchors(image) };
}

describe('hardware tone', () => {
  it('solves lighting across different painted bodies on clipped cutouts and leaves the exterior and alpha byte-identical', () => {
    const colours = [[41, 60, 84], [185, 149, 110], [157, 97, 64]] as const;
    const evs = [-0.45, 0, 0.42], warm = [0.91, 1, 1.09];
    const inputs = colours.map((colour, j) => {
      const image = photo(colour);
      hardware(image);
      for (let i = 0; i < image.subjectAlpha.length; i++) {
        if (!image.subjectAlpha[i]) continue;
        for (let c = 0; c < 3; c++) {
          const p = i * 4 + c;
          image.rgba[p] = encodeLinear(SRGB8_TO_LINEAR[image.rgba[p]!]! * 2 ** evs[j]! * (c === 0 ? warm[j]! : c === 2 ? 2 - warm[j]! : 1));
        }
      }
      return image;
    });
    const samples = inputs.map((image, i) => sample(String(i), image));
    expect(samples.map(row => row.anchors.map(anchor => anchor.kind))).toEqual([['hardware'], ['hardware'], ['hardware']]);
    const plan = planAnchorToneMatch(samples);
    for (const [i, image] of inputs.entries()) {
      const adjustment = plan.adjustments.get(String(i))!;
      expect(adjustment.expSources).toEqual(['hardware']);
      expect(Math.abs(adjustment.exposureEv + evs[i]!)).toBeLessThan(0.08);
      const output = applyAnchorTone(image.rgba, width, image.subjectAlpha, adjustment);
      expect(countNewClipping(image.rgba, output)).toBe(0);
      const changedExterior = output.some((byte, index) => !image.subjectAlpha[index >> 2] && byte !== image.rgba[index]);
      expect(changedExterior).toBe(false);
      const p = (99 * width + 99) * 4;
      for (let c = 0; c < 3; c++) expect(Math.abs(output[p + c]! - colours[i]![c]!)).toBeLessThanOrEqual(3);
    }
  });

  it('rejects the clipped exterior, a bright silhouette fringe, and a detached, hardware-like corner badge', () => {
    const image = photo([28, 29, 30]);
    image.box(60, 60, 5, 180, [230, 230, 230]);
    image.box(69, 65, 4, 170, [185, 185, 185]);
    image.box(211, 248, 65, 39, [25, 25, 25]);
    image.box(228, 255, 29, 25, [232, 232, 232]);
    const evidence = sample('unanchored', image);
    expect(evidence.anchors).toEqual([]);
    expect(evidence.excludedRegions).toHaveLength(1);
    const plan = planAnchorToneMatch([evidence]);
    const adjustment = plan.adjustments.get('unanchored')!;
    expect(adjustment).toMatchObject({ identity: true, abstained: true, abstainReason: 'no-trustworthy-anchor' });
    expect(applyAnchorTone(image.rgba, width, image.subjectAlpha, adjustment)).toBe(image.rgba);

    const corrected = applyAnchorTone(image.rgba, width, image.subjectAlpha, { ...adjustment, exposureEv: 0.6, identity: false });
    for (let y = 248; y < 287; y++) {
      const start = (y * width + 211) * 4, end = (y * width + 276) * 4;
      expect(corrected.subarray(start, end)).toEqual(image.rgba.subarray(start, end));
    }
  });

  it('does not use bright neutral panels, matte hardware or glints as exposure references', () => {
    const louver = photo([142, 142, 142]);
    for (let y = 78; y < 225; y += 8) louver.box(74, y, 151, 2, [59, 59, 59]);
    const matte = photo([162, 103, 59]);
    hardware(matte, 124, 35);
    const glint = photo([89, 94, 115]);
    glint.box(110, 113, 63, 5, [132, 132, 132]);
    expect(sample('panel', louver).anchors.every(a => !a.canExp)).toBe(true);
    expect(sample('latch', matte).anchors).toEqual([expect.objectContaining({ kind: 'hardware', canExp: false })]);
    expect(sample('glint', glint).anchors).toEqual([expect.objectContaining({ kind: 'glint', canExp: false })]);
  });

  it('pairs admitted unclipped sweeps and refuses mismatched paint even inside an existing group', () => {
    const first = photo([48, 72, 114]), second = photo([201, 154, 96]);
    first.box(0, 0, 300, 30, [207, 204, 201], 0);
    second.box(0, 0, 300, 30, [232, 236, 240], 0);
    const onlyTop = Uint8Array.from(first.subjectAlpha, (_, i) => Number(i < 30 * width));
    const a = { ...first, backdrop: { ...first.backdrop, cleanSweep: onlyTop } };
    const b = { ...second, backdrop: { ...second.backdrop, cleanSweep: onlyTop } };
    const plan = planAnchorToneMatch([sample('a', a, 'one'), sample('b', b, 'one')]);
    expect(plan.adjustments.get('a')).toMatchObject({ expSources: ['backdrop'], wbSource: ['backdrop'] });
    expect(plan.adjustments.get('a')!.exposureEv).toBeGreaterThan(0);
    expect(plan.adjustments.get('b')!.exposureEv).toBeLessThan(0);
    expect(planAnchorToneMatch([sample('a', first, 'one'), sample('b', second, 'one')]).adjustments.get('a')!.abstained).toBe(true);
  });

  it('matches existing same-paint peers and records incompatible hardware exposure separately from white balance', () => {
    const a = sample('a', photo([80, 80, 80]), 'same-sku');
    const b = sample('b', photo([100, 100, 100]), 'same-sku');
    const hard = (row: AnchorToneSample, luminance: number): AnchorToneSample => ({
      ...row, anchors: [{ kind: 'hardware', luminance, pixels: 400, neutralRgb: [1, 1, 1], canWb: true, canExp: true }],
    });
    const plan = planAnchorToneMatch([a, b, hard({ ...a, id: 'dark', productGroup: null }, 0.1),
      hard({ ...a, id: 'chrome', productGroup: null }, 0.4), hard({ ...a, id: 'chrome-2', productGroup: null }, 0.42)]);
    expect(plan.adjustments.get('a')!.expSources).toEqual(['colourway-peer']);
    expect(plan.adjustments.get('dark')).toMatchObject({ exposureStatus: 'abstained', wbStatus: 'matched',
      conflictFlags: ['hardware-albedo-mismatch-skipped'] });
  });
});
