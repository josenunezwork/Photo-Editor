// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { MAX_ASK_SET_PHOTOS } from '@/ui/automation/agentRun/creative/partner/askSetProjectScope';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { DEFAULT_CONSISTENCY_SETTINGS, type ConsistencySettings } from '@/lib/library/projectConsistencyStore';
import { MAX_FIX_PHOTOS } from '@/lib/shell/askSetFixRequest';
import { consistencyFix } from './consistencyFixes';
import { consistencyReport, type ConsistencyKind, type ConsistencyPhoto } from './consistencyFindings';
import { measureConsistencyPhoto } from './consistencyMeasurement';

type Rgb = readonly [number, number, number];
interface Drawing {
  readonly seed: number;
  readonly width?: number;
  readonly height?: number;
  readonly backdrop?: Rgb;
  readonly product?: Rgb;
  /** The product's share of the tighter side, and its centre. */
  readonly fill?: number;
  readonly center?: readonly [number, number];
  /** Width over height of the product. */
  readonly ratio?: number;
  readonly round?: boolean;
  readonly blur?: number;
  readonly light?: number;
  readonly cast?: Rgb;
  readonly falloff?: number;
  readonly scene?: boolean;
  readonly sourceScale?: number;
}

const toLinear = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const toByte = (v: number) => Math.round(255 * Math.min(1, Math.max(0, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)));

/** A product on a backdrop: gray body, a colored label, dark trim, a soft floor shadow, noise, then light and cast over all of it. */
function draw(input: Drawing) {
  const { seed, width = 600, height = 600, backdrop = [246, 246, 245], product = [150, 150, 152], fill = 0.72, center = [0.5, 0.5], ratio = 1,
    round = false, blur = 0, light = 0, cast = [1, 1, 1], falloff = 0, scene = false, sourceScale = 3 } = input;
  let state = (seed * 7919 + 13) >>> 0;
  const random = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 2 ** 32; };
  let data = new Float32Array(width * height * 3);
  const scale = Math.min(width * fill / ratio, height * fill);
  const w = scale * ratio / 2, h = scale / 2, cx = center[0] * width, cy = center[1] * height;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const dx = (x - cx) / w, dy = (y - cy) / h, at = (y * width + x) * 3;
    const inside = round ? dx * dx + dy * dy <= 1 : Math.abs(dx) <= 1 && Math.abs(dy) <= 1;
    let rgb: Rgb = backdrop.map(c => c * (1 - falloff * (y / height))) as unknown as Rgb;
    if (scene) rgb = (Math.floor(x / 47) + Math.floor(y / 61)) % 2 ? [120 + x / 8, 100, 84] : [58, 92 + y / 7, 130];
    if (!inside && !scene) { const s = Math.exp(-((dx / 0.9) ** 2) - (((y - cy - h) / (h * 0.08)) ** 2)) * 0.25; rgb = rgb.map(c => c * (1 - s)) as unknown as Rgb; }
    if (inside) {
      const label = Math.abs(dx) < 0.4 && Math.abs(dy) < 0.25, trim = Math.abs(dy - 0.6) < 0.05;
      rgb = trim ? [24, 24, 26] : label ? [200 - seed % 5 * 30, 60 + seed % 7 * 20, 70 + seed % 3 * 50] : product.map(c => c * (1 - 0.12 * dx)) as unknown as Rgb;
    }
    for (let c = 0; c < 3; c++) data[at + c] = rgb[c]! + (random() - 0.5) * 3;
  }
  for (let pass = 0; pass < blur; pass++) for (const step of [3, width * 3]) {
    const next = data.slice();
    for (let i = step * 2; i < data.length - step * 2; i++) next[i] = (data[i - step * 2]! + data[i - step]! + data[i]! + data[i + step]! + data[i + step * 2]!) / 5;
    data = next;
  }
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    for (let c = 0; c < 3; c++) out[i * 4 + c] = toByte(toLinear(Math.min(255, Math.max(0, data[i * 3 + c]!)) * cast[c]!) * 2 ** light);
    out[i * 4 + 3] = 255;
  }
  return { width, height, data: out, sourceWidth: width * sourceScale, sourceHeight: height * sourceScale };
}
const measured = (refId: string, raster: ReturnType<typeof draw>): ConsistencyPhoto => ({
  refId, sourceKey: 'v1', measurement: measureConsistencyPhoto(raster, downsamplePixelBuffer(raster, 320), raster.sourceWidth, raster.sourceHeight),
});
const photo = (refId: string, input: Drawing) => measured(refId, draw(input));

