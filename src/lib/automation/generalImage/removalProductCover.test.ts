import { describe, expect, it } from 'vitest';
import { refuseProductCoveringRemoval } from '@/automationRuntime/generalImage/layerProgramFlow';
import { colorRegionQuery } from './colorRegionQuery';
import { classifyFailureReason } from './failureBrief';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from './layerProgramCopy';
import { LayerSourceRefusedError } from './layerProgramRunner';
import type { LayerProgram, MatteExpr, PartAtlas, PartAtlasPartMeta, ResolvedMatte, ResolveMatteFn } from './layerProgramTypes';
import {
  LOCAL_REMOVAL_MAX_SOLID_PRODUCT_SHARE,
  isLocalProductRemovalRefusal,
  localProductRemovalRefusal,
  localRemovalProductCover,
  namesProductAsRemovalTarget,
} from './removalProductCover';

// Synthetic scene: a textured light-grey product with panel seams and dark door numbers on a white sweep, saturated
// italic lettering with a soft drop shadow printed across it and past both sides, the class that came back with the
// whole product filled white. No photo is read.
const W = 400, H = 400;
const PRODUCT = { x0: 110, y0: 120, x1: 290, y1: 300 };
type Rgb = readonly [number, number, number];
const COLOURS: Readonly<Record<string, Rgb>> = { red: [222, 62, 52], blue: [38, 84, 218], green: [36, 168, 64] };

// Arbitrary 5x7 glyph bitmaps (bold, letter-like) cycled across the caption.
const GLYPHS: readonly (readonly number[])[] = [
  [0b01110, 0b10001, 0b10000, 0b10000, 0b10000, 0b10001, 0b01110],
  [0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
  [0b01111, 0b10000, 0b10000, 0b01110, 0b00001, 0b00001, 0b11110],
  [0b11111, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100],
  [0b01110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
  [0b10001, 0b11011, 0b10101, 0b10101, 0b10001, 0b10001, 0b10001],
];
const DIGIT: readonly number[] = [0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110];

interface Scene {
  readonly clean: Uint8Array;
  readonly marked: Uint8Array;
  readonly product: Uint8Array;
  readonly ink: Uint8Array;
  readonly numbers: Uint8Array;
  /** Drop-shadow strength 0..1 per pixel. */
  readonly shade: Float32Array;
  /** Matte margin that takes in the shadow (offset plus blur plus one). */
  readonly margin: number;
  readonly extent: { x0: number; y0: number; x1: number; y1: number };
  readonly seed: { x: number; y: number };
}

function noise(x: number, y: number): number {
  const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

function makeScene(colour: Rgb, cell: number): Scene {
  const clean = new Uint8Array(W * H * 4).fill(255);
  const product = new Uint8Array(W * H);
  const numbers = new Uint8Array(W * H);
  for (let y = PRODUCT.y0; y < PRODUCT.y1; y++) for (let x = PRODUCT.x0; x < PRODUCT.x1; x++) {
    const i = y * W + x;
    product[i] = 255;
    const seam = (y - PRODUCT.y0) % 45 < 2 || x === 200 || x === 201;
    const v = seam ? 150 : Math.round(212 + 14 * (noise(x, y) - 0.5));
    clean.set([v, v, v + 2, 255], i * 4);
  }
  // Door numbers belong to the product: dark, unsaturated, small.
  for (let d = 0; d < 3; d++) {
    const ox = 130 + d * 60, oy = 140;
    for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) if (DIGIT[r]! & (1 << (4 - c))) {
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const i = (oy + r * 2 + dy) * W + ox + c * 2 + dx;
        numbers[i] = 255;
        clean.set([40, 40, 42, 255], i * 4);
      }
    }
  }
  const marked = clean.slice();
  const ink = new Uint8Array(W * H);
  const shadow = new Float32Array(W * H);
  // A caption of a few lines, centred on the product and wider than it.
  const glyphW = 5 * cell, glyphH = 7 * cell, advance = glyphW + cell, lineStep = glyphH + 2 * cell;
  const perLine = Math.max(1, Math.floor((W - 60) / advance));
  const lines = cell <= 6 ? 4 : 2;
  const left = Math.floor((W - perLine * advance + cell) / 2);
  const top = Math.round((PRODUCT.y0 + PRODUCT.y1 - lines * lineStep + 2 * cell) / 2);
  let x0 = W, y0 = H, x1 = 0, y1 = 0;
  for (let line = 0; line < lines; line++) for (let g = 0; g < perLine; g++) {
    const glyph = GLYPHS[(line * perLine + g) % GLYPHS.length]!;
    for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) if (glyph[r]! & (1 << (4 - c))) {
      for (let dy = 0; dy < cell; dy++) for (let dx = 0; dx < cell; dx++) {
        const yy = top + line * lineStep + r * cell + dy;
        const xx = left + g * advance + c * cell + dx + Math.round((glyphH - (r * cell + dy)) * 0.2); // italic shear
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        ink[yy * W + xx] = 255;
        x0 = Math.min(x0, xx); y0 = Math.min(y0, yy); x1 = Math.max(x1, xx + 1); y1 = Math.max(y1, yy + 1);
      }
    }
  }
  // Soft shadow scaled with the type, as captions are set: offset a quarter of a cell, box-blurred, darkening by up to 35%.
  const off = Math.max(1, Math.round(cell / 4)), blur = Math.max(1, Math.round(cell / 6));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let sum = 0, n = 0;
    for (let dy = -blur; dy <= blur; dy++) for (let dx = -blur; dx <= blur; dx++) {
      const sx = x - off + dx, sy = y - off + dy;
      if (sx >= 0 && sy >= 0 && sx < W && sy < H) { sum += ink[sy * W + sx]! / 255; n++; }
    }
    shadow[y * W + x] = n ? sum / n : 0;
  }
  for (let i = 0; i < W * H; i++) {
    const p = i * 4;
    if (ink[i]) { marked.set([colour[0], colour[1], colour[2], 255], p); continue; }
    const k = 1 - 0.35 * shadow[i]!;
    for (let c = 0; c < 3; c++) marked[p + c] = Math.round(marked[p + c]! * k);
  }
  // The planner's colour-region seed: the first ink pixel whose 3x3 neighbourhood is all ink.
  let seed = { x: 0, y: 0 };
  for (let i = W + 1; i < W * (H - 1); i++) {
    if ([-W - 1, -W, -W + 1, -1, 0, 1, W - 1, W, W + 1].every(d => ink[i + d])) { seed = { x: i % W, y: Math.floor(i / W) }; break; }
  }
  return { clean, marked, product, ink, numbers, shade: shadow, margin: off + blur + 1, extent: { x0, y0, x1, y1 }, seed };
}

