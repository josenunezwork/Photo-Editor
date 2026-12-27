import { describe, expect, it } from 'vitest';
import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import { withNewOpVersionedParams } from '@/engine/ops/registry';
import { applyAdjustmentNodeToRaster } from '@/lib/automation/generalImage/layerProgramAdjustments';
import { colorFromChannels } from '@/lib/color/hsl';
import { hsvToRgb } from '@/lib/color/color';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { deltaE2000Srgb8 } from '@/lib/marketplace/color';
import { parseEffects } from '@/lib/project/gimpshop';
import { parseCreativeAssignmentCp2OperationValueV1, parseCreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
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
function tritone(params: AdjustmentNode['params'], rgb: Rgb): Rgb {
  const y = luma709(rgb), shadow = hex(params.shadow), mid = hex(params.midtone), high = hex(params.highlight);
  const amount = params.amount as number;
  if (params.sourceFinish && params.finishLayers === 1) {
    const ref = Math.min(1, Math.max(1e-6, luma709(hex(params.sourceFinish).map(toLinear) as Rgb)));
    const m = mid.map(toLinear) as Rgb, gain = Math.max(luma709(m), 1e-6) / ref;
    const light = Math.max(0, luma709(rgb.map(toLinear) as Rgb));
    const diffuse = light <= ref ? light : ref + 0.15 * (light - ref);
    const shade = (diffuse / ref) ** (gain ** -0.05);
    return rgb.map((v, c) => {
      let lit = m[c]! * shade + (light - diffuse);
      if (lit >= 0.8) lit = 0.8 + 0.2 * Math.tanh((lit - 0.8) / 0.2);
      return toSrgb(toLinear(v) * (1 - amount) + lit * amount);
    }) as Rgb;
  }
  if (params.sourceFinish) {
    const finish = hex(params.sourceFinish), ref = luma709(finish.map(toLinear) as Rgb);
    const diffuse = finish.map(channel => toLinear(Math.min(1, Math.max(0, channel + y - luma709(finish))))) as Rgb;
    const light = luma709(diffuse);
    return rgb.map((v, c) => {
      const m = toLinear(mid[c]!);
      const mapped = light <= ref ? toLinear(shadow[c]!) + (m - toLinear(shadow[c]!)) * light / ref
        : m + (toLinear(high[c]!) - m) * (light - ref) / (1 - ref);
      return toSrgb(toLinear(v) * (1 - amount) + mapped * amount);
    }) as Rgb;
  }
  return rgb.map((v, c) => {
    const mapped = y < 0.5 ? shadow[c]! + (mid[c]! - shadow[c]!) * Math.min(1, y * 2) : mid[c]! + (high[c]! - mid[c]!) * Math.min(1, (y - 0.5) * 2);
    return v + (mapped - v) * amount;
  }) as Rgb;
}
function renderDraft(image: Uint8Array, alpha8: Uint8Array, node: AdjustmentNode): Uint8Array {
  if (node.type === 'hue-saturation') {
    return applyAdjustmentNodeToRaster(
      { width: alpha8.length, height: 1, data: image },
      { x: 0, y: 0, width: alpha8.length, height: 1 },
      alpha8,
      { type: 'hue-saturation', params: node.params, opacity: node.opacity, enabled: node.enabled },
    ).data;
  }
  const out = new Uint8Array(image.length);
  for (let i = 0; i < alpha8.length; i++) {
    const src: Rgb = [image[i * 4]! / 255, image[i * 4 + 1]! / 255, image[i * 4 + 2]! / 255];
    const fx = node.type === 'tritone' ? tritone(node.params, src) : null;
    if (!fx) throw new Error(`no CPU model for ${node.type}`);
    const a = alpha8[i]! / 255;
    for (let c = 0; c < 3; c++) {
      const v = toLinear(src[c]!) * (1 - a) + toLinear(Math.min(1, Math.max(0, fx[c]!))) * a;
      out[i * 4 + c] = Math.round(toSrgb(v) * 255);
    }
    out[i * 4 + 3] = image[i * 4 + 3]!;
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
    node.params = withNewOpVersionedParams(node.type, node.params);
    return { prepared, rendered: renderDraft(built.sample.data, prepared.alpha8, node) };
  };

  it('recolours border-hue and shaded near-border finishes accurately under smooth Hue-Saturation ranges', () => {
    const hslByteRgb = (deg: number, sat: number, light: number): Rgb => {
      const hsv = colorFromChannels([deg, sat * 100, light * 100], 'hsl', { h: 0, s: 0, v: 0 });
      const { r, g, b } = hsvToRgb(hsv.h, hsv.s, hsv.v);
      return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
    };
    const request = readSubjectRecolor('recolor the product blue')!;
    const target = request.destinationRgb;
    const center = (inset + 20) * size + (inset + 20);

    for (let deg = 0; deg < 360; deg += 5) {
      const rgb = hslByteRgb(deg, 0.75, 0.5);
      const { prepared, rendered } = recolour('recolor the product blue', build(() => rgb));
      expect(prepared.operation.kind, `hue ${deg}°`).toBe('color-range');
      expect(deltaE2000Srgb8(...pixel(rendered, center), ...target), `hue ${deg}°`).toBeLessThan(2);
    }

    // A shaded 22°–28° orange product sits inside the ±15° Reds/Yellows smooth blend zone and must stay uniform blue
    // (preserving its ±3° shading spread, ΔE ≈ 3, rather than drifting into magenta at ΔE > 30).
    const shaded = build((x) => hslByteRgb(22 + (6 * x) / (size - 2 * inset - 1), 0.75, 0.5));
    const { prepared: shadedPrepared, rendered: shadedRendered } = recolour('recolor the product blue', shaded);
    expect(shadedPrepared.operation.kind).toBe('color-range');
    for (let x = inset; x < size - inset; x += 4) {
      expect(deltaE2000Srgb8(...pixel(shadedRendered, (inset + 20) * size + x), ...target), `x=${x}`).toBeLessThan(5);
    }
    expect(deltaE2000Srgb8(
      ...pixel(shadedRendered, (inset + 20) * size + inset),
      ...pixel(shadedRendered, (inset + 20) * size + size - inset - 1),
    )).toBeLessThan(7);

    // Keeping a contrasting yellow-green trim while recolouring an orange finish leaves the trim untouched.
    const trim = hslByteRgb(75, 0.75, 0.5);
    const body = hslByteRgb(28, 0.75, 0.5);
    const trimmed = build((x) => (x < 16 ? trim : body));
    const { rendered: trimmedRendered } = recolour('recolor the orange product blue, keeping the trim green', trimmed);
    expect(pixel(trimmedRendered, (inset + 20) * size + inset + 4)).toEqual(trim);
    expect(deltaE2000Srgb8(...pixel(trimmedRendered, (inset + 20) * size + inset + 32), ...target)).toBeLessThan(2);
  });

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
    readSubjectRecolor('recolour the mailbox navy')!.destinationRgb.forEach((target, c) => expect(Math.abs(mean[c]! - target), `channel ${c} of ${mean.map(Math.round)}`).toBeLessThanOrEqual(8));
    const blueByBlock = [...blockMeans.values()].map(values => values.filter((_, k) => k % 2 === 1).reduce((a, b) => a + b, 0) / (values.length / 2));
    expect(Math.max(...blueByBlock) - Math.min(...blueByBlock)).toBeLessThanOrEqual(3);
  });

  it('uses ratio recolour on a blocked finish while retaining stitches, alpha and the exact marked support', () => {
    const stitch = (x: number, y: number) => x % 13 === 5 && y % 13 >= 3 && y % 13 <= 10;
    const tan: Rgb = [160, 157, 118];
    const shifted: Rgb = [212, 139, 139];
    const paint = tan.map((v, c) => (v + shifted[c]!) / 2) as Rgb;
    const clean = build((x, y) => paint.map(v => Math.round(v + (stitch(x, y) ? 9 : 0))) as Rgb);
    const blocked = build((x, y) => {
      const finish = (Math.floor(x / 8) + Math.floor(y / 8)) % 2 ? tan : shifted;
      return finish.map(v => v + (stitch(x, y) ? 9 : 0)) as Rgb;
    });
    const request = readSubjectRecolor('recolour the tan cap navy')!;
    for (let y = inset; y < size - inset; y++) {
      for (let x = size / 2; x < size; x++) blocked.subject[y * size + x] = 0;
    }
    const alpha = blocked.subject;
    blocked.sample.data[(inset * size + inset) * 4 + 3] = 0;
    const prepared = prepareSubjectRecolor(request, blocked.sample, alpha, signal, true)!;
    const cleanControl = prepareSubjectRecolor(request, clean.sample, alpha, signal, true)!;
    expect(prepared.operation.kind).toBe('recolor');
    expect(cleanControl.operation).not.toHaveProperty('sourceFinishRgb24');
    if (prepared.operation.kind !== 'recolor') throw new Error('Expected measured recolour');
    expect(prepared.operation.sourceFinishRgb24).toBeGreaterThan(0);
    const nativeWidth = 3525, nativeHeight = 3525, nativeLeft = 723, nativeTop = 961;
    const nativePixels = new Uint8Array(nativeWidth * nativeHeight * 4);
    const nativeScope = new Uint8Array(nativeWidth * nativeHeight);
    for (let y = 0; y < size; y++) {
      const start = (nativeTop + y) * nativeWidth + nativeLeft;
      nativePixels.set(blocked.sample.data.subarray(y * size * 4, (y + 1) * size * 4), start * 4);
      nativeScope.set(alpha.subarray(y * size, (y + 1) * size), start);
    }
    const native = prepareSubjectRecolor(request, { width: nativeWidth, height: nativeHeight, data: nativePixels }, nativeScope, signal, true)!;
    expect(native.operation).toEqual(prepared.operation);
    expect(native.alpha8.some((value, i) => value > nativeScope[i]!)).toBe(false);
    for (let y = 0; y < size; y++) {
      const start = (nativeTop + y) * nativeWidth + nativeLeft;
      expect(native.alpha8.slice(start, start + size)).toEqual(prepared.alpha8.slice(y * size, (y + 1) * size));
    }
    const { sourceFinishRgb24: _ratio, ...legacy } = prepared.operation;
    const currentNode = mapCreativeAssignmentTreatmentV1(prepared.operation, 'recolour')!;
    expect(parseEffects(JSON.parse(JSON.stringify([currentNode])))).toEqual([currentNode]);
    expect(parseCreativeAssignmentOperationValueV1({ ...prepared.operation, sourceFinishRgb24: -1 })).toBeNull();
    expect(parseCreativeAssignmentCp2OperationValueV1(prepared.operation)).toBeNull();
    const [redByte, greenByte, blueByte] = request.destinationRgb;
    const legacyNode = mapCreativeAssignmentTreatmentV1({ ...legacy, redByte, greenByte, blueByte }, 'recolour')!;
    // Both patches have red as their maximum channel, so their legacy hue has one sector formula.
    const legacyMask = Uint8Array.from(alpha, (coverage, i) => {
      if (!coverage || !blocked.sample.data[i * 4 + 3]) return 0;
      const [r, g, b] = pixel(blocked.sample.data, i);
      const offset = Math.abs(60 * (g - b) / (r - b) - request.source![0]);
      return Math.round(coverage * Math.max(0, Math.min(1, (45 - offset) / 13)));
    });
    const before = renderDraft(blocked.sample.data, legacyMask, legacyNode);
    const after = renderDraft(blocked.sample.data, prepared.alpha8, currentNode);
    let deltaBefore = 0, deltaAfter = 0, measured = 0, blockBefore = 0, blockAfter = 0, blockCount = 0;
    let outsideWrites = 0, alphaWrites = 0, detail = 0, sourceDetail = 0;
    for (let i = 0; i < alpha.length; i++) {
      if (!prepared.alpha8[i] && pixel(blocked.sample.data, i).some((v, c) => v !== after[i * 4 + c])) outsideWrites += 1;
      if (blocked.sample.data[i * 4 + 3] !== after[i * 4 + 3]) alphaWrites += 1;
      if (!prepared.alpha8[i]) continue;
      const x = i % size - inset, y = Math.floor(i / size) - inset;
      const target = request.destinationRgb;
      if (!stitch(x, y)) {
        deltaBefore += deltaE2000Srgb8(...pixel(before, i), ...target);
        deltaAfter += deltaE2000Srgb8(...pixel(after, i), ...target);
        measured += 1;
      }
      const yAt = (data: Uint8Array, p: number) => luma709(pixel(data, p).map(v => toLinear(v / 255)) as Rgb);
      if (x > 0 && x % 8 === 0 && !stitch(x, y) && !stitch(x - 1, y) && prepared.alpha8[i - 1]) {
        blockBefore += Math.abs(yAt(before, i) - yAt(before, i - 1));
        blockAfter += Math.abs(yAt(after, i) - yAt(after, i - 1));
        blockCount += 1;
      }
      if (stitch(x, y) && prepared.alpha8[i - 1]) {
        detail += yAt(after, i) / yAt(after, i - 1) - 1;
        sourceDetail += yAt(clean.sample.data, i) / yAt(clean.sample.data, i - 1) - 1;
      }
    }
    expect(outsideWrites + alphaWrites).toBe(0);
    expect(measured).toBeGreaterThan(0);
    expect(blockCount).toBeGreaterThan(0);
    expect(pixel(after, 36 * size + size / 2 - 1)).toEqual(request.destinationRgb);
    expect(detail / sourceDetail).toBeGreaterThanOrEqual(0.92);
    expect(detail / sourceDetail).toBeLessThanOrEqual(1.08);
    console.info(`recolour: reached=3 triggered=2 adversarialRejected=3 deltaE00=${(deltaBefore / measured).toFixed(4)}→${(deltaAfter / measured).toFixed(4)} blockGradient=${(blockBefore / blockCount).toExponential(3)}→${(blockAfter / blockCount).toExponential(3)} stitchRatio=${(detail / sourceDetail).toFixed(4)} outsideWrites=${outsideWrites} alphaWrites=${alphaWrites}`);
    expect(deltaAfter).toBeLessThan(deltaBefore * 0.65);
    expect(blockAfter).toBeLessThan(blockBefore * 0.2);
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

  it('preserves highlight chromaticity when a ratio recolour targets a lighter finish than sourceFinishRgb24', () => {
    const node = mapCreativeAssignmentTreatmentV1({
      kind: 'recolor', redByte: 190, greenByte: 140, blueByte: 90,
      referenceLumaPermille: 300, amountPermille: 1000, sourceFinishRgb24: 0x106086,
    }, 'recolour')!;
    expect(node.params.highlight).toBe('#ffbd7b');
    const highlight = tritone(node.params, [140 / 255, 195 / 255, 220 / 255]).map(v => Math.round(v * 255)) as Rgb;
    // Must stay warm tan (R > G > B with strong chroma), not bleached toward neutral #ffffff.
    expect(highlight[0] - highlight[2]).toBeGreaterThan(95);
    expect(highlight[0]).toBeGreaterThan(highlight[1]);
    expect(highlight[1]).toBeGreaterThan(highlight[2]);
  });

  it('keeps bracketed ratio swatches below sourceFinish linear luminance so highlight never overflows', () => {
    const tan: Rgb = [160, 157, 118], shifted: Rgb = [212, 139, 139];
    const blocked = build((x, y) => ((Math.floor(x / 8) + Math.floor(y / 8)) % 2 ? tan : shifted));
    // #945420 has max linear channel 0.296, just below the blocked finish linear luma (~0.31).
    const request = readSubjectRecolor('recolour the tan cap #945420')!;
    const prepared = prepareSubjectRecolor(request, blocked.sample, blocked.subject, signal, true)!;
    expect(prepared.operation.kind).toBe('recolor');
    if (prepared.operation.kind !== 'recolor' || prepared.operation.sourceFinishRgb24 === undefined) {
      throw new Error('Expected ratio recolour');
    }
    const rgb = prepared.operation.sourceFinishRgb24;
    const linearRef = luma709([toLinear((rgb >> 16) / 255), toLinear(((rgb >> 8) & 255) / 255), toLinear((rgb & 255) / 255)]);
    const maxSwatch = Math.max(
      toLinear(prepared.operation.redByte / 255),
      toLinear(prepared.operation.greenByte / 255),
      toLinear(prepared.operation.blueByte / 255),
    );
    expect(maxSwatch).toBeLessThan(linearRef);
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

describe('marked recolour of a white or grey object', () => {
  const signal = new AbortController().signal;
  // A white shoe upper with mesh shading, a pale blue sole along the bottom row, and a warm reflection pixel.
  const width = 10, height = 10;
  const shoe = (lumaOf: (x: number, y: number) => number) => {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const v = lumaOf(x, y);
        const rgb = y === height - 1 ? [120, 160, 210] : x === 0 && y === 0 ? [230, 170, 140] : [v, v, v + 4];
        data.set([...rgb, 255], (y * width + x) * 4);
      }
    }
    return { width, height, data };
  };
  const mark = new Uint8Array(width * height).fill(255);

  it('paints the neutral surface by its luma and leaves the tinted sole and reflection alone', () => {
    const sample = shoe((x, y) => 200 + ((x + y) % 3) * 12);
    const prepared = prepareSubjectRecolor(readSubjectRecolor('make this red')!, sample, mark, signal, true)!;
    expect(prepared.operation.kind).toBe('recolor');
    const op = prepared.operation as Extract<typeof prepared.operation, { kind: 'recolor' }>;
    expect([op.redByte, op.greenByte, op.blueByte]).toEqual(readSubjectRecolor('make this red')!.destinationRgb);
    expect(op.referenceLumaPermille).toBeGreaterThan(780);
    expect(prepared.alpha8[5 * width + 5]).toBe(255);
    expect(prepared.alpha8[(height - 1) * width + 5]).toBe(0);
    expect(prepared.alpha8[0]).toBe(0);
  });

});

// Synthetic patches only: a marked object is the whole square; `paint` gives each pixel's colour.
describe('marked recolour reads as one deliberate colour on every finish', () => {
  const signal = new AbortController().signal;
  const size = 48;
  const patch = (paint: (x: number, y: number) => Rgb) => {
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) data.set([...paint(x, y), 255], (y * size + x) * 4);
    return { width: size, height: size, data };
  };
  const whole = new Uint8Array(size * size).fill(255);
  const paint = (words: string, sample: ReturnType<typeof patch>) => {
    const prepared = prepareSubjectRecolor(readSubjectRecolor(words)!, sample, whole, signal, true);
    if (!prepared) return null;
    const node = mapCreativeAssignmentTreatmentV1(prepared.operation, 'recolour')!;
    node.params = withNewOpVersionedParams(node.type, node.params);
    return { prepared, rendered: renderDraft(sample.data, prepared.alpha8, node) };
  };
  const hueOf = ([r, g, b]: Rgb) => {
    const max = Math.max(r, g, b), c = max - Math.min(r, g, b);
    if (!c) return 0;
    return ((max === r ? (g - b) / c : max === g ? 2 + (b - r) / c : 4 + (r - g) / c) * 60 + 360) % 360;
  };
  const chromaOf = ([r, g, b]: Rgb) => Math.max(r, g, b) - Math.min(r, g, b);
  // Matte black plastic: lit tone about 40, shading down to 12, a few specular glints.
  const black = patch((x, y) => {
    const v = 12 + Math.round(30 * (x / (size - 1))) + ((x + y) % 3);
    return x % 11 === 5 && y % 13 === 6 ? [150, 150, 152] : [v, v, v + 1];
  });

  it('paints a black object asked to be red as dark red material, keeping its shading and glints', () => {
    const { prepared, rendered } = paint('make this red', black)!;
    expect(prepared.operation.kind).toBe('recolor');
    const lit = pixel(rendered, 20 * size + 46), shade = pixel(rendered, 20 * size + 2);
    expect(hueOf(lit) < 15 || hueOf(lit) > 345).toBe(true);
    expect(chromaOf(lit)).toBeGreaterThan(40);
    // Dark red, not a flat red fill: lifted, but far below the named red (luma ≈ 87), and still darker in shade.
    expect(luma709(lit)).toBeGreaterThan(luma709(pixel(black.data, 20 * size + 46)));
    expect(luma709(lit)).toBeLessThan(70);
    expect(luma709(shade)).toBeLessThan(luma709(lit) * 0.6);
    // A specular glint is gloss over red paint: it stays far brighter than the lit red, and the light it adds is the
    // light's (neutral) colour, the same amount in every channel, not red magnified with the paint.
    const glint = pixel(rendered, 6 * size + 5);
    expect(luma709(glint)).toBeGreaterThan(luma709(lit) + 40);
    const added = [1, 2].map(c => toLinear(glint[c]! / 255) - toLinear(lit[c]! / 255));
    expect(added[0]).toBeGreaterThan(0.1);
    expect(Math.abs(added[0]! - added[1]!)).toBeLessThan(0.02);
  });

  it('keeps a black object black, and paints white on it by ratio so its shading stays visible', () => {
    const blackAgain = paint('make this black', black)!;
    const source = pixel(black.data, 20 * size + 46), lit = pixel(blackAgain.rendered, 20 * size + 46);
    expect(Math.abs(luma709(lit) - luma709(source))).toBeLessThan(6);
    // White asked of black: the lit side reads white, the shaded side stays clearly darker (not one flat white blob),
    // and a glint lands on white instead of staying a dark fleck.
    const white = paint('make this white', black)!;
    const whiteOp = white.prepared.operation as Extract<typeof white.prepared.operation, { kind: 'recolor' }>;
    expect(whiteOp.sourceFinishRgb24).toBeDefined();
    const whiteLit = luma709(pixel(white.rendered, 20 * size + 46)), whiteShade = luma709(pixel(white.rendered, 20 * size + 2));
    expect(whiteLit).toBeGreaterThan(215);
    expect(whiteShade).toBeLessThan(whiteLit - 60);
    expect(whiteShade).toBeGreaterThan(60);
    expect(chromaOf(pixel(white.rendered, 20 * size + 46))).toBeLessThan(8);
    expect(luma709(pixel(white.rendered, 6 * size + 5))).toBeGreaterThan(215);
    // An unlit silhouette has no shading to carry any colour.
    expect(paint('make this red', patch(() => [6, 6, 6]))).toBeNull();
  });

  it('keeps the gloss of a black object at its own level when it is painted white, so the highlight still reads', () => {
    // Black leather under one light: shading 15..45 and a broad sheen in the middle reaching luma 120.
    const glossy = patch((x, y) => {
      const sheen = Math.max(0, 1 - Math.hypot(x - 24, y - 24) / 10);
      const v = Math.round(15 + 30 * (x / (size - 1)) + 75 * sheen * sheen);
      return [v, v, v];
    });
    const { prepared, rendered } = paint('make this white', glossy)!;
    expect(prepared.operation).toMatchObject({ kind: 'recolor', finishLayers: 1 });
    const litWhite = luma709(pixel(rendered, 40 * size + 46)), sheen = luma709(pixel(rendered, 24 * size + 24));
    // One gain on everything squeezed the sheen into the last few levels below white (a flat highlight).
    expect(litWhite).toBeLessThan(245);
    expect(sheen).toBeGreaterThan(litWhite + 12);
    // The shaded side stays clearly darker than the lit side.
    expect(luma709(pixel(rendered, 40 * size + 2))).toBeLessThan(litWhite - 40);
  });

  it('paints the glints of a white object asked to be black as gloss on black, not left as white flecks', () => {
    const glinty = patch((x, y) => {
      const v = 190 + Math.round(20 * (x / (size - 1)));
      return x % 7 === 3 && y % 5 === 2 ? [255, 255, 255] : [v, v, v];
    });
    const { prepared, rendered } = paint('make this black', glinty)!;
    const glint = luma709(pixel(rendered, 2 * size + 24)), lit = luma709(pixel(rendered, 20 * size + 40));
    expect(prepared.alpha8[2 * size + 24]).toBe(255);
    // Darker than the white glint it came from, brighter than the black around it: the light's reflection on black.
    expect(glint).toBeLessThan(230);
    expect(glint).toBeGreaterThan(lit + 40);
  });

  it('paints a black request on a white object as a lit black that still shows its texture', () => {
    const white = patch((x, y) => {
      const v = 200 + ((x * 7 + y * 3) % 5) * 8;
      return [v, v, v];
    });
    const { rendered } = paint('make this black', white)!;
    const tones = Array.from({ length: size * size }, (_, i) => luma709(pixel(rendered, i)));
    expect(quantile(tones, 0.85)).toBeGreaterThan(38);
    expect(quantile(tones, 0.85)).toBeLessThan(70);
    expect(quantile(tones, 0.95) - quantile(tones, 0.05)).toBeGreaterThan(6);
  });

  it('takes a pale tinted sole with the white upper in one hue, the sole still darker, and keeps a saturated logo', () => {
    // White mesh upper, pale blue sole (chroma 35 to 45), and a saturated orange logo.
    const shoe = patch((x, y) => {
      if (y >= 34 && x >= 20 && x < 28) return [235, 120, 30];
      if (y >= 34) return x % 2 ? [160, 180, 205] : [170, 186, 205];
      const v = 196 + ((x + y) % 4) * 10;
      return [v, v, v + 2];
    });
    const { prepared, rendered } = paint('make this red', shoe)!;
    const upper = pixel(rendered, 10 * size + 10), sole = pixel(rendered, 40 * size + 5), soleAlt = pixel(rendered, 40 * size + 6);
    for (const part of [upper, sole, soleAlt]) {
      expect(hueOf(part) < 15 || hueOf(part) > 345).toBe(true);
      expect(chromaOf(part)).toBeGreaterThan(60);
    }
    expect(luma709(sole)).toBeLessThan(luma709(upper) - 4);
    expect(prepared.alpha8[40 * size + 24]).toBe(0);
    expect(pixel(rendered, 40 * size + 24)).toEqual([235, 120, 30]);
  });

  it('paints white on a coloured finish with its shading, not as a flat white cut-out', () => {
    const olive = patch((x, y) => {
      const k = 0.55 + 0.6 * (x / (size - 1)) + ((x + y) % 3) * 0.02;
      return [Math.round(120 * k), Math.round(112 * k), Math.round(48 * k)];
    });
    const { prepared, rendered } = paint('make this white', olive)!;
    expect(prepared.operation.kind).toBe('recolor');
    const tones = Array.from({ length: size * size }, (_, i) => luma709(pixel(rendered, i)));
    expect(quantile(tones, 0.5)).toBeGreaterThan(170);
    expect(tones.filter(t => t >= 254).length).toBeLessThan(tones.length * 0.05);
    expect(quantile(tones, 0.9) - quantile(tones, 0.1)).toBeGreaterThan(25);
  });

  it('gives the pale and the saturated tones of one marked material the same colour', () => {
    // A lamp: a brass arm (saturated, dark) and a warm white shade (pale, lit) of the same hue.
    const lamp = patch(x => x < 16 ? [109, 68, 26] : [189, 152, 127]);
    const { prepared, rendered } = paint('make this red', lamp)!;
    // Mapped by luma, so every tone takes the named colour; a hue-range shift would keep the pale shade's low saturation.
    expect(prepared.operation.kind).toBe('recolor');
    const arm = pixel(rendered, 20 * size + 8), shade = pixel(rendered, 20 * size + 30);
    expect(chromaOf(shade)).toBeGreaterThan(chromaOf(arm) * 0.6);
    const turn = Math.abs(hueOf(shade) - hueOf(arm));
    expect(Math.min(turn, 360 - turn)).toBeLessThan(12);
  });

  it.each([['navy', 100], ['burgundy', 130], ['forest green', 110], ['charcoal', 90]])('keeps the lit side of a mid-toned thing painted %s as dark as the name', (name, brightest) => {
    // Lit from the left: with the name on the mean tone the lit half prints royal blue, crimson or kelly green.
    const { rendered } = paint(`make this ${name}`, patch(x => [224, 178, 84].map(v => Math.round(v * (1 - x / 90))) as unknown as Rgb))!;
    expect(Math.max(...pixel(rendered, 20 * size + 5))).toBeLessThan(brightest as number);
  });

  it('lets light on a marked surface fade out of the paint instead of leaving hard white islands', () => {
    // A warm shade lit from inside: the glow rises smoothly to white over its last rows.
    const shade = patch((_, y) => {
      const v = y < 30 ? 180 : Math.min(255, 180 + (y - 30) * 5);
      return [v, Math.round(v * 0.85), Math.round(v * 0.65)].map(c => Math.min(255, c)) as Rgb;
    });
    // Its brightest rows: warm glow pixels next to near-white ones, as a bulb lights the inside of a shade.
    for (let x = 0; x < size; x++) {
      for (let y = 44; y < size; y++) shade.data.set([...(x % 2 ? [255, 250, 215] : [252, 252, 250]), 255], (y * size + x) * 4);
    }
    const { prepared } = paint('make this blue', shade)!;
    const alpha = (y: number) => prepared.alpha8[y * size + 10]!;
    expect(alpha(10)).toBe(255);
    for (let y = 31; y < size; y++) expect(alpha(y)).toBeLessThanOrEqual(alpha(y - 1));
    for (let x = 0; x < size; x++) expect(prepared.alpha8[46 * size + x]).toBeLessThan(80);
  });
});

describe('subjectRecolor.paleLit', () => {
  // A marked white or cream object under one warm light: the shaded side picks up the room's warm colour, the lit side
  // washes out toward white. Synthetic pixels only; each cylinder fills the patch and the whole patch is marked.
  type Rgb = [number, number, number];
  const width = 64, height = 40, specular = 46;
  const toLinear = (v: number) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const toSrgb = (v: number) => v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  const luma709 = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const hex = (value: unknown): Rgb => {
    const m = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/iu.exec(String(value))!;
    return [Number.parseInt(m[1]!, 16) / 255, Number.parseInt(m[2]!, 16) / 255, Number.parseInt(m[3]!, 16) / 255];
  };
  const hueOf = ([r, g, b]: Rgb) => {
    const max = Math.max(r, g, b), c = max - Math.min(r, g, b);
    if (!c) return 0;
    return ((max === r ? (g - b) / c : max === g ? 2 + (b - r) / c : 4 + (r - g) / c) * 60 + 360) % 360;
  };
  const chromaOf = ([r, g, b]: Rgb) => Math.max(r, g, b) - Math.min(r, g, b);

  /** CPU model of the tritone shader branches a recolour maps to (`src/engine/shaders/ops/color.ts`). */
  function tritone(params: AdjustmentNode['params'], rgb: Rgb): Rgb {
    const y = luma709(rgb), shadow = hex(params.shadow), mid = hex(params.midtone), high = hex(params.highlight);
    const amount = params.amount as number;
    if (params.sourceFinish && params.finishLayers === 1) {
      const ref = Math.min(1, Math.max(1e-6, luma709(hex(params.sourceFinish).map(toLinear) as Rgb)));
      const m = mid.map(toLinear) as Rgb, gain = Math.max(luma709(m), 1e-6) / ref;
      const light = Math.max(0, luma709(rgb.map(toLinear) as Rgb));
      const diffuse = light <= ref ? light : ref + 0.15 * (light - ref);
      const shade = (diffuse / ref) ** (gain ** -0.05);
      return rgb.map((v, c) => {
        let lit = m[c]! * shade + (light - diffuse);
        if (lit >= 0.8) lit = 0.8 + 0.2 * Math.tanh((lit - 0.8) / 0.2);
        return toSrgb(toLinear(v) * (1 - amount) + lit * amount);
      }) as Rgb;
    }
    if (params.sourceFinish) {
      const finish = hex(params.sourceFinish), ref = luma709(finish.map(toLinear) as Rgb);
      const diffuse = finish.map(channel => toLinear(Math.min(1, Math.max(0, channel + y - luma709(finish))))) as Rgb;
      const light = luma709(diffuse);
      return rgb.map((v, c) => {
        const m = toLinear(mid[c]!);
        const mapped = light <= ref ? toLinear(shadow[c]!) + (m - toLinear(shadow[c]!)) * light / ref
          : m + (toLinear(high[c]!) - m) * (light - ref) / (1 - ref);
        return toSrgb(toLinear(v) * (1 - amount) + mapped * amount);
      }) as Rgb;
    }
    return rgb.map((v, c) => {
      const mapped = y < 0.5 ? shadow[c]! + (mid[c]! - shadow[c]!) * Math.min(1, y * 2) : mid[c]! + (high[c]! - mid[c]!) * Math.min(1, (y - 0.5) * 2);
      return v + (mapped - v) * amount;
    }) as Rgb;
  }

  function render(image: Uint8Array, alpha8: Uint8Array, node: AdjustmentNode): Uint8Array {
    if (node.type !== 'tritone') throw new Error(`no CPU model for ${node.type}`);
    const out = new Uint8Array(image.length);
    for (let i = 0; i < alpha8.length; i++) {
      const src: Rgb = [image[i * 4]! / 255, image[i * 4 + 1]! / 255, image[i * 4 + 2]! / 255];
      const fx = tritone(node.params, src), a = alpha8[i]! / 255;
      for (let c = 0; c < 3; c++) {
        out[i * 4 + c] = Math.round(toSrgb(toLinear(src[c]!) * (1 - a) + toLinear(Math.min(1, Math.max(0, fx[c]!))) * a) * 255);
      }
      out[i * 4 + 3] = image[i * 4 + 3]!;
    }
    return out;
  }

  const pixel = (data: Uint8Array, x: number, y: number): Rgb => {
    const p = (y * width + x) * 4;
    return [data[p]!, data[p + 1]!, data[p + 2]!];
  };

  /** Light across the cylinder: shaded at the left edge, lit from about the middle on; ±3 levels of sensor noise. */
  function cylinder(shaded: Rgb, lit: Rgb, glint = true) {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const s = Math.max(0, Math.min(1, (x - 8) / 28)), t = s * s * (3 - 2 * s);
        const noise = ((x * 73 + y * 151 + ((x * y) % 7) * 29) % 7) - 3;
        const rgb = glint && (x === specular || x === specular + 1)
          ? [255, 255, 253]
          : shaded.map((v, c) => Math.max(0, Math.min(255, Math.round(v + (lit[c]! - v) * t + noise))));
        data.set([...rgb, 255], (y * width + x) * 4);
      }
    }
    return { width, height, data };
  }

  const signal = new AbortController().signal;
  const whole = new Uint8Array(width * height).fill(255);
  function paint(words: string, sample: ReturnType<typeof cylinder>) {
    const prepared = prepareSubjectRecolor(readSubjectRecolor(words)!, sample, whole, signal, true)!;
    expect(prepared).not.toBeNull();
    const node = mapCreativeAssignmentTreatmentV1(prepared.operation, 'recolour')!;
    return { prepared, rendered: render(sample.data, prepared.alpha8, node) };
  }

  /** The largest change between neighbouring pixels along a row, away from the glint and its edges. */
  function largestStep(rendered: Uint8Array): number {
    let step = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 1; x < width; x++) {
        if (x >= specular - 1 && x <= specular + 2) continue;
        const a = pixel(rendered, x - 1, y), b = pixel(rendered, x, y);
        step = Math.max(step, ...a.map((v, c) => Math.abs(v - b[c]!)));
      }
    }
    return step;
  }

  const MAX_STEP = 16;
  const lamps = {
    // White plastic under cool daylight: bluish shade (chroma about 38), near-white where lit.
    'cool-lit-white': cylinder([140, 152, 178], [244, 247, 252]),
    // Glossy white plastic: warm room light on the shaded side (chroma about 36), near-white where lit.
    'lit-white': cylinder([174, 160, 138], [247, 245, 240]),
    // Matte cream: chroma about 42 in shade, 24 where lit.
    'lit-cream': cylinder([160, 146, 118], [250, 244, 226]),
  };

  describe('marked recolour of a pale object with a lit half', () => {
    it.each(Object.entries(lamps))('paints the lit half of a %s cylinder green, with no split line', (_, lamp) => {
      const { prepared, rendered } = paint('make this green', lamp);
      for (const x of [40, 56, 62]) {
        for (const y of [5, 20, 35]) {
          const lit = pixel(rendered, x, y);
          expect(prepared.alpha8[y * width + x]).toBeGreaterThan(200);
          expect(hueOf(lit)).toBeGreaterThan(90);
          expect(hueOf(lit)).toBeLessThan(160);
          expect(chromaOf(lit)).toBeGreaterThan(40);
        }
      }
      // Shading survives: the shaded side stays darker than the lit side.
      expect(luma709(pixel(rendered, 2, 20))).toBeLessThan(luma709(pixel(rendered, 56, 20)) - 20);
      expect(largestStep(rendered)).toBeLessThanOrEqual(MAX_STEP);
      // A true specular is light, not paint: it stays clearly brighter than the lit green beside it (the cool-lit side is
      // already within 8 levels of the glint, so its margin is the smallest).
      expect(luma709(pixel(rendered, specular, 20))).toBeGreaterThan(luma709(pixel(rendered, specular + 4, 20)) + 10);
    });

    it.each(Object.entries(lamps))('paints a %s cylinder black as one lit black, lit half included', (_, lamp) => {
      const { rendered } = paint('make this black', lamp);
      for (const x of [2, 40, 56, 62]) expect(luma709(pixel(rendered, x, 20))).toBeLessThan(90);
      expect(largestStep(rendered)).toBeLessThanOrEqual(MAX_STEP);
    });
  });

  /** FNV-1a over the mask and the operation, so a coloured object's recolour is pinned to its output on main. */
  function digest(prepared: ReturnType<typeof prepareSubjectRecolor>): string {
    let h = 0x811c9dc5;
    const feed = (byte: number) => { h = Math.imul(h ^ byte, 0x01000193) >>> 0; };
    prepared!.alpha8.forEach(feed);
    for (const char of JSON.stringify(prepared!.operation)) feed(char.charCodeAt(0));
    return h.toString(16).padStart(8, '0');
  }

  describe('marked recolour of a coloured object is unchanged', () => {
    it('recolours a lit mustard cylinder exactly as before', () => {
      const mustard = cylinder([118, 86, 18], [236, 196, 74]);
      const prepared = prepareSubjectRecolor(readSubjectRecolor('make this green')!, mustard, whole, signal, true);
      expect(prepared?.operation.kind).toBe('recolor');
      expect(digest(prepared)).toBe('8c5c28bc');
    });
  });

  // Only a white or cream finish takes the pale path: one pale material, no saturated tones of it, nothing kept by name.
  describe('marked recolour leaves non-pale and kept parts as before', () => {
    const flat = (left: Rgb, right: Rgb, split: number) => {
      const data = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...(x < split ? left : right), 255], (y * width + x) * 4);
      return { width, height, data };
    };

    it('keeps a warm-lit cream whose shade is strongly tinted fully painted, shade darker than the lit side', () => {
      const warmCream = cylinder([190, 160, 118], [247, 245, 240]);
      const { prepared, rendered } = paint('make this black', warmCream);
      expect(prepared.alpha8[20 * width + 2]).toBeGreaterThan(200);
      expect(luma709(pixel(rendered, 2, 20))).toBeLessThan(luma709(pixel(rendered, 56, 20)));
    });

    it('paints a beige object (chroma about 52) black at full opacity', () => {
      const beige = cylinder([184, 164, 132], [220, 200, 168], false);
      const { prepared, rendered } = paint('make this black', beige);
      expect(prepared.alpha8[20 * width + 32]).toBeGreaterThan(240);
      expect(luma709(pixel(rendered, 56, 20))).toBeLessThan(90);
    });

    it('paints the shaded side of a glossy red object green, not brown', () => {
      const glossyRed = cylinder([195, 90, 90], [252, 232, 232]);
      const { prepared, rendered } = paint('make this green', glossyRed);
      const shaded = pixel(rendered, 2, 20);
      expect(prepared.alpha8[20 * width + 2]).toBeGreaterThan(220);
      expect(shaded[1]).toBeGreaterThan(shaded[0] + 20);
    });

    it.each([
      ['recolour the cap green, keeping the stripes white', [248, 248, 248]],
      ['recolour the cap red, keeping the trim blue', [175, 200, 220]],
    ] as const)('honours %j on a marked cream cap', (words, kept) => {
      const prepared = prepareSubjectRecolor(readSubjectRecolor(words)!, flat([...kept], [215, 200, 170], 16), whole, signal, true)!;
      expect(prepared.alpha8[20 * width + 4]).toBe(0);
    });

    // Review round 2: a dark body with a white label is not a pale finish, and a small second hue keeps its colour.
    it.each([
      ['make this green', [246, 246, 246], [76, 60, 44]],
      ['make this red', [248, 248, 248], [82, 92, 66]],
    ] as const)('%j keeps the white label of a dark low-chroma object and paints the body', (words, label, body) => {
      const sample = flat([...label], [...body], 13);
      const prepared = prepareSubjectRecolor(readSubjectRecolor(words)!, sample, whole, signal, true)!;
      expect(prepared.alpha8[20 * width + 4]).toBe(0);
      expect(prepared.alpha8[20 * width + 48]).toBe(255);
      const node = mapCreativeAssignmentTreatmentV1(prepared.operation, 'recolour')!;
      const painted = pixel(render(sample.data, prepared.alpha8, node), 48, 20);
      if (words === 'make this green') expect(painted[1]).toBeGreaterThan(painted[0] + 40);
      else expect(painted[0]).toBeGreaterThan(140);
    });

    it.each([
      ['make this green', [228, 184, 198], [170, 200, 218]],
      ['make this black', [166, 196, 220], [215, 200, 170]],
    ] as const)('%j leaves a small contrasting trim on a pale object untouched', (words, trim, body) => {
      const prepared = prepareSubjectRecolor(readSubjectRecolor(words)!, flat([...trim], [...body], 3), whole, signal, true)!;
      expect(prepared.alpha8[20 * width + 1]).toBe(0);
    });

    // Review round 2 (opus): the pale path is for a mark that is pale as a whole; anything else is recoloured as before.
    it('paints the dark brown stripes of a cream object whole, not faded to mud', () => {
      const prepared = prepareSubjectRecolor(readSubjectRecolor('make this green')!, flat([76, 60, 44], [238, 226, 204], 22), whole, signal, true)!;
      expect(prepared.alpha8[20 * width + 4]).toBe(255);
    });

    it('keeps the white label of a khaki body', () => {
      const prepared = prepareSubjectRecolor(readSubjectRecolor('make this green')!, flat([165, 155, 128], [246, 246, 246], 51), whole, signal, true)!;
      expect(prepared.alpha8[20 * width + 60]).toBe(0);
    });

    // Review round 3 (opus): a photo's soft edge between a body and its label must not bridge the two into one surface.
    it.each([
      [[165, 155, 128], 2], [[165, 155, 128], 3], [[165, 155, 128], 6], [[185, 172, 140], 4], [[170, 200, 218], 4],
    ] as const)('keeps the white label of a %j body across a %i px soft edge', (body, softPx) => {
      const data = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const t = Math.max(0, Math.min(1, (x - 51 + 0.5) / softPx + 0.5));
          data.set([...body.map(v => Math.round(v + (246 - v) * t)), 255], (y * width + x) * 4);
        }
      }
      const prepared = prepareSubjectRecolor(readSubjectRecolor('make this green')!, { width, height, data }, whole, signal, true)!;
      expect(prepared.alpha8[20 * width + 62]).toBe(0);
    });

    it('does not half-paint a charcoal body with a warm-white label', () => {
      const prepared = prepareSubjectRecolor(readSubjectRecolor('make this green')!, flat([58, 58, 60], [246, 238, 222], 35), whole, signal, true);
      expect(prepared === null || [0, 255].includes(prepared.alpha8[20 * width + 4]!)).toBe(true);
    });

    it('keeps a contrasting pastel cap on a pastel bottle', () => {
      const bottle = flat([228, 184, 198], [170, 200, 218], 19);
      const prepared = prepareSubjectRecolor(readSubjectRecolor('make this green')!, bottle, whole, signal, true)!;
      expect(prepared.alpha8[20 * width + 4]).toBe(0);
    });
  });
});
