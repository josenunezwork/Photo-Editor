import { describe, expect, it } from 'vitest';
import { srgbToLinearChannel, linearToSrgbChannel } from '@/lib/color/color';
import { subjectMatteInteriorHoleFraction, assessSubjectMatteConfidenceV1, featherSubjectCutout, isBackgroundFeaturelessV1, refineSubjectCutout, selectSubjectCutoutEdge, subjectCutoutGrid, restorePunchedLabels } from './subjectCutoutRefinement';

function edge(aligned: boolean, boundary = 43) {
  const width = 96, height = 64;
  const rgba = new Uint8Array(width * height * 4);
  const coarse = new Uint8Array(12 * 8);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const value = aligned ? x < boundary ? 25 : 220 : 128;
    rgba.set([value, value, value, 255], (y * width + x) * 4);
  }
  for (let y = 0; y < 8; y++) for (let x = 0; x < 12; x++) coarse[y * 12 + x] = x < 5 ? 255 : 0;
  return { source: { width, height, rgba }, coarse, grid: { width: 12, height: 8 }, boundary };
}

describe('portrait grid refinement', () => {
  it('uses edge evidence to remove excess feather without modifying the silhouette or opaque core', () => {
    const width = 12, height = 20;
    const ramp = [255, 255, 255, 255, 255, 220, 35, 0, 0, 0, 0, 0];
    const truth = Uint8Array.from({ length: width * height }, (_, i) => ramp[i % width]!);
    const baseline = featherSubjectCutout(truth, width, height);
    const evidence = Array.from({ length: height - 2 }, (_, i) => 1 + i).flatMap(y =>
      [5, 6].map(x => ({ index: y * width + x, alpha: ramp[x]! })));
    const witness = (points: typeof evidence) => {
      const reference = new Uint8Array(truth.length);
      for (const point of points) reference[point.index] = point.alpha;
      return reference;
    };
    const refined = selectSubjectCutoutEdge(truth, baseline, width, height, witness(evidence));
    const mae = (mask: Uint8Array) => evidence.reduce((sum, point) => sum + Math.abs(mask[point.index]! - point.alpha), 0) / evidence.length;
    expect(mae(refined)).toBeLessThan(mae(baseline) * 0.5);
    const forbidden = baseline.filter((value, i) => (!truth[i] || truth[i] === 255 || !value || value === 255) && value !== refined[i]);
    expect(forbidden).toHaveLength(0);
    const contradictory = evidence.map((point, i) => i % 2 ? { ...point, alpha: baseline[point.index]! } : point);
    expect(selectSubjectCutoutEdge(truth, baseline, width, height, witness(contradictory))).toBe(baseline);
    expect(selectSubjectCutoutEdge(truth, baseline, width, height, witness(evidence.slice(0, 8)))).toBe(baseline);
    console.info(`cutout rim: reached=${evidence.length} triggered=${refined.filter((value, i) => value !== baseline[i]).length} adversarialRejected=2 alphaMAE=${mae(baseline)}→${mae(refined)} outsideWrites=${forbidden.length}`);
  });
  it('uses the image edge inside the interpolation band, preserving exact interiors', () => {
    const f = edge(true), refined = refineSubjectCutout(f.source, f.coarse, f.grid);
    const flat = edge(false), smooth = refineSubjectCutout(flat.source, flat.coarse, flat.grid);
    const index = 32 * 96;
    expect(refined[index + 41]).toBeGreaterThan(smooth[index + 41]!);
    const inset = edge(true, 37), insetAlpha = refineSubjectCutout(inset.source, inset.coarse, inset.grid);
    expect(insetAlpha[index + 39]).toBeLessThan(smooth[index + 39]!);
    expect(refined[index + 10]).toBe(255);
    expect(refined[index + 80]).toBe(0);
    expect(refined.some(value => value > 0 && value < 255)).toBe(true);
  });
  it('estimates partial coverage instead of forcing mixed edge pixels into a class', () => {
    const f = edge(true);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 96; x++) {
      const alpha = Math.max(0, Math.min(1, (44 - x) / 8));
      const value = Math.round(255 * linearToSrgbChannel(srgbToLinearChannel(25 / 255) * alpha + srgbToLinearChannel(220 / 255) * (1 - alpha)));
      f.source.rgba.set([value, value, value, 255], (y * 96 + x) * 4);
    }
    const refined = refineSubjectCutout(f.source, f.coarse, f.grid);
    expect(refined[32 * 96 + 42]).toBeGreaterThan(40);
    expect(refined[32 * 96 + 42]).toBeLessThan(90);
    const flat = edge(false), lowContrast = refineSubjectCutout(flat.source, flat.coarse, flat.grid);
    expect(lowContrast[32 * 96 + 40]).toBeGreaterThan(20);
    expect(lowContrast[32 * 96 + 40]).toBeLessThan(230);
  });
  it('copies native-size masks without softening existing cutouts', () => {
    const source = { width: 2, height: 1, rgba: Uint8Array.of(20, 30, 40, 255, 60, 70, 80, 255) };
    const mask = Uint8Array.of(255, 0), copy = refineSubjectCutout(source, mask);
    expect(copy).toEqual(mask);
    expect(copy).not.toBe(mask);
    copy[0] = 0;
    expect(mask[0]).toBe(255);
  });
  it('does not manufacture opposite-class weight near an opaque dark edge', () => {
    const f = edge(true);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 96; x++) {
      const alpha = x <= 36 ? 1 : x >= 44 ? 0 : 0.97;
      const value = Math.round(255 * linearToSrgbChannel(1 - alpha));
      f.source.rgba.set([value, value, value, 255], (y * 96 + x) * 4);
    }
    const refined = refineSubjectCutout(f.source, f.coarse, f.grid);
    for (const x of [39, 40, 41]) {
      expect(refined[32 * 96 + x]).toBeGreaterThanOrEqual(246);
      expect(refined[32 * 96 + x]).toBeLessThanOrEqual(248);
    }
  });
  it('does not invent subject on a uniform empty or full map', () => {
    const f = edge(true);
    expect(refineSubjectCutout(f.source, new Uint8Array(96), f.grid).every(value => value === 0)).toBe(true);
    expect(refineSubjectCutout(f.source, new Uint8Array(96).fill(255), f.grid).every(value => value === 255)).toBe(true);
  });
  it('recovers the same cell centers from the expanded model mask', () => {
    const f = edge(true), expanded = new Uint8Array(96 * 64);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 96; x++) expanded[y * 96 + x] = f.coarse[Math.floor(y / 8) * 12 + Math.floor(x / 8)]!;
    expect(refineSubjectCutout(f.source, expanded, f.grid)).toEqual(refineSubjectCutout(f.source, f.coarse, f.grid));
  });
  it('keeps sub-model-size sources native and retains aspect ratio', () => {
    expect(subjectCutoutGrid(20, 12)).toEqual({ width: 20, height: 12 });
    expect(subjectCutoutGrid(3000, 2000)).toEqual({ width: 256, height: 171 });
  });
  it.each([0, -1, 1.5, Number.NaN])('rejects invalid source width %s', width => {
    const f = edge(true);
    expect(() => refineSubjectCutout({ ...f.source, width }, f.coarse, f.grid)).toThrow('Invalid subject refinement input');
  });
  it.each(['pixels', 'mask', 'grid'] as const)('rejects inconsistent %s', fault => {
    const f = edge(true);
    if (fault === 'pixels') f.source.rgba = new Uint8Array(1);
    if (fault === 'mask') f.coarse = new Uint8Array(1);
    if (fault === 'grid') f.grid.width = 0;
    expect(() => refineSubjectCutout(f.source, f.coarse, f.grid)).toThrow('Invalid subject refinement input');
  });
  it('widens the feather for large images without moving the half-coverage edge', () => {
    const transition = (size: number) => {
      const alpha = Uint8Array.from({ length: size * size }, (_, i) => i % size < size / 2 ? 255 : 0);
      const result = featherSubjectCutout(alpha, size, size), center = Math.floor(size / 2) * size + size / 2;
      return [result[center - 2]!, result[center - 1]!, result[center]!, result[center + 1]!];
    };
    const small = transition(32), large = transition(2800);
    expect(small[0]).toBe(255);
    expect(large[0]).toBeLessThan(small[0]!);
    expect(large[3]).toBeGreaterThan(small[3]!);
    expect(large[1]! + large[2]!).toBe(255);
  });
  it('leaves constant masks constant and rejects an inconsistent feather grid', () => {
    for (const width of [40, 2800]) {
      const alpha = new Uint8Array(width * 4).fill(255);
      expect(featherSubjectCutout(alpha, width, 4)).toEqual(alpha);
    }
    expect(() => featherSubjectCutout(new Uint8Array(1), 2, 2)).toThrow('Invalid subject feather input');
  });
  it('matches the full-frame separable feather reference bit-for-bit across block boundaries', () => {
    const width = 101, height = 67;
    const alpha = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (x >= 28 && x <= 71 && y >= 14 && y <= 52) {
          alpha[y * width + x] = x === 28 || x === 71 ? ((x * 37 + y * 13) % 256) : 255;
        }
      }
    }
    const radius = Math.max(1, Math.round(Math.min(width, height) / 1400));
    const denominator = (radius + 1) ** 2;
    const horiz = new Uint8Array(alpha.length);
    const oracle = new Uint8Array(alpha.length);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let dx = -radius; dx <= radius; dx += 1) sum += alpha[y * width + Math.max(0, Math.min(width - 1, x + dx))]! * (radius + 1 - Math.abs(dx));
      horiz[y * width + x] = Math.round(sum / denominator);
    }
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let dy = -radius; dy <= radius; dy += 1) sum += horiz[Math.max(0, Math.min(height - 1, y + dy)) * width + x]! * (radius + 1 - Math.abs(dy));
      oracle[y * width + x] = Math.round(sum / denominator);
    }
    expect(featherSubjectCutout(alpha, width, height)).toEqual(oracle);
  });
  it('snaps working-size product-on-white cutouts to the full-size edge without a coarse-grid halo', () => {
    const fullW = 320, fullH = 160;
    const workW = 80, workH = 40;
    const rgba = new Uint8Array(fullW * fullH * 4);
    for (let y = 0; y < fullH; y += 1) for (let x = 0; x < fullW; x += 1) {
      const isProduct = x >= 82 && x < 238 && y >= 42 && y < 118;
      const c = isProduct ? 30 : 252;
      rgba.set([c, c, c, 255], (y * fullW + x) * 4);
    }
    // Unfeathered working-size plain-background seed whose 4-px cell boundary overhangs the true product edge by 2 px.
    const workingSeed = new Uint8Array(workW * workH);
    for (let y = 0; y < workH; y += 1) for (let x = 0; x < workW; x += 1) {
      workingSeed[y * workW + x] = x >= 20 && x < 60 && y >= 10 && y < 30 ? 255 : 0;
    }
    const upsampled = refineSubjectCutout({ width: fullW, height: fullH, rgba }, workingSeed, { width: workW, height: workH });
    // White pixels 6 px outside and 2 px overhanging the working cell snap to 0 (pure background, no white halo).
    expect(upsampled[80 * fullW + 76]).toBe(0);
    expect(upsampled[80 * fullW + 80]).toBe(0);
    expect(upsampled[36 * fullW + 160]).toBe(0);
    // Product pixels inside the box remain solid 255.
    expect(upsampled[80 * fullW + 86]).toBe(255);
  });
  it('samples background smoothness across the full width instead of a smooth left-edge strip', () => {
    const width = 600, height = 400;
    const subjectAlpha = new Uint8Array(width * height);
    const busyRgba = new Uint8Array(width * height * 4);
    const smoothRgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const isSubject = x >= 210 && x < 390 && y >= 90 && y < 380;
        subjectAlpha[y * width + x] = isSubject ? 255 : 0;
        const o = (y * width + x) * 4;
        smoothRgba.set(isSubject ? [90, 62, 48, 255] : [232, 229, 222, 255], o);
        if (isSubject) {
          busyRgba.set([90, 62, 48, 255], o);
        } else if (x < 60) {
          // Smooth backlit wall along the left margin that previously fooled horizontal * scale sampling.
          busyRgba.set([232, 229, 222, 255], o);
        } else {
          // Visible background structures and figures across the rest of the frame.
          const structure = ((Math.floor(x / 14) + Math.floor(y / 18)) % 2) === 0 ? 52 : 218;
          busyRgba.set([structure, Math.max(30, structure - 18), Math.min(245, structure + 14), 255], o);
        }
      }
    }
    expect(isBackgroundFeaturelessV1(width, height, busyRgba, subjectAlpha)).toBe(false);
    expect(isBackgroundFeaturelessV1(width, height, smoothRgba, subjectAlpha)).toBe(true);
  });
  it('erodes 1-cell concave coloured-wall pockets inside smooth=255 boundary cells without notching the subject', () => {
    const width = 120, height = 80, gw = 12, gh = 8;
    const rgba = new Uint8Array(width * height * 4);
    const coarse = new Uint8Array(gw * gh);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        // True subject occupies x < 42; coarse model over-predicted up to cell x = 5 (x < 60) over a teal wall.
        const isSubject = x < 42;
        const o = (y * width + x) * 4;
        rgba.set(isSubject ? [210, 175, 148, 255] : [65, 208, 190, 255], o);
      }
    }
    for (let cy = 0; cy < gh; cy += 1) {
      for (let cx = 0; cx < gw; cx += 1) {
        coarse[cy * gw + cx] = cx <= 5 ? 255 : 0;
      }
    }
    const refined = refineSubjectCutout({ width, height, rgba }, coarse, { width: gw, height: gh });
    // Pixel x = 50 sits inside coarse cells 4 and 5 (both 255 -> smooth == 255), adjacent to cell 6 (0), on pure teal wall.
    expect(refined[40 * width + 50]).toBeLessThanOrEqual(8);
    // True interior subject remains 255.
    expect(refined[40 * width + 25]).toBe(255);
  });
  it('flags off-center side-border bystander cutouts without a face as low confidence while keeping portraits high', () => {
    const width = 100, height = 80;
    const rgba = new Uint8Array(width * height * 4);
    const bystanderAlpha = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const o = (y * width + x) * 4;
        const leftBystander = x < 16 && y >= 6 && y < 74;
        rgba.set(leftBystander ? [220, 224, 232, 255] : [95, 78, 60, 255], o);
        bystanderAlpha[y * width + x] = leftBystander ? 255 : 0;
      }
    }
    expect(assessSubjectMatteConfidenceV1({
      width, height, rgba, subjectAlpha: bystanderAlpha, method: 'portrait', hasFace: false,
    })).toBe('low');
    expect(assessSubjectMatteConfidenceV1({
      width, height, rgba, subjectAlpha: bystanderAlpha, method: 'portrait', hasFace: true,
    })).toBe('high');
    expect(assessSubjectMatteConfidenceV1({
      width, height, rgba, subjectAlpha: bystanderAlpha, method: 'plain-background', hasFace: false,
    })).toBe('high');
  });
});