function fullMatte(alpha: Uint8Array): ResolvedMatte {
  return { roi: { x: 0, y: 0, width: W, height: H }, alpha, band: new Uint8Array(W * H), reliable: true };
}

function boxAlpha(box: { x0: number; y0: number; x1: number; y1: number }, pad = 0): Uint8Array {
  const alpha = new Uint8Array(W * H);
  for (let y = Math.max(0, box.y0 - pad); y < Math.min(H, box.y1 + pad); y++) {
    for (let x = Math.max(0, box.x0 - pad); x < Math.min(W, box.x1 + pad); x++) alpha[y * W + x] = 255;
  }
  return alpha;
}

function dilate(mask: Uint8Array, radius: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!mask[y * W + x]) continue;
    for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
      const yy = y + dy, xx = x + dx;
      if (xx >= 0 && yy >= 0 && xx < W && yy < H) out[yy * W + xx] = 255;
    }
  }
  return out;
}

/** The repair-turn colour-region route: stroke colour sampled on a glyph, limited to the caption, then a shadow margin. */
function glyphMatte(scene: Scene, margin: number): Uint8Array {
  const within = boxAlpha(scene.extent, 2);
  const result = colorRegionQuery({
    image: { data: scene.marked, width: W, height: H },
    sampleBox: { x: scene.seed.x - 1, y: scene.seed.y - 1, width: 3, height: 3 },
    toleranceDe: 18, within, minThicknessPx: 1,
  });
  return dilate(result.matte, margin);
}

/**
 * Stand-in for a local fill (LaMa, ring fill): harmonic fill from the matte boundary, which takes the surround's tone
 * like the live fill did. It is not LaMa; it shows what a surround-driven fill does with each matte.
 */
