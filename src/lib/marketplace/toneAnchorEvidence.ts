import { encodeLinear, linearLuma709, SRGB8_TO_LINEAR, percentileSorted } from './color';
import { compactHardware } from './toneCompactHardware';
import { dilate, erode, labelComponents, type MaskComponent } from './morphology';

export type ToneRgb = readonly [number, number, number];
export type ToneAnchorKind = 'backdrop' | 'hardware' | 'compact-hardware' | 'neutral-hardware' | 'glint';
export interface ToneAnchor {
  readonly kind: ToneAnchorKind;
  readonly pixels: number;
  readonly luminance: number;
  readonly neutralRgb: ToneRgb;
  readonly canExp: boolean;
  readonly canWb: true;
}

export interface ToneAnchorEvidence {
  readonly anchors: readonly ToneAnchor[];
  readonly bodyRgb: ToneRgb | null;
  readonly frameKind: 'product' | 'unverified';
  readonly excludedRegions?: readonly ToneAnchorRegion[];
}

export type ToneAnchorRegion = readonly [left: number, top: number, right: number, bottom: number];

export interface ToneAnchorDiagnostic {
  width: number;
  height: number;
  backdrop: { uniformFraction: number; count: number; low: number; high: number } | null;
  clippedSweep: boolean;
  satLimit: number;
  minComponent: number;
  maxComponent: number;
  minHardware: number;
  maxHardware: number;
  minGlint: number;
  maxGlint: number;
  hardwarePixels: number;
  glintPixels: number;
  components: readonly MaskComponent[];
  interior: Uint8Array;
  sweep: Uint8Array;
  neutralMaterial: Uint8Array;
  hardware: Uint8Array;
  glints: Uint8Array;
  compact: Uint8Array | null;
}

interface AnchorInput {
  readonly rgba: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly subjectAlpha: Uint8Array | null;
  readonly backdrop?: {
    readonly uniformFraction: number;
    readonly cleanSweep?: Uint8Array;
  };
}

export const luma = ([r, g, b]: ToneRgb): number => linearLuma709(r, g, b);
export function meanOne(rgb: ToneRgb): ToneRgb {
  const mean = (rgb[0] + rgb[1] + rgb[2]) / 3;
  return mean > 0 ? [rgb[0] / mean, rgb[1] / mean, rgb[2] / mean] : [1, 1, 1];
}
const saturation = (rgb: ToneRgb): number => 1 - Math.min(...rgb) / Math.max(1e-6, ...rgb);

function grid(input: AnchorInput) {
  const scale = Math.min(1, 600 / Math.max(input.width, input.height));
  const width = Math.max(1, Math.round(input.width * scale));
  const height = Math.max(1, Math.round(input.height * scale));
  const subject = new Uint8Array(width * height);
  const sweep = new Uint8Array(subject.length);
  const rgba = new Uint8Array(subject.length * 4);
  const luma8 = new Uint8Array(subject.length);
  for (let y = 0; y < height; y++) {
    const sy = Math.floor((y + 0.5) * input.height / height);
    for (let x = 0; x < width; x++) {
      const source = sy * input.width + Math.floor((x + 0.5) * input.width / width);
      const i = y * width + x;
      const p = source * 4;
      const r = input.rgba[p]!, g = input.rgba[p + 1]!, b = input.rgba[p + 2]!;
      rgba[i * 4] = r;
      rgba[i * 4 + 1] = g;
      rgba[i * 4 + 2] = b;
      luma8[i] = Math.round((54 * r + 183 * g + 19 * b) / 256);
      subject[i] = Number(input.subjectAlpha![source]! >= 220);
      sweep[i] = Number(input.rgba[p + 3]! >= 250
        && (input.backdrop?.cleanSweep ? input.backdrop.cleanSweep[source] : input.subjectAlpha![source]! < 8));
    }
  }
  return { width, height, subject, sweep, rgba, luma8 };
}

function cornerBadge(component: MaskComponent, largest: MaskComponent, width: number, height: number): boolean {
  const { x, y, width: w, height: h } = component.box;
  return component.pixels < 0.35 * largest.pixels
    && (x >= 0.68 * width || x + w <= 0.32 * width)
    && (y >= 0.82 * height || y + h <= 0.18 * height);
}

