import { describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { renderGlareAffine, repairSpecularGlare } from './glareRepair';

interface Image { width: number; height: number; data: Uint8ClampedArray }

function noise(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x1_0000_0000 - 0.5;
  };
}

/** Builds a photo from a per-pixel linear diffuse colour and a specular veil `I = (1 − α)·S + α·white`. */
function render(width: number, height: number, diffuse: (x: number, y: number) => [number, number, number],
  veil: (x: number, y: number) => number = () => 0, seed = 7): { glared: Image; truth: Image; alpha: Float64Array } {
  const rand = noise(seed);
  const glared = new Uint8ClampedArray(width * height * 4);
  const truth = new Uint8ClampedArray(width * height * 4);
  const alpha = new Float64Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const s = diffuse(x, y);
    const a = Math.min(1, Math.max(0, veil(x, y)));
    alpha[i] = a;
    const grain = rand() * 1.5;
    for (let c = 0; c < 3; c++) {
      truth[i * 4 + c] = Math.round(Math.min(255, Math.max(0, encodeLinear(s[c]!) + grain)));
      glared[i * 4 + c] = Math.round(Math.min(255, Math.max(0, encodeLinear((1 - a) * s[c]! + a) + grain)));
    }
    truth[i * 4 + 3] = 255;
    glared[i * 4 + 3] = 255;
  }
  return { glared: { width, height, data: glared }, truth: { width, height, data: truth }, alpha };
}

const lin = (v: number) => SRGB8_TO_LINEAR[v]!;
const srgb = (r: number, g: number, b: number): [number, number, number] => [lin(r), lin(g), lin(b)];

function lab(data: ArrayLike<number>, i: number): [number, number, number] {
  const r = lin(data[i * 4]!), g = lin(data[i * 4 + 1]!), b = lin(data[i * 4 + 2]!);
  const X = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const Z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t: number) => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
}