function surroundFill(image: Uint8Array, alpha: Uint8Array): Uint8Array {
  const out = image.slice();
  const idx: number[] = [];
  for (let i = 0; i < alpha.length; i++) if (alpha[i]) idx.push(i);
  for (const i of idx) out.set([128, 128, 128], i * 4);
  for (let iter = 0; iter < 400; iter++) {
    for (const i of idx) {
      const x = i % W, y = (i - x) / W;
      for (let c = 0; c < 3; c++) {
        let s = 0, n = 0;
        if (x > 0) { s += out[(i - 1) * 4 + c]!; n++; }
        if (x < W - 1) { s += out[(i + 1) * 4 + c]!; n++; }
        if (y > 0) { s += out[(i - W) * 4 + c]!; n++; }
        if (y < H - 1) { s += out[(i + W) * 4 + c]!; n++; }
        out[i * 4 + c] = Math.round(s / n);
      }
    }
  }
  return out;
}

/**
 * Share of the product the caption never touched (no ink, no shadow) still within 16 levels of the clean product: the
 * subject area a removal must keep.
 */
function productRetained(scene: Scene, result: Uint8Array): number {
  let kept = 0, total = 0;
  for (let i = 0; i < W * H; i++) {
    if (!scene.product[i] || scene.ink[i] || scene.shade[i]! > 0.01) continue;
    total++;
    const p = i * 4;
    if (Math.abs(result[p]! - scene.clean[p]!) <= 16 && Math.abs(result[p + 1]! - scene.clean[p + 1]!) <= 16
      && Math.abs(result[p + 2]! - scene.clean[p + 2]!) <= 16) kept++;
  }
  return kept / total;
}

/** Share of overlaid ink pixels whose result is within 24 levels of what the clean photo holds there. */
function inkRemoved(scene: Scene, result: Uint8Array): number {
  let gone = 0, total = 0;
  for (let i = 0; i < W * H; i++) {
    if (!scene.ink[i]) continue;
    total++;
    const p = i * 4;
    if (Math.max(Math.abs(result[p]! - scene.clean[p]!), Math.abs(result[p + 1]! - scene.clean[p + 1]!),
      Math.abs(result[p + 2]! - scene.clean[p + 2]!)) <= 24) gone++;
  }
  return gone / total;
}

/** Share of overlaid ink pixels that no longer carry colour (the product is neutral grey). */
function inkColourGone(scene: Scene, result: Uint8Array): number {
  let gone = 0, total = 0;
  for (let i = 0; i < W * H; i++) {
    if (!scene.ink[i]) continue;
    total++;
    const p = i * 4;
    if (Math.max(result[p]!, result[p + 1]!, result[p + 2]!) - Math.min(result[p]!, result[p + 1]!, result[p + 2]!) < 24) gone++;
  }
  return gone / total;
}

/** Door-number pixels the written matte left alone that still match the clean product. */
function numbersKept(scene: Scene, result: Uint8Array, written: Uint8Array): number {
  let kept = 0, total = 0;
  for (let i = 0; i < W * H; i++) {
    if (!scene.numbers[i] || scene.ink[i] || written[i]) continue;
    total++;
    if (Math.abs(result[i * 4]! - scene.clean[i * 4]!) <= 16) kept++;
  }
  return total ? kept / total : 1;
}

function atlasFor(product: Uint8Array, extra: readonly PartAtlasPartMeta[] = [], masks: Record<string, Uint8Array> = {}): PartAtlas {
  const meta: PartAtlasPartMeta[] = [
    { id: 'product', pick: 1, kind: 'product', label: 'primary product', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, coverage: 0.2, dominantRgb: [212, 212, 214], reliable: true },
    ...extra,
  ];
  const all: Record<string, Uint8Array> = { product, ...masks };
  return {
    workingSize: { width: W, height: H },
    nativeSize: { width: W, height: H },
    getMask: ref => ('part' in ref ? all[ref.part] : meta.find(m => m.pick === ref.pick) && all[meta.find(m => m.pick === ref.pick)!.id]) ?? null,
    isReliable: ref => meta.some(m => ('part' in ref ? m.id === ref.part : m.pick === ref.pick) && m.reliable),
    listPicks: () => meta.flatMap(m => m.pick === undefined ? [] : [m.pick]),
    listParts: () => meta.map(m => m.id),
    listPartMeta: () => meta,
    getPartMeta: ref => meta.find(m => ('part' in ref ? m.id === ref.part : m.pick === ref.pick)) ?? null,
  };
}

const TEXT: MatteExpr = { part: 'overlay-text' };
const INTENT = 'Remove the text printed over the product';

