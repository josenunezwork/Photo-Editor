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
  it('counts captures once for anchor and colourway targets and corrects every copy', () => {
    const anchors = [0.35, 0.4, 0.48].map((luminance, index): AnchorToneSample => ({
      id: `view-${index}`, captureIdentity: `capture-${index}`, productGroup: 'one-paint', frameKind: 'product',
      bodyRgb: [luminance * 0.5, luminance * 0.5, luminance * 0.5],
      anchors: [{ kind: 'backdrop', luminance, neutralRgb: [1 + (index - 1) * 0.05, 1, 1 - (index - 1) * 0.05],
        pixels: 500, canExp: true, canWb: true }],
    }));
    const main = planAnchorToneMatch(anchors);
    expect(main.adjustments.get('view-0')?.expSources).toEqual(['backdrop', 'colourway-peer']);
    const one = planAnchorToneMatch([anchors[0]!, { ...anchors[0]!, id: 'copy' }]);
    expect(one.adjustments.get('copy')).toMatchObject({ abstained: true, identity: true });
    for (const count of [1, 4, 16]) {
      const copies = Array.from({ length: count }, (_, i) => ({ ...anchors[2]!, id: `alias-${i}` }));
      const result = planAnchorToneMatch([...anchors, ...copies].reverse());
      expect(result.toneReferences).toEqual({ rowCount: 3 + count, captureCount: 3, comparablePeerCount: 3 });
      expect(result.receipt.setConsistencySummary).toEqual(main.receipt.setConsistencySummary);
      for (const row of [...anchors, ...copies]) {
        const original = anchors.find(anchor => anchor.captureIdentity === row.captureIdentity)!;
        expect(result.adjustments.get(row.id)).toEqual({ ...main.adjustments.get(original.id), id: row.id });
      }
    }
  });

  it('uses paired body evidence within a view and finish and confines singleton corrections to clean paper', () => {
    const frames = [
      ['front-a', 'front/matte', 0.44, 0.75],
      ['front-b', 'front/matte', 0.52, 0.80],
      ['rear-a', 'rear/matte', 0.20, 0.78],
      ['rear-b', 'rear/matte', 0.24, 0.74],
      ['rear-gloss', 'rear/gloss', 0.32, 0.67],
      ['unknown', undefined, 0.29, 0.68],
    ] as const;
    const samples: AnchorToneSample[] = frames.map(([id, comparableView, body, paper]) => ({
      id, productGroup: 'sku', comparableView,
      frameKind: 'product', bodyRgb: [body, body, body], excludedRegions: [[0, 0, 1 / 7, 1 / 5]],
      anchors: [{ kind: 'backdrop', luminance: paper, neutralRgb: [1, 1, 1], canWb: true, canExp: true, pixels: 100 }],
    }));
    const plan = planAnchorToneMatch(samples);
    expect(plan.eligibleComparablePairs).toBe(2);
    const corrected = frames.map(([id, , body]) => body * 2 ** plan.adjustments.get(id)!.exposureEv);
    expect(corrected.slice(0, 2)).toEqual([0.48, 0.48]);
    expect(corrected[2]).toBeCloseTo(0.22, 8);
    expect(corrected[3]).toBeCloseTo(0.22, 8);
    expect(plan.adjustments.get('front-a')?.expSources).toEqual(['colourway-peer']);
    const singleton = plan.adjustments.get('rear-gloss')!;
    expect(singleton).toMatchObject({ identity: true, backdrop: { identity: false }, abstainReason: 'no-comparable-view-peer' });
    expect(plan.adjustments.get('unknown')).toMatchObject({ identity: true, backdrop: { identity: false } });
    const width = 7, height = 5;
    const pixels = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) pixels.set([215, 215, 215, 255], i * 4);
    const alpha = new Uint8Array(width * height);
    alpha[1] = 255;
    alpha[2] = 1;
    const sweep = new Uint8Array(width * height).fill(1);
    sweep[3] = 0;
    const result = applyAnchorTone(pixels, width, alpha, singleton, sweep);
    expect(result.slice(0, 16)).toEqual(pixels.slice(0, 16));
    expect(result[16]).toBeGreaterThan(pixels[16]!);
    expect(countNewClipping(pixels, result)).toBe(0);
    expect(result.filter((_, p) => p % 4 === 3)).toEqual(pixels.filter((_, p) => p % 4 === 3));

    const lonePaper = planAnchorToneMatch(samples.map((row, i) => i === 0 ? row : { ...row, anchors: [] }));
    const positive = lonePaper.adjustments.get('front-a')!;
    expect(positive.identity).toBe(false);
    expect(positive.backdrop).toBeUndefined();
    const subjectOnly = applyAnchorTone(pixels, width, alpha, positive, sweep);
    expect(subjectOnly[4]).toBeGreaterThan(pixels[4]!);
    expect(subjectOnly.filter((_, i) => alpha[i >> 2] === 0 || i % 4 === 3))
      .toEqual(pixels.filter((_, i) => alpha[i >> 2] === 0 || i % 4 === 3));
  });

  it('counts shared hardware targets across paint colours and without a body measurement', () => {
    const hardwareAnchor = (luminance: number, kind: 'hardware' | 'compact-hardware' = 'hardware'): AnchorToneSample['anchors'][number] => ({
      kind, luminance, neutralRgb: [1, 1, 1], canWb: true, canExp: true, pixels: 300,
    });
    const red: AnchorToneSample = {
      id: 'red-front', captureIdentity: 'red', productGroup: 'listing:locker', comparableView: 'front/matte',
      frameKind: 'product', bodyRgb: [0.59, 0.1, 0.05], anchors: [hardwareAnchor(0.36), hardwareAnchor(0.36, 'compact-hardware')],
    };
    const blue: AnchorToneSample = {
      ...red, id: 'blue-front', captureIdentity: 'blue', bodyRgb: [0.05, 0.1, 0.59],
      anchors: [hardwareAnchor(0.48), hardwareAnchor(0.48, 'compact-hardware')],
    };
    const mixedPaint = planAnchorToneMatch([red, blue]);
    expect(mixedPaint.adjustments.get(red.id)).toMatchObject({ identity: false, expSources: ['compact-hardware', 'hardware'] });
    expect(mixedPaint.eligibleComparablePairs).toBe(1);
    const chrome: AnchorToneSample = {
      ...red, id: 'chrome-front', captureIdentity: 'chrome', bodyRgb: null, anchors: [hardwareAnchor(0.30, 'compact-hardware')],
    };
    const withoutBody = planAnchorToneMatch([red, chrome]);
    expect(withoutBody.adjustments.get(chrome.id)).toMatchObject({ identity: false, expSources: ['compact-hardware'] });
    expect(withoutBody.eligibleComparablePairs).toBe(1);

    const plan = planAnchorToneMatch([
      red, blue, chrome,
      { ...blue, id: 'blue-duplicate' },
      { ...blue, id: 'rear', captureIdentity: 'rear', comparableView: 'rear/matte' },
      { ...blue, id: 'gloss', captureIdentity: 'gloss', comparableView: 'front/gloss' },
      { ...blue, id: 'unlisted-view', captureIdentity: 'unknown', comparableView: null },
      { ...blue, id: 'other-listing', captureIdentity: 'other', productGroup: 'listing:another' },
      { ...blue, id: 'no-anchor', captureIdentity: 'none', anchors: [] },
      { ...blue, id: 'unverified', captureIdentity: 'unverified', frameKind: 'unverified' },
    ]);
    expect(plan.eligibleComparablePairs).toBe(3);
    expect(plan.adjustments.get('blue-duplicate')).toEqual({ ...plan.adjustments.get(blue.id), id: 'blue-duplicate' });
    for (const id of ['rear', 'gloss', 'unlisted-view', 'other-listing', 'no-anchor', 'unverified']) {
      expect(plan.adjustments.get(id)?.identity).toBe(true);
    }
  });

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

  it('recovers a small chrome bezel with clipped reflections and ignores dark engraving in the bezel', () => {
    const first = photo([49, 38, 31]);
    const second = photo([55, 60, 56]);
    const bezel = (image: ReturnType<typeof photo>, drift: number, engraved: boolean) => {
      for (let dy = -11; dy <= 11; dy++) for (let dx = -11; dx <= 11; dx++) {
        const radius = Math.hypot(dx, dy);
        if (radius > 11) continue;
        const code = radius > 7 ? 215 : radius > 6 ? 169 : 145;
        const mapped = encodeLinear(SRGB8_TO_LINEAR[code]! * drift);
        const reflection = dx < -7 && dy < 0;
        const shade = reflection ? 255 : engraved && Math.abs(dx) <= 1 && Math.abs(dy) < 5 ? 40 : mapped;
        image.box(105 + dx, 122 + dy, 1, 1, [shade, shade, shade], reflection ? 0 : 255);
      }
      // Nearby letters have high contrast and contain both bright and clipped pixels.
      image.box(146, 107, 3, 27, [245, 245, 245]);
      image.box(149, 107, 9, 3, [255, 255, 255]);
      image.box(149, 119, 7, 3, [245, 245, 245]);
    };
    bezel(first, 0.8, false);
    bezel(second, 1.25, true);
    const a = sample('a', first), b = sample('b', second);
    expect(a.anchors).toEqual([expect.objectContaining({ kind: 'compact-hardware' })]);
    expect(b.anchors).toEqual([expect.objectContaining({ kind: 'compact-hardware' })]);
    const { adjustments } = planAnchorToneMatch([a, b]);
    expect(Math.abs(adjustments.get('a')!.exposureEv - adjustments.get('b')!.exposureEv - Math.log2(1.25 / 0.8))).toBeLessThan(0.12);
  });

  it('cannot qualify a clipped rim or flat neutral dots as a compact hardware exposure witness', () => {
    const image = photo([40, 40, 40]);
    image.box(60, 60, 180, 7, [240, 240, 240]);
    image.box(100, 110, 20, 20, [210, 210, 210]);
    for (let dy = -12; dy <= 12; dy++) for (let dx = -12; dx <= 12; dx++) {
      if (dx * dx + dy * dy <= 144) image.box(155 + dx, 120 + dy, 1, 1, [223, 223, 223]);
    }
    expect(sample('painted', image).anchors.some(anchor => anchor.kind === 'compact-hardware')).toBe(false);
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

describe('neutral hardware exposure', () => {
  function fixture(id: string, y: number, body: number, neutralRgb: RGB = [1, 1, 1]): AnchorToneSample {
    return { id, productGroup: null, frameKind: 'product', bodyRgb: [body, body, body], anchors: [
      { kind: 'neutral-hardware', luminance: y, pixels: 400, neutralRgb, canExp: true, canWb: true },
    ] };
  }

  it('pairs fixture luminance independently of white balance', () => {
    const a = fixture('a', 0.4, 0.38, [1.2, 1, 0.8]);
    const b = fixture('b', 0.4 * 2 ** -0.4, 0.38, [0.8, 1, 1.2]);
    const hardware = [a, b].map((row, i): AnchorToneSample => ({ ...row, anchors: [
      { kind: 'hardware', luminance: 0.3, pixels: 400, neutralRgb: i ? [1.07, 1, 0.93] : [0.93, 1, 1.07], canExp: false, canWb: true },
    ] }));
    const main = planAnchorToneMatch(hardware).adjustments;
    const actual = planAnchorToneMatch(hardware.map((row, i) => ({ ...row, anchors: [...row.anchors, (i ? b : a).anchors[0]!] }))).adjustments;
    const target = (a.anchors[0]!.luminance + b.anchors[0]!.luminance) / 2;
    for (const row of [a, b]) {
      const result = actual.get(row.id)!;
      expect(result.wbGains).toEqual(main.get(row.id)!.wbGains);
      expect(result.wbSource).toEqual(main.get(row.id)!.wbSource);
      expect(result.wbStatus).toEqual(main.get(row.id)!.wbStatus);
      expect(result.expSources).toEqual(['neutral-hardware']);
      expect(result.exposureEv).toBeCloseTo(Math.log2(target / row.anchors[0]!.luminance), 10);
    }
  });

  it('abstains on a singleton and ignores duplicate captures when looking for a peer', () => {
    const a = { ...fixture('a', 0.4, 0.38), captureIdentity: 'same' };
    for (const inputs of [[a], [a, { ...a, id: 'copy' }]]) {
      expect(planAnchorToneMatch(inputs).adjustments.get('a')).toMatchObject({
        exposureStatus: 'abstained', wbStatus: 'abstained', exposureEv: 0, expSources: [], wbSource: [],
      });
    }
  });

  it('keeps legacy white balance when the new exposure would cross the paint hue guard', () => {
    const bodyRgb: RGB = [SRGB8_TO_LINEAR[173]!, SRGB8_TO_LINEAR[189]!, SRGB8_TO_LINEAR[173]!];
    const rows = [fixture('a', 0.4 * 2 ** -0.425, 0.48), fixture('b', 0.4, 0.48), fixture('c', 0.4, 0.48)]
      .map((row, i): AnchorToneSample => ({ ...row, bodyRgb, anchors: [...row.anchors, {
        kind: 'hardware', luminance: 0.4, pixels: 400, neutralRgb: i ? [1, 1, 1] : [0.94, 1, 1.06], canExp: false, canWb: true,
      }] }));
    const previous = planAnchorToneMatch(rows.map(row => ({ ...row, anchors: row.anchors.slice(1) }))).adjustments.get('a')!;
    const actual = planAnchorToneMatch(rows).adjustments.get('a')!;
    expect(actual.wbGains).toEqual(previous.wbGains);
    expect(actual.exposureEv).toBe(previous.exposureEv);
    expect(actual.expSources).toEqual(previous.expSources);
    expect(actual.conflictFlags).toContain('paint-hue-guard');
  });

  it('ignores body brightness, clamps a disagreeing fixture and rejects a larger mismatch', () => {
    const a = fixture('a', 0.4, 0.2), b = fixture('b', 0.4, 0.45);
    const paired = planAnchorToneMatch([a, b]).adjustments;
    const bodyOnly = planAnchorToneMatch([a, b].map(row => ({ ...row, anchors: [] }))).adjustments;
    for (const row of [a, b]) {
      expect(paired.get(row.id)).toMatchObject({ exposureEv: 0, expSources: ['neutral-hardware'], wbStatus: 'abstained' });
      expect(bodyOnly.get(row.id)).toMatchObject({ exposureEv: 0, expSources: [], exposureStatus: 'abstained' });
    }
    const agree = planAnchorToneMatch([a, b, fixture('third', 0.4 * 2 ** -0.75, 0.3)]).adjustments.get('third');
    expect(agree).toMatchObject({ exposureEv: 0.6, expSources: ['neutral-hardware'] });
    const disagree = planAnchorToneMatch([a, b, fixture('third', 0.4 * 2 ** -1, 0.3)]).adjustments.get('third');
    expect(disagree).toMatchObject({ exposureEv: 0, expSources: [], exposureStatus: 'abstained' });
  });

  it('counts each mixed-paint comparable capture pair once across hardware kinds', () => {
    const a = fixture('a', 0.4, 0.2), b = fixture('b', 0.4, 0.38), c = fixture('c', 0.4, 0.6);
    const hardware = { ...a.anchors[0]!, kind: 'hardware' } as const;
    const compact = { ...hardware, kind: 'compact-hardware' } as const;
    const sample = [
      { ...a, anchors: [...a.anchors, hardware, compact] },
      { ...b, anchors: [...b.anchors, hardware, compact] },
      c,
    ].map((row, i): AnchorToneSample => ({ ...row, productGroup: 'same-family', comparableView: 'front',
      ...(i === 1 ? { bodyRgb: [0.45, 0.2, 0.1] } : {}) }));
    expect(planAnchorToneMatch(sample).eligibleComparablePairs).toBe(3);
  });

  it('trusts compact hardware before neutral fixtures and trusts neutral fixtures before broad hardware', () => {
    const a = fixture('a', 0.25, 0.38), b = fixture('b', 0.5, 0.38);
    const rows = [a, b].map((row, i): AnchorToneSample => ({ ...row, anchors: [...row.anchors,
      { ...row.anchors[0]!, kind: 'hardware', luminance: i ? 0.2 : 0.4 },
    ] }));
    expect(planAnchorToneMatch(rows).adjustments.get('a')).toMatchObject({
      expSources: ['neutral-hardware'], conflictFlags: ['exposure-anchor-conflict'],
    });
    const compact = rows.map((row, i): AnchorToneSample => ({ ...row, anchors: [...row.anchors,
      { ...row.anchors[0]!, kind: 'compact-hardware', luminance: i ? 0.2 : 0.4 },
    ] }));
    expect(planAnchorToneMatch(compact).adjustments.get('a')).toMatchObject({
      expSources: ['compact-hardware'], conflictFlags: ['exposure-anchor-conflict'],
    });
  });

  it('uses neutral fixtures to set the colourway target only below compact hardware in the preference order', () => {
    const a = fixture('a', 0.25, 0.38), b = fixture('b', 0.5, 0.38);
    const unanchored = { ...fixture('peer', 0.3, 0.38), anchors: [] };
    const rows = [a, b, unanchored].map(row => ({ ...row, productGroup: 'same-paint' }));
    const neutral = planAnchorToneMatch(rows).adjustments.get('peer')!;
    expect(neutral.expSources).toEqual(['colourway-peer']);
    expect(neutral.exposureEv).toBeCloseTo(Math.log2((1.5 + 0.75) / 2), 10);
    const compact = rows.map((row): AnchorToneSample => row.anchors.length ? { ...row, anchors: [...row.anchors,
      { ...row.anchors[0]!, kind: 'compact-hardware', luminance: 0.4 },
    ] } : row);
    expect(planAnchorToneMatch(compact).adjustments.get('peer')?.exposureEv).toBe(0);
  });
});
