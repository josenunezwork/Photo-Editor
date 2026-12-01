import { describe, expect, it } from 'vitest';
import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { prepareSubjectRecolor, readSubjectRecolor, readSubjectRecolorFollowUp } from './subjectRecolor';

it('reads a follow-up palette without asserting what on the photo it applies to', () => {
  const navy = readSubjectRecolor('recolour the product navy')!.destination;
  const adjustment = readSubjectRecolorFollowUp('a deeper, more saturated navy');
  expect(adjustment?.destination[0]).toBe(navy[0]);
  expect(adjustment?.destination[1]).toBeGreaterThan(navy[1]);
  expect(adjustment?.destination[2]).toBeLessThan(navy[2]);
  expect(adjustment?.destinationText).toBe('a deeper, more saturated navy');
  expect(adjustment?.destinationRgb).not.toEqual(readSubjectRecolor('recolour the product navy')!.destinationRgb);
  expect(readSubjectRecolorFollowUp('a lighter navy')?.destination[2]).toBeGreaterThan(navy[2]);
  expect(readSubjectRecolorFollowUp('navy instead')?.destination).toEqual(navy);
  expect(readSubjectRecolorFollowUp('blue')).toBeNull();
  expect(readSubjectRecolor('a deeper, more saturated navy')).toBeNull();
});

describe('subject recolour of a named part', () => {
  const signal = new AbortController().signal;
  const tan = [204, 183, 140, 255];
  // One solid product: every pixel is the same finish, so only a mark can tell the cap from the body.
  const sample = { width: 8, height: 8, data: new Uint8Array(Array.from({ length: 64 }, () => tan).flat()) };
  const whole = new Uint8Array(64).fill(255);

  it.each(['Recolor the cap dark green', 'recolour the lid red', 'Recolor the doors navy', 'Repaint the tan label blue'])(
    'reads %j as a part that needs a marked area', words => {
      expect(readSubjectRecolor(words)?.namesPart).toBe(true);
    });

  it.each(['Recolor the blue locker forest green', 'Recolor the red shoe green', 'Recolor the mailbox dark green', 'Recolor the product red'])(
    'reads %j as the whole product', words => {
      expect(readSubjectRecolor(words)?.namesPart).toBe(false);
    });

  it('does not spill a named part over the whole product without a mark, and recolours only the marked area', () => {
    const request = readSubjectRecolor('Make the cap dark green')!;
    expect(prepareSubjectRecolor(request, sample, whole, signal, false)).toBeNull();
    const cap = Uint8Array.from({ length: 64 }, (_, i) => i < 16 ? 255 : 0);
    const marked = prepareSubjectRecolor(request, sample, cap, signal, true)!;
    expect(marked.alpha8.slice(0, 16).every(value => value > 0)).toBe(true);
    expect(marked.alpha8.slice(16).every(value => value === 0)).toBe(true);
    const product = prepareSubjectRecolor(readSubjectRecolor('Recolor the mailbox dark green')!, sample, whole, signal, false)!;
    expect(product.alpha8.every(value => value > 0)).toBe(true);
  });

  it('keeps an adjacent same-colour surface outside the exact mark during a deep recolour', () => {
    const request = readSubjectRecolor('recolour the cap navy')!;
    const cap = Uint8Array.from({ length: 64 }, (_, i) => i % 8 < 4 ? 255 : 0);
    const result = prepareSubjectRecolor(request, sample, cap, signal, true)!;
    expect(result.operation.kind).toBe('recolor');
    expect(result.alpha8).toEqual(cap);
  });
});