describe('interior matte holes', () => {
  function fixture() {
    const width = 100, height = 100;
    const subjectAlpha = new Uint8Array(width * height);
    for (let y = 10; y < 90; y += 1) subjectAlpha.fill(255, y * width + 20, y * width + 80);
    const rgba = new Uint8Array(width * height * 4);
    for (let i = 0; i < subjectAlpha.length; i += 1) rgba.set(subjectAlpha[i] ? [192, 132, 106, 255] : [240, 242, 244, 255], i * 4);
    return { width, height, subjectAlpha, rgba, method: 'portrait' as const, hasFace: true };
  }
  it.each(['portrait', 'plain-background'] as const)('accepts a backdrop-coloured enclosed gap in a %s matte', method => {
    const f = fixture();
    for (let y = 30; y < 46; y += 1) for (let x = 40; x < 56; x += 1) {
      const i = y * f.width + x;
      f.subjectAlpha[i] = 0;
      f.rgba.set([239 + (x % 3), 241 + (x % 3), 243 + (x % 3), 255], i * 4);
    }
    expect(assessSubjectMatteConfidenceV1({ ...f, method })).toBe('high');
  });
  it('measures only exterior background when the subject touches the frame', () => {
    const f = fixture();
    for (let y = 0; y < 10; y += 1) for (let x = 20; x < 80; x += 1) {
      const i = y * f.width + x;
      f.subjectAlpha[i] = 255;
      f.rgba.set([192, 132, 106, 255], i * 4);
    }
    for (let y = 30; y < 46; y += 1) for (let x = 40; x < 56; x += 1) {
      const i = y * f.width + x;
      f.subjectAlpha[i] = 0;
      f.rgba.set([240, 242, 244, 255], i * 4);
    }
    expect(assessSubjectMatteConfidenceV1(f)).toBe('high');
  });
  it('does not exempt a hole whose colour also matches its surrounding subject', () => {
    const f = fixture();
    for (let i = 0; i < f.subjectAlpha.length; i += 1) f.rgba.set([240, 242, 244, 255], i * 4);
    for (let y = 30; y < 36; y += 1) f.subjectAlpha.fill(0, y * f.width + 40, y * f.width + 46);
    expect(assessSubjectMatteConfidenceV1(f)).toBe('low');
  });
  it('does not treat a busy exterior colour average as proof of background', () => {
    const f = fixture();
    for (let i = 0; i < f.subjectAlpha.length; i += 1) {
      if (!f.subjectAlpha[i]) f.rgba.set(i % 2 ? [30, 10, 15, 255] : [250, 242, 244, 255], i * 4);
    }
    for (let y = 30; y < 36; y += 1) f.subjectAlpha.fill(0, y * f.width + 40, y * f.width + 46);
    expect(assessSubjectMatteConfidenceV1(f)).toBe('low');
  });
  it('keeps subject-coloured defects flagged alongside a larger correct gap', () => {
    const f = fixture();
    for (let y = 50; y < 70; y += 1) for (let x = 40; x < 60; x += 1) {
      const i = y * f.width + x;
      f.subjectAlpha[i] = 0;
      f.rgba.set([240, 242, 244, 255], i * 4);
    }
    for (let y = 30; y < 36; y += 1) f.subjectAlpha.fill(0, y * f.width + 40, y * f.width + 46);
    expect(assessSubjectMatteConfidenceV1(f)).toBe('low');
  });
  it('requires a check for enclosed cheek holes even when a face is detected', () => {
    const f = fixture();
    expect(assessSubjectMatteConfidenceV1(f)).toBe('high');
    for (let y = 30; y < 36; y += 1) f.subjectAlpha.fill(0, y * f.width + 40, y * f.width + 46);
    expect(subjectMatteInteriorHoleFraction(f.width, f.height, f.subjectAlpha)).toBeCloseTo(36 / 4800);
    expect(assessSubjectMatteConfidenceV1(f)).toBe('low');
    expect(assessSubjectMatteConfidenceV1({ ...f, method: 'plain-background' })).toBe('low');
  });
  it('ignores isolated specks but still checks subject-coloured cuts connected to the frame', () => {
    const f = fixture();
    for (const index of [3040, 3050, 3060, 4040, 4050]) f.subjectAlpha[index] = 0;
    expect(assessSubjectMatteConfidenceV1(f)).toBe('high');
    for (let y = 0; y < 36; y += 1) f.subjectAlpha.fill(0, y * f.width + 40, y * f.width + 46);
    expect(subjectMatteInteriorHoleFraction(f.width, f.height, f.subjectAlpha)).toBe(0);
    expect(assessSubjectMatteConfidenceV1(f)).toBe('low');
  });
});


