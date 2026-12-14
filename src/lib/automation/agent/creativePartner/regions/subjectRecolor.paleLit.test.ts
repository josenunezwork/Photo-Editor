import { describe, expect, it } from 'vitest';
import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { prepareSubjectRecolor, readSubjectRecolor } from './subjectRecolor';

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
    expect(digest(prepared)).toBe('9335d4ac');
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
