import { describe, expect, it } from 'vitest';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { PAID_PATCH_PROMPT_LIMIT, paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import { guardProductPrint, routeCatalogueRemoval } from './catalogueRemovalCascade';
import { CLEAN_PLATE_PRINT_PRESERVE, CLEAN_PLATE_PRINT_PRESERVE_SHORT, prepareCleanPlate } from './generatedCleanPlate';
import { checkThroughInkPrint, readThroughInkPrint, seeThroughInk } from './throughInkPrint';

const W = 240, H = 160;
const INK = { rgb: [223, 29, 44] as const, opacity: 0.6 };
type Rect = readonly [number, number, number, number];
/** A plate with a printed number (two bars and a crossbar) and its outline, under the banner's letters. */
const PLATE: Rect = [60, 40, 130, 110];
const STROKES: readonly Rect[] = [[78, 52, 86, 98], [104, 52, 112, 98], [78, 72, 112, 79]];
/** The banner's letters: thick bars crossing the plate, as a stacked italic banner crosses a door label. */
const LETTERS: readonly Rect[] = [[40, 46, 200, 66], [40, 84, 200, 104], [150, 30, 176, 130]];

const inside = (x: number, y: number, [x0, y0, x1, y1]: Rect) => x >= x0 && x < x1 && y >= y0 && y < y1;

/** The product (grained surface, optional plate with print), then the banner composited at its opacity with a soft shadow. */
function scene(options: { print?: boolean; shift?: number; opacity?: number; banner?: boolean; letters?: readonly Rect[] } = {}) {
  const { print = true, shift = 0, opacity = INK.opacity, banner = true, letters = LETTERS } = options;
  const product: Raster = { width: W, height: H, data: new Uint8Array(W * H * 4) };
  const footprint = new Uint8Array(W * H);
  const permission = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let tone = 150 + ((x * 7 + y * 13) % 5);
    if (print && inside(x, y, PLATE)) {
      const edge = x < PLATE[0] + 2 || x >= PLATE[2] - 2 || y < PLATE[1] + 2 || y >= PLATE[3] - 2;
      tone = edge ? 60 : STROKES.some(rect => inside(x - shift, y, rect)) ? 20 : 246;
    }
    product.data.set([tone, tone, tone, 255], (y * W + x) * 4);
    if (letters.some(rect => inside(x, y, rect))) footprint[y * W + x] = 1;
  }
  for (let i = 0; i < permission.length; i++) {
    const x = i % W, y = (i - x) / W;
    for (let dy = -8; dy <= 8 && !permission[i]; dy++) for (let dx = -8; dx <= 8; dx++) {
      if (footprint[(Math.min(H - 1, Math.max(0, y + dy))) * W + Math.min(W - 1, Math.max(0, x + dx))]) { permission[i] = 255; break; }
    }
  }
  const source: Raster = { width: W, height: H, data: product.data.slice() };
  if (banner) for (let i = 0; i < footprint.length; i++) {
    if (!footprint[i]) continue;
    // The overlay's own shadow darkens part of what lies under its letters (offset copy of the letters).
    const x = i % W, y = (i - x) / W;
    const shade = letters.some(rect => inside(x - 4, y - 3, rect)) && !letters.some(rect => inside(x - 8, y - 6, rect)) ? 0.7 : 1;
    for (let c = 0; c < 3; c++) {
      source.data[i * 4 + c] = Math.round(product.data[i * 4 + c]! * shade * (1 - opacity) + INK.rgb[c]! * opacity);
    }
  }
  return { product, source, footprint, permission };
}

function withPixels(raster: Raster, paint: (x: number, y: number) => number | null): Raster {
  const data = raster.data.slice();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const tone = paint(x, y);
    if (tone !== null) data.set([tone, tone, tone], (y * W + x) * 4);
  }
  return { ...raster, data };
}