function filteredSubject(mask: Uint8Array, width: number, height: number) {
  const { labels, components } = labelComponents(mask, width, height);
  const largest = components.reduce<MaskComponent | undefined>((best, part) => !best || part.pixels > best.pixels ? part : best, undefined);
  if (!largest || largest.touchesFrame) return null;
  const excluded = components.filter(part => cornerBadge(part, largest, width, height));
  const excludedIds = new Set(excluded.map(part => part.id));
  const accepted = new Set(components.filter(part =>
    part.pixels >= 0.05 * largest.pixels && !part.touchesFrame && !excludedIds.has(part.id),
  ).map(part => part.id));
  for (let i = 0; i < mask.length; i++) mask[i] = Number(accepted.has(labels[i]!));
  return excluded.filter(part => part.pixels >= 0.005 * largest.pixels).map(({ box }): ToneAnchorRegion => [
    Math.max(0, box.x - 2) / width, Math.max(0, box.y - 2) / height,
    Math.min(width, box.x + box.width + 2) / width, Math.min(height, box.y + box.height + 2) / height,
  ]);
}

function rgbMedian(rgba: Uint8Array, mask: Uint8Array, selected?: (i: number) => boolean) {
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let count = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || (selected && !selected(i))) continue;
    count++;
    for (let c = 0; c < 3; c++) {
      const channel = hist[c]!;
      const code = rgba[i * 4 + c]!;
      channel[code] = channel[code]! + 1;
    }
  }
  const rgb = hist.map(channel => {
    let accumulated = 0;
    let code = 0;
    while (code < 255 && (accumulated += channel[code]!) < Math.ceil(count / 2)) code++;
    return code;
  }) as [number, number, number];
  return { count, rgb, linear: [SRGB8_TO_LINEAR[rgb[0]]!, SRGB8_TO_LINEAR[rgb[1]]!, SRGB8_TO_LINEAR[rgb[2]]!] as ToneRgb };
}

export function measureToneBackdrop(rgba: Uint8Array, sweep: Uint8Array, width: number, height: number) {
  const { count, rgb, linear } = rgbMedian(rgba, erode(sweep, width, height, 2));
  const low = Math.min(...rgb), high = Math.max(...rgb);
  const qualified = count >= 64 && low >= 140 && high - low <= 38;
  const anchor: ToneAnchor | null = qualified && high <= 250
    ? { kind: 'backdrop', pixels: count, luminance: luma(linear), neutralRgb: meanOne(linear), canExp: true, canWb: true }
    : null;
  return { count, low, high, anchor, clipped: count >= 64 && low >= 252, appearance: qualified ? linear : null };
}

// Two separable sliding extrema keep metallic-contrast measurement independent of the window area.
function localExtrema(source: Uint8Array, width: number, height: number, radius: number, maximum: boolean): Uint8Array {
  const horizontal = new Uint8Array(source.length);
  const result = new Uint8Array(source.length);
  const queue = new Int32Array(Math.max(width, height));
  const pass = (input: Uint8Array, output: Uint8Array, length: number, step: number, offset: number) => {
    let head = 0, tail = 0, next = 0;
    for (let i = 0; i < length; i++) {
      while (head < tail && queue[head]! < i - radius) head++;
      while (next < Math.min(length, i + radius + 1)) {
        const incoming = input[offset + next * step]!;
        while (head < tail && (maximum ? input[offset + queue[tail - 1]! * step]! <= incoming
          : input[offset + queue[tail - 1]! * step]! >= incoming)) tail--;
        queue[tail++] = next++;
      }
      output[offset + i * step] = input[offset + queue[head]! * step]!;
    }
  };
  for (let y = 0; y < height; y++) pass(source, horizontal, width, 1, y * width);
  for (let x = 0; x < width; x++) pass(horizontal, result, height, width, x);
  return result;
}

function glintPeak(luma8: Uint8Array, width: number, height: number, i: number, radius: number): boolean {
  const x = i % width, y = (i - x) / width;
  const left = Math.max(0, x - radius), right = Math.min(width - 1, x + radius);
  const top = Math.max(0, y - radius), bottom = Math.min(height - 1, y + radius);
  const needed = Math.floor((right - left + 1) * (bottom - top + 1) / 2) + 1;
  const threshold = luma8[i]! - 26;
  let lower = 0;
  for (let yy = top; yy <= bottom; yy++) {
    for (let xx = left; xx <= right; xx++) {
      if (luma8[yy * width + xx]! <= threshold && ++lower >= needed) return true;
    }
  }
  return false;
}