const PRODUCTS: readonly Partial<Drawing>[] = [
  { product: [150, 150, 152] }, { product: [38, 38, 40], ratio: 0.6 }, { product: [214, 214, 212], round: true }, { product: [170, 60, 48], ratio: 1.4 },
  { product: [40, 78, 140], round: true }, { product: [196, 160, 110], ratio: 0.8 }, { product: [96, 128, 84] }, { product: [120, 122, 126], ratio: 1.7 },
];
/** Twelve different products shot the same way, with the small differences any real shoot has. */
const CLEAN = Array.from({ length: 12 }, (_, i): Drawing => ({
  seed: i + 1, ...PRODUCTS[i % PRODUCTS.length], fill: 0.72 + (i % 5 - 2) * 0.02, center: [0.5 + (i % 3 - 1) * 0.015, 0.5 + (i % 4 - 1.5) * 0.015],
  backdrop: [246 - i % 4, 246 - i % 4, 245 - i % 3], light: (i % 3 - 1) * 0.03,
}));
const clean = CLEAN.map((input, i) => photo(`clean-${i}`, input));
const report = (photos: readonly ConsistencyPhoto[], settings: ConsistencySettings = DEFAULT_CONSISTENCY_SETTINGS) => consistencyReport(photos, settings);
const kinds = (photos: readonly ConsistencyPhoto[], settings?: ConsistencySettings) =>
  Object.fromEntries(report(photos, settings).groups.map(group => [group.kind, group.refIds]));