describe('through-ink print', () => {
  const { product, source, footprint, permission } = scene();
  const read = readThroughInkPrint(source, footprint, INK, permission)!;

  it('reads the print under see-through ink and passes a draft that kept it', () => {
    expect(read).not.toBeNull();
    expect(read.printPixels).toBeGreaterThan(100);
    expect(checkThroughInkPrint(read, product)).toMatchObject({ kept: true, keptShare: 1, addedInkUnder: 0, addedInkBeside: 0 });
  });

  it('fails a draft that erased, garbled or shifted the print', () => {
    const surface = scene({ print: false }).product;
    expect(checkThroughInkPrint(read, surface).kept).toBe(false);
    // Garbled: the number's strokes become a solid dark block.
    const garbled = withPixels(product, (x, y) => inside(x, y, [78, 52, 112, 98]) ? 20 : null);
    expect(checkThroughInkPrint(read, garbled).kept).toBe(false);
    const shifted = scene({ shift: 6 }).product;
    expect(checkThroughInkPrint(read, shifted).kept).toBe(false);
  });

  it('fails a draft that leaves the banner in place, and one that inks new marks beside the letters', () => {
    expect(checkThroughInkPrint(read, source).kept).toBe(false);
    const invented = withPixels(product, (x, y) => inside(x, y, [120, 70, 146, 80]) && !footprint[y * W + x] ? 10 : null);
    const check = checkThroughInkPrint(read, invented);
    expect(check.addedInkBeside).toBeGreaterThan(120);
    expect(check.kept).toBe(false);
  });

  it('reads no print on a bare surface or under opaque ink, so no check runs there', () => {
    const bare = scene({ print: false });
    expect(readThroughInkPrint(bare.source, bare.footprint, INK, bare.permission)).toBeNull();
    const opaque = scene({ opacity: 0.9 });
    expect(seeThroughInk({ ...INK, opacity: 0.9 })).toBe(false);
    expect(readThroughInkPrint(opaque.source, opaque.footprint, { ...INK, opacity: 0.9 }, opaque.permission)).toBeNull();
    expect(readThroughInkPrint(source, new Uint8Array(W * H), INK, permission)).toBeNull();
  });
});

describe('print the banner\'s letters do not cover', () => {
  /** The number's strokes painted out only where the letters leave the plate in view (the gaps of open lettering). */
  const erasedInGaps = (product: Raster, footprint: Uint8Array) => withPixels(product, (x, y) =>
    STROKES.some(rect => inside(x, y, rect)) && !footprint[y * W + x] ? 246 : null);

  it('fails a draft that erased the print in the gaps between thick letters while keeping it under them', () => {
    const { product, source, footprint, permission } = scene();
    const read = readThroughInkPrint(source, footprint, INK, permission)!;
    expect(read.besidePrintPixels).toBeGreaterThan(100);
    const check = checkThroughInkPrint(read, erasedInGaps(product, footprint));
    expect(check.addedInkBeside).toBe(0);
    expect(check.largestLoss).toBeGreaterThan(40);
    expect(check.kept).toBe(false);
  });

  it('checks thin letters through the print beside them, and holds thin letters it cannot read at all', () => {
    const thin: readonly Rect[] = [[40, 50, 200, 56], [40, 90, 200, 96], [150, 30, 156, 130]];
    const printed = scene({ letters: thin });
    const read = readThroughInkPrint(printed.source, printed.footprint, INK, printed.permission)!;
    expect(read.unreadable).toBe(false);
    expect(checkThroughInkPrint(read, printed.product).kept).toBe(true);
    expect(checkThroughInkPrint(read, erasedInGaps(printed.product, printed.footprint)).kept).toBe(false);
    expect(checkThroughInkPrint(read, scene({ print: false, letters: thin }).product).kept).toBe(false);
    // Nothing readable under 6 px letters and no print beside them: unknown, so the photo is held, not called bare.
    const bare = scene({ print: false, letters: thin });
    const blind = readThroughInkPrint(bare.source, bare.footprint, INK, bare.permission)!;
    expect(blind).toMatchObject({ unreadable: true });
    expect(checkThroughInkPrint(blind, bare.product)).toMatchObject({ unreadable: true, kept: false });
    expect(guardProductPrint({ draft: bare.product, accepted: true }, blind))
      .toMatchObject({ accepted: false, reason: 'product-print-unreadable' });
  });
});