// The draft is the mapped native node drawn through the region mask. These mirror the shaders the
// recolour can map to (`src/engine/shaders/ops/color.ts`) and the linear-light mask blend.
type Rgb = [number, number, number];
const toLinear = (v: number) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const toSrgb = (v: number) => v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
const luma709 = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const hex = (value: unknown): Rgb => {
  const m = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/iu.exec(String(value))!;
  return [Number.parseInt(m[1]!, 16) / 255, Number.parseInt(m[2]!, 16) / 255, Number.parseInt(m[3]!, 16) / 255];
};
function hueSaturation(params: AdjustmentNode['params'], [r, g, b]: Rgb): Rgb {
  const hue = params.hue as number[], sat = params.saturation as number[], light = params.lightness as number[];
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  let h = 0, s = 0;
  if (d > 1e-6) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = (max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4) / 6;
  }
  const range = (Math.min(6, Math.floor(h * 6 + 0.5)) % 6) + 1;
  const H = (((h + (hue[0]! + hue[range]!) * 0.5) % 1) + 1) % 1;
  const S = Math.min(1, Math.max(0, s * (1 + sat[0]! + sat[range]!)));
  const lv = light[0]! + light[range]!;
  const L = lv < 0 ? l * (1 + lv) : l + lv * (1 - l);
  if (S === 0) return [L, L, L];
  const q = L < 0.5 ? L * (1 + S) : L + S - L * S, p = 2 * L - q;
  const channel = (t: number) => {
    t = ((t % 1) + 1) % 1;
    return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
  };
  return [channel(H + 1 / 3), channel(H), channel(H - 1 / 3)];
}
function tritone(params: AdjustmentNode['params'], rgb: Rgb): Rgb {
  const y = luma709(rgb), shadow = hex(params.shadow), mid = hex(params.midtone), high = hex(params.highlight);
  const amount = params.amount as number;
  return rgb.map((v, c) => {
    const mapped = y < 0.5 ? shadow[c]! + (mid[c]! - shadow[c]!) * Math.min(1, y * 2) : mid[c]! + (high[c]! - mid[c]!) * Math.min(1, (y - 0.5) * 2);
    return v + (mapped - v) * amount;
  }) as Rgb;
}
function renderDraft(image: Uint8Array, alpha8: Uint8Array, node: AdjustmentNode): Uint8Array {
  const out = new Uint8Array(image.length);
  for (let i = 0; i < alpha8.length; i++) {
    const src: Rgb = [image[i * 4]! / 255, image[i * 4 + 1]! / 255, image[i * 4 + 2]! / 255];
    const fx = node.type === 'tritone' ? tritone(node.params, src) : node.type === 'hue-saturation' ? hueSaturation(node.params, src) : null;
    if (!fx) throw new Error(`no CPU model for ${node.type}`);
    const a = alpha8[i]! / 255;
    for (let c = 0; c < 3; c++) {
      const v = toLinear(src[c]!) * (1 - a) + toLinear(Math.min(1, Math.max(0, fx[c]!))) * a;
      out[i * 4 + c] = Math.round(toSrgb(v) * 255);
    }
    out[i * 4 + 3] = 255;
  }
  return out;
}
const pixel = (data: Uint8Array, i: number): Rgb => [data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!];
const quantile = (values: number[], q: number) => [...values].sort((a, b) => a - b)[Math.floor(q * (values.length - 1))]!;