describe('local removal product cover', () => {
  const cases = Object.entries(COLOURS).flatMap(([name, colour]) => [6, 12].map(cell => ({ name, colour, cell })));

  it.each(cases)('refuses the caption extent and admits the glyph matte ($name, $cell px cells)', ({ colour, cell }) => {
    const scene = makeScene(colour, cell);
    const atlas = atlasFor(scene.product);
    const extent = localRemovalProductCover(atlas, 'working', { width: W, height: H }, fullMatte(boxAlpha(scene.extent)), TEXT, INTENT);
    expect(extent).not.toBeNull();
    expect(extent!.solidShare).toBeGreaterThan(0.75);
    const glyph = glyphMatte(scene, scene.margin);
    let onProduct = 0, product = 0, ink = 0;
    for (let i = 0; i < W * H; i++) if (scene.product[i]) { product++; if (glyph[i]) onProduct++; if (scene.ink[i]) ink++; }
    // Dense lettering with its shadow margin covers more than half the product by area, yet none of it solidly.
    expect(localRemovalProductCover(atlas, 'working', { width: W, height: H }, fullMatte(glyph), TEXT, INTENT)).toBeNull();
  });

  it.each(cases)('the extent fill erases the product; the glyph fill removes the ink and keeps it ($name, $cell px cells)', ({ colour, cell }) => {
    const scene = makeScene(colour, cell);
    // Old path: nothing refused the extent matte, so the fill ran on it.
    const erased = surroundFill(scene.marked, boxAlpha(scene.extent));
    // New path: the extent is refused (no write), and the retry's glyph matte is admitted and filled.
    const glyph = glyphMatte(scene, scene.margin);
    const filled = surroundFill(scene.marked, glyph);
    const metrics = { erasedKept: productRetained(scene, erased), filledKept: productRetained(scene, filled),
      inkGone: inkRemoved(scene, filled), inkColourGone: inkColourGone(scene, filled), numbers: numbersKept(scene, filled, glyph) };
    expect(metrics.erasedKept).toBeLessThan(0.35);
    expect(metrics.filledKept).toBeGreaterThan(0.88);
    // The stand-in fill does not continue seams, so a few ink pixels on a seam land off the clean value.
    expect(metrics.inkGone).toBeGreaterThan(0.85);
    expect(metrics.inkColourGone).toBeGreaterThan(0.99);
    expect(metrics.numbers).toBeGreaterThan(0.99);
  });

  it.each(cases)('keeps printed product detail: the glyph core never selects a door number ($name, $cell px cells)', ({ colour, cell }) => {
    const scene = makeScene(colour, cell);
    const core = glyphMatte(scene, 0);
    let selected = 0, ink = 0, inkSelected = 0;
    for (let i = 0; i < W * H; i++) {
      if (scene.numbers[i] && !scene.ink[i] && core[i]) selected++;
      if (scene.ink[i]) { ink++; if (core[i]) inkSelected++; }
    }
    expect(selected).toBe(0);
    expect(inkSelected / ink).toBeGreaterThan(0.99);
  });

  it('does not fire on ordinary removals: a door-number box, an off-product corner logo, a sticker', () => {
    const scene = makeScene(COLOURS.red!, 6);
    const atlas = atlasFor(scene.product);
    const size = { width: W, height: H };
    expect(localRemovalProductCover(atlas, 'working', size, fullMatte(boxAlpha({ x0: 126, y0: 136, x1: 250, y1: 158 })), TEXT, 'Remove the door numbers')).toBeNull();
    expect(localRemovalProductCover(atlas, 'working', size, fullMatte(boxAlpha({ x0: 320, y0: 360, x1: 395, y1: 395 })), TEXT, 'Remove the corner logo')).toBeNull();
    expect(localRemovalProductCover(atlas, 'working', size, fullMatte(boxAlpha({ x0: 150, y0: 180, x1: 230, y1: 240 })), TEXT, 'Remove the sticker')).toBeNull();
  });

  it('lets a layer remove the product it names, unless its intent is the lettering', () => {
    const scene = makeScene(COLOURS.blue!, 12);
    const second = new Uint8Array(W * H);
    const atlas = atlasFor(scene.product, [{ id: 'product:1', pick: 2, kind: 'product', label: 'product 2',
      box: { left: 0, top: 0, right: 1000, bottom: 1000 }, coverage: 0.01, dominantRgb: [90, 90, 90], reliable: true }], { 'product:1': second });
    const whole = fullMatte(scene.product);
    const size = { width: W, height: H };
    expect(localRemovalProductCover(atlas, 'working', size, whole, { part: 'product' }, 'Remove the mailbox')).toBeNull();
    expect(localRemovalProductCover(atlas, 'working', size, whole, { pick: 1 }, 'Remove the mailbox')).toBeNull();
    expect(localRemovalProductCover(atlas, 'working', size, whole, { pick: 1 }, INTENT)?.partId).toBe('product');
    expect(localRemovalProductCover(atlas, 'working', size, whole, { part: 'product:1' }, 'Remove the second unit')?.partId).toBe('product');
    expect(namesProductAsRemovalTarget({ minus: [{ part: 'product' }, { part: 'numbers' }] }, { id: 'product' })).toBe(true);
    expect(namesProductAsRemovalTarget({ intersect: [{ part: 'product' }, TEXT] }, { id: 'product' })).toBe(false);
  });

  it('ignores an unreliable product and pixels the write limit forbids', () => {
    const scene = makeScene(COLOURS.green!, 6);
    const size = { width: W, height: H };
    const unreliable = atlasFor(new Uint8Array(W * H), [], {});
    expect(localRemovalProductCover({ ...unreliable, isReliable: () => false }, 'working', size, fullMatte(scene.product), TEXT, INTENT)).toBeNull();
    const atlas = atlasFor(scene.product);
    const limit = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) if (scene.ink[i]) limit[i] = 255;
    expect(localRemovalProductCover(atlas, 'working', size, fullMatte(boxAlpha(scene.extent)), TEXT, INTENT, limit)).toBeNull();
  });

  it('reports the measured share and classifies as a matte to tighten', () => {
    const reason = localProductRemovalRefusal({ share: 0.974, solidShare: 0.895 });
    expect(reason.startsWith(COPY.localProductRemovalRefused)).toBe(true);
    expect(reason).toContain('97% of the product, 90% as one solid area');
    expect(reason).toContain(`at most ${LOCAL_REMOVAL_MAX_SOLID_PRODUCT_SHARE * 100}% may be solid`);
    expect(isLocalProductRemovalRefusal(reason)).toBe(true);
    expect(classifyFailureReason(reason)).toBe('outside-matte-drift');
  });
});