describe('the cascade holds a draft that changed the print', () => {
  const { product, source, footprint, permission } = scene();
  const read = readThroughInkPrint(source, footprint, INK, permission);
  const erased = scene({ print: false }).product;

  it('refuses and drops the draft, keeps a kept draft, and is a no-op without print', () => {
    const refused = guardProductPrint({ draft: erased, accepted: true, evidence: { stage: 1 } }, read);
    expect(refused).toMatchObject({ accepted: false, reason: 'product-print-changed', evidence: { stage: 1, throughInkPrint: { kept: false } } });
    expect(refused.draft).toBeUndefined();
    const kept = guardProductPrint({ draft: product, accepted: true }, read);
    expect(kept).toMatchObject({ draft: product, accepted: true, evidence: { throughInkPrint: { kept: true } } });
    const untouched = { draft: erased, accepted: true };
    expect(guardProductPrint(untouched, null)).toBe(untouched);
  });

  it('routes to review with no draft to write when every stage erased the print', async () => {
    const feasible = { feasibilityClass: 'plausible-surface', reasonCode: 'surface',
      metrics: { transmittance: 0.4, inkNullspaceSnr: null, boundaryPairs: 0, occludedFraction: null } } as const;
    const stage = async () => guardProductPrint({ draft: erased, accepted: true }, read);
    const result = await routeCatalogueRemoval(feasible, { sibling: stage, local: stage, paid: stage });
    expect(result.decision).toMatchObject({ status: 'review', selected: null, reason: 'product-print-changed' });
    expect(result.draft).toBeUndefined();
  });
});

describe('the clean plate asks to keep print under see-through ink', () => {
  const plan = (opacity: number, route: 'auto' | 'envelope', fitted = true) => {
    const { source, permission, footprint } = scene({ opacity });
    const big: Raster = { width: 900, height: 700, data: new Uint8Array(900 * 700 * 4) };
    const bigPermission = new Uint8Array(900 * 700), bigFootprint = new Uint8Array(900 * 700);
    for (let y = 0; y < 700; y++) for (let x = 0; x < 900; x++) {
      const tone = 150 + ((x * 7 + y * 13) % 5);
      big.data.set([tone, tone, tone, 255], (y * 900 + x) * 4);
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const at = (y + 270) * 900 + x + 330;
      big.data.set(source.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 4), at * 4);
      bigPermission[at] = permission[y * W + x]!;
      bigFootprint[at] = footprint[y * W + x] ? 255 : permission[y * W + x] ? 128 : 0;
    }
    return prepareCleanPlate(big, bigPermission, { footprint: bigFootprint, route,
      ...(fitted ? { ink: { ...INK, opacity } } : {}) })!;
  };

  it('adds the clause on both routes for see-through ink and leaves opaque ink and unknown ink unchanged', () => {
    for (const route of ['auto', 'envelope'] as const) {
      const seeThrough = plan(0.6, route), opaque = plan(0.9, route), unknown = plan(0.9, route, false);
      expect(seeThrough.payload.prompt).toContain(`${CLEAN_PLATE_PRINT_PRESERVE} left intact.`);
      expect(seeThrough.payload.prompt.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);
      expect(opaque.payload.prompt).not.toContain('show through the marking');
      expect(opaque.payload).toEqual(unknown.payload);
      const { prompt: withClause, ...seeThroughRest } = seeThrough.payload;
      const { prompt: without, ...opaqueRest } = opaque.payload;
      expect(without).not.toContain('left intact');
      expect(Object.keys(seeThroughRest)).toEqual(Object.keys(opaqueRest));
      expect(seeThrough.route).toBe(opaque.route);
      // Same photo, ink fitted or not: one request apart from the clause.
      const { prompt: unfitted, ...unknownRest } = plan(0.6, route, false).payload;
      expect(withClause.replace(`, and ${CLEAN_PLATE_PRINT_PRESERVE} left intact`, '')).toBe(unfitted);
      expect(seeThroughRest).toEqual(unknownRest);
    }
  });

  it('keeps both asks inside the prompt limit beside a same-photo reference, at the widest carrier', () => {
    const prompt = paidPatchPrompt({ kind: 'remove', width: 3072, height: 1264, taskClass: 'remove-mark', target: 'marking',
      surface: 'untinted factory finish', preserve: `the hardware, matching Image 3, and ${CLEAN_PLATE_PRINT_PRESERVE_SHORT}` });
    expect(prompt).toContain(`matching Image 3, and ${CLEAN_PLATE_PRINT_PRESERVE_SHORT} left intact.`);
    expect(prompt.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);
  });
});