describe('Check Consistency findings', () => {
  it('raises nothing on a clean set of different products', () => {
    expect(kinds(clean)).toEqual({});
    expect(report(clean).score).toBe(100);
  });

  it('raises nothing on a clean set shot on a gray, a colored or a lit-from-above backdrop', () => {
    for (const change of [{ backdrop: [178, 178, 180] as Rgb }, { backdrop: [214, 196, 170] as Rgb }, { falloff: 0.08 }]) {
      expect(kinds(CLEAN.slice(0, 8).map((input, i) => photo(`c${i}`, { ...input, ...change })))).toEqual({});
    }
  });

  const outliers: readonly [ConsistencyKind, Partial<Drawing>][] = [
    ['darker', { light: -0.7 }],
    ['background', { backdrop: [206, 206, 205], product: [250, 250, 250] }],
    ['background', { backdrop: [120, 160, 210] }],
    ['warm', { cast: [1, 0.96, 0.88] }],
    ['cool', { cast: [0.88, 0.95, 1] }],
    ['green', { cast: [0.93, 1, 0.93] }],
    ['uneven', { falloff: 0.24 }],
    ['scene', { scene: true }],
    ['small', { fill: 0.42 }],
    ['large', { fill: 0.94, center: [0.5, 0.5] }],
    ['off-center', { center: [0.38, 0.5], fill: 0.64 }],
    ['cropped', { center: [0.72, 0.5] }],
    ['shape', { width: 600, height: 400 }],
    ['low-pixels', { sourceScale: 1.2 }],
    ['soft', { blur: 3 }],
  ];
  it.each(outliers)('finds a seeded %s photo and nothing else (%o)', (kind, change) => {
    const seeded = [0, 4, 7].map(i => photo(`odd-${i}`, { ...CLEAN[i]!, ...change }));
    const found = kinds([...clean, ...seeded]);
    expect(found).toEqual({ [kind]: ['odd-0', 'odd-4', 'odd-7'] });
  });

  it('finds the bright photos of a gray set', () => {
    const gray = CLEAN.map((input, i) => photo(`g${i}`, { ...input, backdrop: [170, 170, 170], product: [90, 90, 92] }));
    const bright = photo('odd', { ...CLEAN[0]!, backdrop: [170, 170, 170], product: [90, 90, 92], light: 0.7 });
    expect(kinds([...gray, bright])).toEqual({ brighter: ['odd'] });
  });

  it('calls no photo wrong for a trait the set does not share', () => {
    const colors: Rgb[] = [[246, 246, 246], [40, 40, 44], [210, 120, 90], [90, 150, 200], [120, 180, 120], [230, 200, 60]];
    const mixed = colors.map((backdrop, i) => photo(`m${i}`, { ...CLEAN[i]!, product: [150, 150, 152], backdrop, width: 400 + i * 60, height: 640 - i * 40 }));
    const { normals, groups } = report(mixed);
    expect(normals.backdrop).toBeNull();
    expect(normals.aspect).toBeNull();
    expect(groups.map(group => group.kind).filter(kind => kind !== 'low-pixels')).toEqual([]);
  });

  it('brings a dark or tinted photo back into the set with the values it plans, and the score follows', () => {
    const changes: readonly [ConsistencyKind, Partial<Drawing>][] = [['darker', { light: -0.7 }], ['warm', { cast: [1, 0.96, 0.88] }], ['cool', { cast: [0.88, 0.95, 1] }]];
    for (const [kind, change] of changes) {
      const raster = draw({ ...CLEAN[0]!, ...change }), odd = measured('odd', raster), all = [...clean, odd];
      const before = report(all);
      expect(before.score).toBe(92);
      const fix = consistencyFix(kind, [odd], before.normals, 'words')!;
      expect(fix.intent.engineStepWords).toBeNull();
      for (const operation of fix.intent.photoOperations!.odd!.operations) for (let i = 0; i < raster.data.length; i += 4) for (let c = 0; c < 3; c++) {
        const value = raster.data[i + c]!;
        if (operation.kind === 'exposure') raster.data[i + c] = toByte(toLinear(value) * 2 ** (operation.exposureMilliEv / 1000));
        if (operation.kind === 'temperature') {
          const t = operation.temperaturePermille / 1000, n = operation.tintPermille / 1000;
          raster.data[i + c] = Math.max(0, Math.min(255, Math.round(value * [1 + 0.3 * t + 0.06 * n, 1 - 0.12 * n, 1 - 0.3 * t + 0.06 * n][c]!)));
        }
      }
      const after = measured('odd', raster);
      expect(report([...clean, after]).score).toBe(100);
      // In line with the set, not merely inside the band that flags.
      after.measurement.backdrop!.forEach((channel, c) => expect(Math.abs(channel - before.normals.backdrop![c]!)).toBeLessThanOrEqual(4));
    }
  });

  it('counts a photo the person left alone as matching, for that finding only', () => {
    const odd = photo('odd', { ...CLEAN[0]!, light: -0.7, fill: 0.42 });
    const settings = { ...DEFAULT_CONSISTENCY_SETTINGS, leftAlone: new Map([['small', new Set(['odd'])]]) };
    expect(kinds([...clean, odd], settings)).toEqual({ darker: ['odd'], small: [] });
    expect(report([...clean, odd], { ...settings, leftAlone: new Map([['small', new Set(['odd'])], ['darker', new Set(['odd'])]]) }).score).toBe(100);
  });

  it('compares against one chosen photo or one chosen background color', () => {
    const dark = photo('dark', { ...CLEAN[0]!, light: -0.7 });
    expect(kinds([...clean, dark], { ...DEFAULT_CONSISTENCY_SETTINGS, target: { kind: 'photo', refId: 'dark' } }).brighter).toHaveLength(clean.length);
    expect(kinds(clean, { ...DEFAULT_CONSISTENCY_SETTINGS, target: { kind: 'color', hex: '#c8a882' } }).background).toHaveLength(clean.length);
    expect(kinds(clean, { ...DEFAULT_CONSISTENCY_SETTINGS, target: { kind: 'color', hex: '#f5f5f5' } })).toEqual({});
  });

  it('plans framing on the existing background, and nothing where the product is cut off or the photo is soft', () => {
    const { normals } = report(clean);
    const small = photo('small', { ...CLEAN[0]!, fill: 0.42 });
    const fill = consistencyFix('small', [small], normals, 'words')!.intent.backgroundFill!;
    expect(fill).toMatchObject({ preserveBackground: true, frameSubject: true });
    expect(1 - 2 * fill.margin).toBeCloseTo(normals.fill!, 5);
    for (const kind of ['cropped', 'soft', 'low-pixels', 'flat', 'scene'] as const) expect(consistencyFix(kind, [small], normals, 'words')).toBeNull();
  });

  it('never plans more photos than one set takes', () => {
    expect(MAX_FIX_PHOTOS).toBe(MAX_ASK_SET_PHOTOS);
    const odd = photo('odd', { ...CLEAN[0]!, light: -0.7 }).measurement;
    const many = Array.from({ length: 350 }, (_, i) => ({ refId: `p${i}`, sourceKey: 'v1', measurement: odd }));
    expect(consistencyFix('darker', many, report(clean).normals, 'words')).toMatchObject({ refIds: { length: 300 }, later: 50, cannot: 0 });
  });

  it('says nothing about a set too small to have a normal', () => {
    expect(report(clean.slice(0, 3)).score).toBeNull();
  });
});