export function extractToneAnchors(input: AnchorInput, diagnose?: (data: ToneAnchorDiagnostic) => void): ToneAnchorEvidence {
  if (!input.subjectAlpha) return { anchors: [], bodyRgb: null, frameKind: 'unverified' };
  const { width, height, rgba, sweep, luma8, subject } = grid(input);
  const excludedRegions = filteredSubject(subject, width, height);
  if (!excludedRegions) return { anchors: [], bodyRgb: null, frameKind: 'unverified' };
  const area = subject.reduce((sum, value) => sum + value, 0);
  const short = Math.min(width, height);
  const body = rgbMedian(rgba, erode(subject, width, height, Math.max(3, Math.min(6, short / 140))));
  if (body.count < 64 || area > 0.92 * subject.length) return { anchors: [], bodyRgb: null, frameKind: 'unverified' };
  const bodySat = saturation(body.linear), bodyY = luma(body.linear);
  const anchors: ToneAnchor[] = [];
  let backdropStats: ToneAnchorDiagnostic['backdrop'] = null;
  let clippedSweep = false;

  if (input.backdrop && input.backdrop.uniformFraction >= 0.85) {
    const backdrop = measureToneBackdrop(rgba, sweep, width, height);
    backdropStats = { uniformFraction: input.backdrop.uniformFraction, count: backdrop.count, low: backdrop.low, high: backdrop.high };
    clippedSweep = backdrop.clipped;
    if (backdrop.anchor) anchors.push(backdrop.anchor);
  }

  const deepRadius = Math.max(8, Math.min(12, short / 70));
  // Vendor cutouts sometimes include a pale fringe in the supplied subject matte. Use the
  // visible clipped exterior as a second inset source before accepting metallic contrast.
  const opaqueInterior = clippedSweep ? Uint8Array.from(subject, (coverage, i) => {
    const p = i * 4;
    return Number(coverage && Math.min(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!) < 250);
  }) : subject;
  // The contrast window must stay in the inset too. Otherwise a bevel can qualify as a
  // metallic patch solely because its high-contrast neighbourhood sees the silhouette.
  const interior = erode(opaqueInterior, width, height, deepRadius + 7);
  const localMin = localExtrema(luma8, width, height, 5, false);
  const localMax = localExtrema(luma8, width, height, 5, true);
  const glintMin = localExtrema(luma8, width, height, 7, false);
  const metal = new Uint8Array(subject.length);
  const neutralMaterial = new Uint8Array(subject.length);
  const glints = new Uint8Array(subject.length);
  const lum = new Float32Array(subject.length);
  const satLimit = bodySat >= 0.22 ? Math.min(0.26, 0.58 * bodySat) : 0.18;
  for (let i = 0; i < interior.length; i++) {
    if (!interior[i]) continue;
    const p = i * 4;
    const r8 = rgba[p]!, g8 = rgba[p + 1]!, b8 = rgba[p + 2]!;
    const min8 = Math.min(r8, g8, b8), max8 = Math.max(r8, g8, b8);
    if (min8 < 24 || max8 > 248) continue;
    const r = SRGB8_TO_LINEAR[r8]!, g = SRGB8_TO_LINEAR[g8]!, b = SRGB8_TO_LINEAR[b8]!;
    if (Math.abs(g - (r + b) / 2) > 0.11 * (r + g + b) / 3) continue;
    const sat = 1 - Math.min(r, g, b) / Math.max(r, g, b);
    const y = linearLuma709(r, g, b);
    lum[i] = y;
    neutralMaterial[i] = Number(sat <= satLimit && max8 <= 246 && y >= 0.09 && y <= 0.86);
    metal[i] = Number(neutralMaterial[i] && localMax[i]! - localMin[i]! >= 65);
    if (sat <= 0.24 && y >= 0.22 && luma8[i]! - glintMin[i]! >= 26 && glintPeak(luma8, width, height, i, 7)) glints[i] = 1;
  }

  const blobs = labelComponents(dilate(metal, width, height, 2), width, height);
  const neutralBody = bodySat < 0.18 && bodyY >= 0.14;
  const cap = area * (neutralBody ? 0.06 : 0.18);
  const areaScale = (Math.max(width, height) / 600) ** 2;
  const minComponent = Math.max(12, 30 * areaScale);
  const minHardware = Math.max(24, 300 * areaScale), maxHardware = 0.22 * area;
  const minGlint = Math.max(16, 150 * areaScale), maxGlint = 0.15 * area;
  const accepted = new Set(blobs.components.filter(part => part.pixels >= minComponent && part.pixels <= cap).map(part => part.id));
  const hardwareY: number[] = [];
  for (let i = 0; i < metal.length; i++) {
    // Contrast seeds locate a component. Sample its neutral interior as well as its edges.
    metal[i] = Number(neutralMaterial[i] && accepted.has(blobs.labels[i]!));
    if (metal[i]) hardwareY.push(lum[i]!);
  }
  if (hardwareY.length >= minHardware && hardwareY.length <= maxHardware) {
    hardwareY.sort((a, b) => a - b);
    const lo = percentileSorted(hardwareY, 0.4), hi = percentileSorted(hardwareY, 0.9);
    const trimmed = rgbMedian(rgba, metal, i => lum[i]! >= lo && lum[i]! <= hi);
    anchors.push({ kind: 'hardware', pixels: hardwareY.length, luminance: luma(trimmed.linear),
      neutralRgb: meanOne(trimmed.linear), canExp: (bodySat >= 0.22 || bodyY < 0.14) && hi >= 0.26, canWb: true });
  }

  if (neutralBody && bodyY <= 0.65) {
    const fixtures = new Set(blobs.components.filter(part => {
      const { width: w, height: h } = part.box;
      const longest = Math.max(w, h);
      return accepted.has(part.id) && longest <= 0.15 * short && Math.min(w, h) / longest >= 0.45;
    }).map(part => part.id));
    if (fixtures.size) {
      // A compact fixture can witness exposure on grey paint, where seams can dominate the broad hardware sample.
      const mask = new Uint8Array(metal.length);
      const values: number[] = [];
      for (let i = 0; i < metal.length; i++) {
        if (!metal[i] || !fixtures.has(blobs.labels[i]!)) continue;
        mask[i] = 1;
        values.push(lum[i]!);
      }
      if (values.length >= minHardware) {
        values.sort((a, b) => a - b);
        const lo = percentileSorted(values, 0.4), hi = percentileSorted(values, 0.9);
        const trimmed = rgbMedian(rgba, mask, i => lum[i]! >= lo && lum[i]! <= hi);
        anchors.push({ kind: 'neutral-hardware', pixels: values.length, luminance: luma(trimmed.linear),
          neutralRgb: meanOne(trimmed.linear), canExp: hi >= 0.20, canWb: true });
      }
    }
  }

  let compact: Uint8Array | null = null;
  if (clippedSweep) {
    // The matte can omit white reflections inside a product. Seal small
    // interior holes before finding the silhouette, without admitting rims
    // or openings connected to the backdrop.
    const holes = labelComponents(Uint8Array.from(subject, coverage => Number(!coverage)), width, height, 4);
    const enclosed = new Set(holes.components.filter(part => !part.touchesFrame && part.pixels <= 4096 * areaScale).map(part => part.id));
    const silhouette = Uint8Array.from(subject, (coverage, i) => Number(coverage || enclosed.has(holes.labels[i]!)));
    const core = erode(silhouette, width, height, deepRadius);
    const { labels, candidates } = compactHardware({ width, height, luma8, interior: core, bodyLuma8: encodeLinear(bodyY) });
    const acceptedLevels = new Map(candidates.map(({ component, lower, upper }) => [component.id, { lower, upper }]));
    if (acceptedLevels.size) {
      const mask = Uint8Array.from(core, (_, i) => {
        const window = acceptedLevels.get(labels[i]!);
        return Number(window !== undefined && luma8[i]! >= window.lower && luma8[i]! <= Math.min(window.upper, 246));
      });
      const sampled = rgbMedian(rgba, mask);
      if (sampled.count >= Math.max(24, 60 * areaScale) && saturation(sampled.linear) <= 0.27) {
        const oldHardware = anchors.findIndex(anchor => anchor.kind === 'hardware');
        if (oldHardware >= 0) anchors.splice(oldHardware, 1);
        anchors.push({ kind: 'compact-hardware', pixels: sampled.count, luminance: luma(sampled.linear),
          neutralRgb: meanOne(sampled.linear), canExp: true, canWb: true });
        compact = mask;
      }
    }
  }

  // Metal and its highlights share evidence. Keep glints as a fallback so they cannot cast a second hardware vote.
  if (!anchors.some(anchor => anchor.kind === 'hardware' || anchor.kind === 'compact-hardware')) {
    const glint = rgbMedian(rgba, glints);
    if (glint.count >= minGlint && glint.count <= maxGlint) {
      anchors.push({ kind: 'glint', pixels: glint.count, luminance: luma(glint.linear), neutralRgb: meanOne(glint.linear), canExp: false, canWb: true });
    }
  }
  if (diagnose) {
    diagnose({ width, height, backdrop: backdropStats, clippedSweep, satLimit, minComponent, maxComponent: cap,
      minHardware, maxHardware, minGlint, maxGlint, hardwarePixels: hardwareY.length,
      glintPixels: glints.reduce((sum, value) => sum + value, 0), components: blobs.components,
      interior, sweep, neutralMaterial, hardware: metal, glints, compact });
  }
  return { anchors, bodyRgb: body.linear, frameKind: 'product', excludedRegions };
}