it('flags small connected holes without adding isolated sampling specks to their area', () => {
  const width = 768, height = 512;
  const subjectAlpha = new Uint8Array(width * height);
  for (let y = 10; y < 502; y += 1) subjectAlpha.fill(255, y * width + 100, y * width + 668);
  for (let y = 100; y < 108; y += 1) subjectAlpha.fill(0, y * width + 350, y * width + 358);
  const fraction = subjectMatteInteriorHoleFraction(width, height, subjectAlpha);
  expect(fraction).toBeGreaterThan(0.0002);
  expect(fraction).toBeLessThan(0.0015);
  expect(assessSubjectMatteConfidenceV1({ width, height, subjectAlpha, rgba: new Uint8Array(width * height * 4), method: 'portrait', hasFace: true })).toBe('low');
});


it('requires review of a contrast recovery even when its geometry, colour separation and face estimate look convincing', () => {
  const width = 100, height = 80, rgba = new Uint8Array(width * height * 4).fill(255), subjectAlpha = new Uint8Array(width * height);
  for (let y = 15; y < 65; y += 1) for (let x = 25; x < 75; x += 1) {
    subjectAlpha[y * width + x] = 255; rgba.set([20, 20, 20, 255], (y * width + x) * 4);
  }
  for (const hasFace of [false, true]) expect(assessSubjectMatteConfidenceV1({ width, height, rgba, subjectAlpha, method: 'contrast', hasFace })).toBe('low');
});