describe('refuseProductCoveringRemoval (Ask flow, before rendering)', () => {
  const scene = makeScene(COLOURS.red!, 12);
  const atlas = atlasFor(scene.product, [{ id: 'overlay-text', kind: 'text', label: 'text', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, coverage: 0.3, dominantRgb: [222, 62, 52], reliable: true }]);
  const resolveWith = (alpha: Uint8Array): ResolveMatteFn => () => fullMatte(alpha);
  const program = (source: object, say = INTENT) => ({
    pre: [{ id: 'remove-text', kind: 'patch', where: TEXT, source, detail: 'none' }], post: [], reframe: null,
    intent: [{ layerId: 'remove-text', say }],
  }) as unknown as LayerProgram;

  it('throws a layer refusal with the measured share for every local removal source on the extent', () => {
    for (const source of [{ inpaint: 'lama' }, { inpaint: 'donor' }, { fill: 'match-ring' }, { op: 'remove-mark', params: {} },
      { fill: [255, 255, 255] }]) {
      let caught: unknown = null;
      try { refuseProductCoveringRemoval(program(source), atlas, resolveWith(boxAlpha(scene.extent))); } catch (error) { caught = error; }
      expect(caught).toBeInstanceOf(LayerSourceRefusedError);
      expect((caught as LayerSourceRefusedError).layerId).toBe('remove-text');
      expect(isLocalProductRemovalRefusal((caught as Error).message)).toBe(true);
    }
  });

  it('passes the glyph matte, a colour fill that is not a removal, and a resolve error', () => {
    expect(() => refuseProductCoveringRemoval(program({ inpaint: 'lama' }), atlas, resolveWith(glyphMatte(scene, scene.margin)))).not.toThrow();
    expect(() => refuseProductCoveringRemoval(program({ fill: [40, 90, 200] }, 'Paint the front panel blue'), atlas,
      resolveWith(boxAlpha(scene.extent)))).not.toThrow();
    expect(() => refuseProductCoveringRemoval(program({ inpaint: 'lama' }), atlas, () => { throw new Error('unresolved'); })).not.toThrow();
  });
});