function deltaE(a: ArrayLike<number>, b: ArrayLike<number>, i: number) {
  const p = lab(a, i), q = lab(b, i);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

function meanDeltaE(a: ArrayLike<number>, b: ArrayLike<number>, pick: (i: number) => boolean, count: number) {
  let sum = 0, n = 0;
  for (let i = 0; i < count; i++) if (pick(i)) { sum += deltaE(a, b, i); n++; }
  return sum / Math.max(1, n);
}

const luma = (data: ArrayLike<number>, i: number) =>
  0.2126 * lin(data[i * 4]!) + 0.7152 * lin(data[i * 4 + 1]!) + 0.0722 * lin(data[i * 4 + 2]!);

function unchangedWhere(before: Image, after: ArrayLike<number>, pick: (i: number) => boolean) {
  let changed = 0;
  for (let i = 0; i < before.width * before.height; i++) {
    if (!pick(i)) continue;
    for (let c = 0; c < 4; c++) if (before.data[i * 4 + c] !== after[i * 4 + c]) { changed++; break; }
  }
  return changed;
}

/** A glossy orange-red box with a soft shading ramp: the diffuse surface the glare sits on. */
const boxSurface = (width: number) => (x: number, y: number): [number, number, number] => {
  const shade = 0.85 + 0.3 * x / width - 0.05 * y / width;
  const base = srgb(196, 62, 38);
  return [base[0] * shade, base[1] * shade, base[2] * shade];
};

describe('repairSpecularGlare', () => {
  it('reduces a clipped specular hotspot on a coloured glossy box and recovers its colour', () => {
    const width = 200, height = 150, cx = 104, cy = 70;
    const hotspot = (x: number, y: number) => {
      const r = Math.hypot(x - cx, y - cy);
      return r < 6 ? 1 : Math.exp(-((r - 6) ** 2) / (2 * 8 ** 2));
    };
    const { glared, truth, alpha } = render(width, height, boxSurface(width), hotspot);
    const result = repairSpecularGlare(glared);
    const n = width * height;
    const inGlare = (i: number) => alpha[i]! > 0.05;
    const before = meanDeltaE(glared.data, truth.data, inGlare, n);
    const after = meanDeltaE(result.data, truth.data, inGlare, n);
    expect(result.report.detected).toBe(true);
    expect(before).toBeGreaterThan(25);
    // Hotspot reduced and the box colour recovered (CIE76 ΔE against the unglared truth).
    expect(after).toBeLessThan(6);
    expect(after).toBeLessThan(before * 0.2);
    const core = (i: number) => alpha[i] === 1;
    expect(meanDeltaE(result.data, truth.data, core, n)).toBeLessThan(8);
    // No writes away from the reflection.
    expect(unchangedWhere(glared, result.data, i => Math.hypot(i % width - cx, Math.floor(i / width) - cy) > 44)).toBe(0);
    expect(Array.from({ length: n }, (_, i) => result.data[i * 4 + 3])).toEqual(Array.from({ length: n }, () => 255));
  });

  it('leaves a white printed logo and off-white lettering on the box untouched', () => {
    const width = 200, height = 150;
    const box = boxSurface(width);
    const { glared } = render(width, height, (x, y) => {
      // A crisp white logo plate, an anti-aliased white disc and off-white lettering strokes: paint, not reflection.
      if (x >= 30 && x < 90 && y >= 30 && y < 60) return srgb(255, 255, 255);
      const disc = 14 - Math.hypot(x - 150, y - 45);
      if (disc > 0) {
        const t = Math.min(1, disc);
        const b = box(x, y);
        return [b[0] * (1 - t) + t * lin(250), b[1] * (1 - t) + t * lin(250), b[2] * (1 - t) + t * lin(250)];
      }
      if (y >= 95 && y < 120 && x >= 30 && x < 170 && ((x % 9) < 2 || (y >= 106 && y < 108))) return srgb(245, 243, 238);
      return box(x, y);
    });
    const result = repairSpecularGlare(glared);
    expect(result.report.detected).toBe(false);
    expect(Array.from(result.data)).toEqual(Array.from(glared.data));
  });

  it('leaves true white surfaces untouched: white backdrop, white product, coloured product beside white', () => {
    const width = 220, height = 160;
    const { glared } = render(width, height, (x, y) => {
      if (Math.hypot(x - 60, y - 80) < 34) return srgb(246, 246, 244);
      if (x >= 120 && x < 190 && y >= 40 && y < 130) return x < 155 ? srgb(120, 122, 126) : srgb(40, 90, 170);
      // Studio backdrop: near-white with a soft vignette.
      const v = Math.round(250 - 8 * Math.hypot(x - width / 2, y - height / 2) / width);
      return srgb(v, v, v - 1);
    });
    const result = repairSpecularGlare(glared);
    expect(result.report.detected).toBe(false);
    expect(Array.from(result.data)).toEqual(Array.from(glared.data));
  });

  it('leaves a soft-edged white product on a coloured backdrop and a brighter patch on a white surface untouched', () => {
    const width = 220, height = 160;
    const backdrop = srgb(70, 120, 90);
    const { glared } = render(width, height, (x, y) => {
      // A defocused white product: a soft rim, then a white body that is bright but not clipped.
      const r = Math.hypot(x - 70, y - 80);
      if (r < 40) {
        const t = Math.min(1, (40 - r) / 10);
        return [backdrop[0] * (1 - t) + lin(236) * t, backdrop[1] * (1 - t) + lin(236) * t, backdrop[2] * (1 - t) + lin(234) * t];
      }
      // A white card with a gently brighter patch: a white surface, nothing specular to separate.
      if (x >= 130 && x < 200 && y >= 30 && y < 130) {
        const glow = Math.exp(-(Math.hypot(x - 165, y - 80) ** 2) / (2 * 12 ** 2));
        const v = Math.round(226 + 29 * glow);
        return srgb(v, v, v - 2);
      }
      return backdrop;
    });
    const result = repairSpecularGlare(glared);
    expect(result.report.detected).toBe(false);
    expect(Array.from(result.data)).toEqual(Array.from(glared.data));
  });

  it('leaves a soft pale yellow print on a blue label untouched: its colour is not the surface under a white veil', () => {
    const width = 200, height = 150;
    const label = srgb(44, 86, 168);
    const pale = srgb(250, 230, 150);
    const { glared } = render(width, height, (x, y) => {
      const t = Math.exp(-(Math.hypot(x - 100, y - 75) ** 2) / (2 * 14 ** 2));
      return [label[0] * (1 - t) + pale[0] * t, label[1] * (1 - t) + pale[1] * t, label[2] * (1 - t) + pale[2] * t];
    });
    const result = repairSpecularGlare(glared);
    expect(result.report.detected).toBe(false);
    expect(result.report.refused['not-dichromatic']).toBe(1);
    expect(Array.from(result.data)).toEqual(Array.from(glared.data));
  });

  it('does not read grain on a white panel beside the box as glare', () => {
    const width = 400, height = 300;
    let seed = 1;
    const grainy = (glared: boolean) => {
      const data = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const i = (y * width + x) * 4;
        const r = Math.hypot(x - 260, y - 150);
        const a = glared ? (r < 10 ? 1 : Math.exp(-((r - 10) ** 2) / (2 * 14 ** 2))) : 0;
        const base = x < 120 ? [245, 245, 245] : [190, 70, 50];
        for (let c = 0; c < 3; c++) data[i + c] = encodeLinear((1 - a) * lin(base[c]! + ((seed >>> 24) % 5)) + a);
        data[i + 3] = 255;
      }
      return { width, height, data };
    };
    const clean = grainy(false);
    const untouched = repairSpecularGlare(clean);
    expect(untouched.report.candidates).toBe(0);
    expect(Array.from(untouched.data)).toEqual(Array.from(clean.data));
    const glared = grainy(true);
    const repaired = repairSpecularGlare(glared);
    expect(repaired.report.repaired).toBe(1);
    let far = 0;
    for (let i = 0; i < width * height; i++) {
      if (Math.hypot(i % width - 260, Math.floor(i / width) - 150) < 90) continue;
      if ([0, 1, 2].some(c => repaired.data[i * 4 + c] !== glared.data[i * 4 + c])) far++;
    }
    expect(far).toBe(0);
  });

  it('lifts a veiling glare over printed text so the lettering contrast comes back', () => {
    const width = 220, height = 160, cx = 110, cy = 80;
    const text = (x: number, y: number) => y >= 40 && y < 120 && x >= 40 && x < 180
      && (((y - 40) % 9) < 2 || ((x - 40) % 11 < 2 && ((y - 40) % 9) > 3 && ((y - 40) % 9) < 7));
    const label = srgb(44, 86, 168);
    const ink = srgb(18, 20, 34);
    const veil = (x: number, y: number) => 0.55 * Math.exp(-(Math.hypot(x - cx, y - cy) ** 2) / (2 * 22 ** 2));
    const { glared, truth, alpha } = render(width, height, (x, y) => text(x, y) ? ink : label, veil, 11);
    const result = repairSpecularGlare(glared);
    expect(result.report.detected).toBe(true);
    const n = width * height;
    const contrast = (data: ArrayLike<number>) => {
      let bg = 0, nb = 0, fg = 0, nf = 0;
      for (let i = 0; i < n; i++) {
        if (alpha[i]! < 0.3) continue;
        const x = i % width, y = Math.floor(i / width);
        if (text(x, y)) { fg += luma(data, i); nf++; }
        else if (!text(x - 1, y) && !text(x + 1, y) && !text(x, y - 1) && !text(x, y + 1)) { bg += luma(data, i); nb++; }
      }
      return bg / nb - fg / nf;
    };
    const truthContrast = contrast(truth.data);
    expect(contrast(glared.data)).toBeLessThan(truthContrast * 0.75);
    // Lettering contrast restored to at least 85% of the unglared label's.
    expect(contrast(result.data)).toBeGreaterThan(truthContrast * 0.85);
    const labelOnly = (i: number) => alpha[i]! > 0.1 && !text(i % width, Math.floor(i / width));
    expect(meanDeltaE(result.data, truth.data, labelOnly, n)).toBeLessThan(5);
    expect(unchangedWhere(glared, result.data, i => alpha[i]! < 0.002)).toBe(0);
  });

  it('replays the solved veil on the native grid so thin native lettering keeps its sharpness', () => {
    // Native 2× photo whose 1 px strokes blur away on the working grid.
    const width = 440, height = 320, cx = 220, cy = 160;
    const text = (x: number, y: number) => y >= 80 && y < 240 && x >= 80 && x < 360 && ((y - 80) % 12 === 0 || (x - 80) % 15 === 0);
    const label = srgb(44, 86, 168);
    const ink = srgb(18, 20, 34);
    const veil = (x: number, y: number) => 0.5 * Math.exp(-(Math.hypot(x - cx, y - cy) ** 2) / (2 * 44 ** 2));
    const native = render(width, height, (x, y) => text(x, y) ? ink : label, veil, 5);
    const working = boxDown(native.glared);
    const solved = repairSpecularGlare(working);
    expect(solved.report.detected).toBe(true);
    expect(solved.field).not.toBeNull();
    // Same grid: the field replays the working output exactly.
    const sameGrid = renderGlareAffine(working, solved.field!, x => x, y => y);
    expect(Array.from(sameGrid)).toEqual(Array.from(solved.data));
    const kept = renderGlareAffine(native.glared, solved.field!, x => (x + 0.5) / 2 - 0.5, y => (y + 0.5) / 2 - 0.5);
    const n = width * height;
    let truthInk = 0, keptInk = 0, glaredInk = 0, count = 0;
    for (let i = 0; i < n; i++) {
      if (native.alpha[i]! < 0.3 || !text(i % width, Math.floor(i / width))) continue;
      truthInk += luma(native.truth.data, i);
      keptInk += luma(kept, i);
      glaredInk += luma(native.glared.data, i);
      count++;
    }
    // Native 1 px ink under the veil comes back nearly as dark as the unglared print.
    expect(keptInk / count).toBeLessThan(truthInk / count + 0.02);
    expect(glaredInk / count).toBeGreaterThan(truthInk / count + 0.15);
    const labelOnly = (i: number) => native.alpha[i]! > 0.1 && !text(i % width, Math.floor(i / width))
      && !text(i % width + 1, Math.floor(i / width)) && !text(i % width - 1, Math.floor(i / width))
      && !text(i % width, Math.floor(i / width) + 1) && !text(i % width, Math.floor(i / width) - 1);
    expect(meanDeltaE(kept, native.truth.data, labelOnly, n)).toBeLessThan(5);
  });
});

function boxDown(image: Image): Image {
  const width = image.width / 2, height = image.height / 2;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    for (let c = 0; c < 4; c++) {
      let sum = 0;
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const v = image.data[((2 * y + dy) * image.width + 2 * x + dx) * 4 + c]!;
        sum += c === 3 ? v : lin(v);
      }
      data[(y * width + x) * 4 + c] = c === 3 ? Math.round(sum / 4) : encodeLinear(sum / 4);
    }
  }
  return { width, height, data };
}