describe('subjectCutoutRefinement.labelHoles', () => {
  const W = 240, H = 240;
  type Patch = { readonly cx: number; readonly cy: number; readonly inside: (dx: number, dy: number) => boolean };

  /** A cabinet on a plain backdrop with patches of the backdrop's colour, each drawn at 8x8 samples a pixel and cut out of the matte. */
  function scene(patches: readonly Patch[], backdrop: number, body: number) {
    const rgba = new Uint8Array(W * H * 4).fill(255), alpha = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, product = x >= 20 && x < 220 && y >= 20 && y < 220;
      let cover = 0;
      for (const { cx, cy, inside } of patches) for (let s = 0; s < 64; s++) if (inside(x + (s % 8 + 0.5) / 8 - cx, y + (Math.floor(s / 8) + 0.5) / 8 - cy)) cover += 1 / 64;
      // Every fifth patch pixel is off the backdrop's colour, as JPEG leaves it: the strict backdrop test then refuses the hole.
      const value = product ? Math.round(body + (backdrop - body) * Math.min(cover, (x + 2 * y) % 5 ? 1 : 0.8)) : backdrop;
      rgba.fill(value, i * 4, i * 4 + 3);
      alpha[i] = product && cover < 0.75 ? 255 : 0;
    }
    return { rgba, alpha };
  }
  const plate = (cx: number, cy: number, w: number, h: number, skew = 0): Patch => ({ cx, cy, inside: (x, y) => Math.abs(x) < w / 2 && Math.abs(y - x * skew) < h / 2 });
  const disc = (cx: number, cy: number, r: number): Patch => ({ cx, cy, inside: (x, y) => x * x + y * y < r * r });
  const diamond = (cx: number, cy: number, r: number): Patch => ({ cx, cy, inside: (x, y) => Math.abs(x) + Math.abs(y) < r });

  describe.each([['white', 255, 190], ['grey', 200, 110], ['dark', 40, 140]] as const)('punched patches on a %s backdrop', (_name, backdrop, body) => {
    it.each([['level', plate(80.2, 60.4, 6, 3)], ['in perspective', plate(80.2, 60.4, 5, 3, -0.2)]])('gives back a name plate drawn %s', (_shape, patch) => {
      const { rgba, alpha } = scene([patch], backdrop, body);
      expect(subjectMatteInteriorHoleFraction(W, H, alpha, rgba)).toBeGreaterThanOrEqual(0.0002);
      const restored = restorePunchedLabels(W, H, alpha, rgba)!;
      expect(subjectMatteInteriorHoleFraction(W, H, restored, rgba)).toBe(0);
      expect(restored[60 * W + 80]).toBe(255);
    });

    it.each([
      ['a round opening', [disc(80.3, 60.2, 2.6)]],
      ['a drilled hole', [disc(80, 60, 2.2)]],
      ['a lattice opening', [diamond(80.3, 60.2, 3.2)]],
      ['a rectangular gap too large to be a plate', [plate(120, 120, 30, 20)]],
    ])('changes nothing for %s', (_name2, patches) => {
      const { rgba, alpha } = scene(patches, backdrop, body);
      expect(subjectMatteInteriorHoleFraction(W, H, alpha, rgba)).toBeGreaterThan(0);
      expect(restorePunchedLabels(W, H, alpha, rgba)).toBeNull();
    });

    it('gives back every plate of a bank of doors', () => {
      const { rgba, alpha } = scene(Array.from({ length: 4 }, (_, i) => plate(40.2 + i * 25, 60.4, 9, 4)), backdrop, body);
      expect(subjectMatteInteriorHoleFraction(W, H, restorePunchedLabels(W, H, alpha, rgba)!, rgba)).toBe(0);
    });

    it('changes nothing for the openings of a rack, rectangular but close together', () => {
      const { rgba, alpha } = scene(Array.from({ length: 12 }, (_, i) => plate(60.5 + i % 4 * 10, 60.5 + Math.floor(i / 4) * 10, 7, 7)), backdrop, body);
      expect(restorePunchedLabels(W, H, alpha, rgba)).toBeNull();
    });

    it('gives back a plate and leaves the round opening beside it open', () => {
      const { rgba, alpha } = scene([plate(60.2, 60.4, 5, 3), disc(100.3, 60.2, 2.6)], backdrop, body);
      const restored = restorePunchedLabels(W, H, alpha, rgba)!;
      expect([restored[60 * W + 60], restored[60 * W + 100]]).toEqual([255, 0]);
    });

    it('changes nothing for a gap beside the exterior, which the matte closing pinched off', () => {
      const { rgba, alpha } = scene([plate(80.2, 216.5, 5, 3)], backdrop, body);
      expect(restorePunchedLabels(W, H, alpha, rgba)).toBeNull();
    });
  });

  it('reads a hole with its soft edge: one 4 px across and off the pixel grid is still round', () => {
    const { rgba, alpha } = scene([disc(80.5, 60.25, 1.9)], 255, 190);
    expect(subjectMatteInteriorHoleFraction(W, H, alpha, rgba)).toBeGreaterThan(0);
    expect(restorePunchedLabels(W, H, alpha, rgba)).toBeNull();
  });
});