describe('subject recolour reaches the named finish and keeps its detail', () => {
  const signal = new AbortController().signal;
  const size = 80, inset = 8;
  const backdrop: Rgb = [250, 250, 250];
  const build = (paint: (x: number, y: number) => Rgb) => {
    const data = new Uint8Array(size * size * 4), subject = new Uint8Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, inside = x >= inset && x < size - inset && y >= inset && y < size - inset;
      data.set([...(inside ? paint(x - inset, y - inset) : backdrop), 255], i * 4);
      subject[i] = inside ? 255 : 0;
    }
    return { sample: { width: size, height: size, data }, subject };
  };
  const recolour = (words: string, built: ReturnType<typeof build>) => {
    const prepared = prepareSubjectRecolor(readSubjectRecolor(words)!, built.sample, built.subject, signal, false)!;
    expect(prepared).not.toBeNull();
    const node = mapCreativeAssignmentTreatmentV1(prepared.operation, 'recolour')!;
    expect(node).not.toBeNull();
    return { prepared, rendered: renderDraft(built.sample.data, prepared.alpha8, node) };
  };

  it('does not transfer blockwise chroma differences into the paint coverage', () => {
    // Equal-luma beiges whose chroma (24 and 39) steps per 8×8 block, as a JPEG stores a painted panel.
    const low: Rgb = [175, 162, 151], high: Rgb = [183, 160, 144];
    // Four 6×6 vents, each with a one-pixel anti-aliased rim.
    const band = (v: number) => { const m = v % 32; return m < 10 || m >= 18 ? 0 : m === 10 || m === 17 ? 0.5 : 1; };
    const vent = (x: number, y: number) => Math.min(band(x), band(y));
    const built = build((x, y) => {
      const t = ((Math.floor(x / 8) * 7 + Math.floor(y / 8) * 3) % 5) / 4;
      const beige = low.map((v, c) => Math.round(v + (high[c]! - v) * t)) as Rgb;
      const dark = vent(x, y);
      return beige.map(v => Math.round(v * (1 - dark) + 18 * dark)) as Rgb;
    });
    const { prepared, rendered } = recolour('recolour the mailbox navy', built);
    expect(prepared.operation.kind).toBe('recolor');
    const panel: number[] = [], blockMeans = new Map<string, number[]>();
    for (let y = inset; y < size - inset; y++) for (let x = inset; x < size - inset; x++) {
      const i = y * size + x;
      if (vent(x - inset, y - inset) === 1) continue;
      expect(prepared.alpha8[i], `alpha at ${x},${y}`).toBe(255);
      if (vent(x - inset, y - inset) === 0) {
        panel.push(i);
        const key = `${Math.floor(x / 8)},${Math.floor(y / 8)}`;
        blockMeans.set(key, [...(blockMeans.get(key) ?? []), luma709(pixel(rendered, i)), pixel(rendered, i)[2]]);
      }
    }
    expect(prepared.alpha8.filter((_, i) => !built.subject[i]).every(value => value === 0)).toBe(true);
    const mean = [0, 1, 2].map(c => panel.reduce((sum, i) => sum + rendered[i * 4 + c]!, 0) / panel.length);
    [24, 44, 97].forEach((target, c) => expect(Math.abs(mean[c]! - target), `channel ${c} of ${mean.map(Math.round)}`).toBeLessThanOrEqual(8));
    const blueByBlock = [...blockMeans.values()].map(values => values.filter((_, k) => k % 2 === 1).reduce((a, b) => a + b, 0) / (values.length / 2));
    expect(Math.max(...blueByBlock) - Math.min(...blueByBlock)).toBeLessThanOrEqual(3);
  });

  it('keeps shading and recolours near-white detail surrounded by the finish', () => {
    const body: Rgb = [210, 188, 150], shadow: Rgb = [150, 132, 104], highlight: Rgb = [253, 249, 241];
    const rowKind = (y: number) => y >= 16 && y < 48 ? ['highlight', 'highlight', 'body', 'body', 'body', 'shadow', 'shadow', 'body'][y % 8]! : 'body';
    const built = build((_, y) => ({ body, shadow, highlight } as Record<string, Rgb>)[rowKind(y)]!);
    const { prepared, rendered } = recolour('recolour the lockers navy', built);
    expect(prepared.operation.kind).toBe('recolor');
    const louvre = { before: [] as number[], after: [] as number[] }, byKind = new Map<string, number[]>();
    for (let y = inset + 16; y < inset + 48; y++) for (let x = inset + 2; x < size - inset - 2; x++) {
      const i = y * size + x, kind = rowKind(y - inset), after = pixel(rendered, i);
      louvre.before.push(luma709(pixel(built.sample.data, i))); louvre.after.push(luma709(after));
      byKind.set(kind, [...(byKind.get(kind) ?? []), luma709(after)]);
      if (kind === 'highlight') {
        expect(prepared.alpha8[i], `highlight alpha at ${x},${y}`).toBe(255);
        expect(after[2] - after[0], `highlight ${after} stays a navy finish`).toBeGreaterThan(30);
      }
    }
    const contrast = (values: number[]) => (quantile(values, 0.95) - quantile(values, 0.05)) / (values.reduce((a, b) => a + b, 0) / values.length);
    expect(contrast(louvre.after)).toBeGreaterThanOrEqual(contrast(louvre.before) * 0.75);
    const kindMean = (kind: string) => byKind.get(kind)!.reduce((a, b) => a + b, 0) / byKind.get(kind)!.length;
    expect(kindMean('highlight')).toBeGreaterThan(kindMean('body') + 3);
    expect(kindMean('body')).toBeGreaterThan(kindMean('shadow') + 3);
  });

  it('keeps reflected light when painting a bright finish black', () => {
    const body: Rgb = [210, 188, 150], shadow: Rgb = [150, 132, 104], highlight: Rgb = [253, 249, 241];
    const rows = [highlight, body, body, shadow, shadow, body, body, body];
    const built = build((_, y) => rows[y % rows.length]!);
    const { prepared, rendered } = recolour('recolour the product black', built);
    expect(prepared.operation.kind).toBe('recolor');
    const lumaAt = (y: number) => luma709(pixel(rendered, (inset + 16 + y) * size + size / 2));
    expect(lumaAt(0)).toBeGreaterThan(lumaAt(1) + 4);
    expect(lumaAt(1)).toBeGreaterThan(lumaAt(3) + 4);
  });

  it('recolours a nearly white tip with paint on opposing diagonals', () => {
    const tipX = 32, tipY = 24;
    const built = build((x, y) => x === tipX && y >= tipY - 2 && y <= tipY
      || y === tipY && x >= tipX && x <= tipX + 2 ? [254, 255, 250] : [215, 190, 156]);
    const { prepared } = recolour('recolour the product navy', built);
    expect(prepared.operation.kind).toBe('recolor');
    expect(prepared.alpha8[(tipY + inset) * size + tipX + inset]).toBe(255);
  });
});