describe('subjectCutoutRefinement.pinchedGap', () => {
  const W = 120, H = 120;

  /** A dark product on white whose matte encloses one small gap. Gap pixels carry JPEG-like ringing beside the dark edge. */
  function scene(gap: { x: number; y: number }, ringing: readonly (readonly [number, number, number])[]) {
    const rgba = new Uint8Array(W * H * 4).fill(255);
    const alpha = new Uint8Array(W * H);
    const product = (x: number, y: number) => x >= 30 && x < 90 && y >= 20 && y < 100;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (product(x, y)) { rgba.set([20, 70, 100, 255], i * 4); alpha[i] = 255; }
    }
    // A 3x3 white gap inside the matte, with a few noisy pixels.
    let k = 0;
    for (let y = gap.y; y < gap.y + 3; y++) for (let x = gap.x; x < gap.x + 3; x++) {
      const i = y * W + x;
      alpha[i] = 0;
      rgba.set([...(ringing[k++ % ringing.length] ?? [253, 253, 253]), 255], i * 4);
    }
    return { rgba, alpha };
  }

  const RINGING = [[244, 248, 255], [245, 255, 255], [253, 252, 253], [252, 254, 252], [255, 252, 255], [250, 254, 255]] as const;

  describe('interior hole fraction: backdrop gaps pinched off by the matte', () => {
    it('treats a noisy backdrop gap beside the exterior as backdrop', () => {
      // The gap sits one pixel inside the product's bottom edge, as a gap between legs pinched by the closing.
      const { rgba, alpha } = scene({ x: 50, y: 96 }, RINGING);
      expect(subjectMatteInteriorHoleFraction(W, H, alpha, rgba)).toBe(0);
    });

    it('still counts the same white patch deep inside the product (a label, not backdrop)', () => {
      const { rgba, alpha } = scene({ x: 58, y: 58 }, RINGING);
      expect(subjectMatteInteriorHoleFraction(W, H, alpha, rgba)).toBeGreaterThan(0);
    });

    it('keeps a clean deep white patch counted as backdrop exactly as before (unchanged strict rule)', () => {
      const { rgba, alpha } = scene({ x: 58, y: 58 }, [[254, 254, 254]]);
      expect(subjectMatteInteriorHoleFraction(W, H, alpha, rgba)).toBe(0);
    });
  });
});
