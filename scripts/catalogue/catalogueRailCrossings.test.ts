import { expect, it, describe } from 'vitest';
import { MAX_RAIL_CROP_AREA } from '@/lib/automation/generalImage/sources/railExtrusion';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { outsideWrites, removalMaskAtlas } from '../engine-eval/removalMaskAtlas';
import { extrudeCatalogueCrossings } from './catalogueRailCrossings';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { continueCatalogueEdges } from './catalogueEdgeContinuation';
import { PAID_PATCH_PROMPT_LIMIT, paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import { guardProductPrint, routeCatalogueRemoval } from './catalogueRemovalCascade';
import { CLEAN_PLATE_PRINT_PRESERVE, CLEAN_PLATE_PRINT_PRESERVE_SHORT, prepareCleanPlate } from './generatedCleanPlate';
import { checkThroughInkPrint, readThroughInkPrint, seeThroughInk } from './throughInkPrint';

const width = 421, height = 329;
const patch = { x: 115, y: 84, width: 360, height: 294 };

function scene(scaleX: number, scaleY: number, endsEarly = false, completeDraft = false) {
  const w = Math.ceil(width * scaleX), h = Math.ceil(height * scaleY);
  const permission = new Uint8Array(w * h);
  const protectedPixels = new Uint8Array(w * h);
  const matteAlpha = new Uint8Array(w * h);
  const source: Raster = { width: w, height: h, data: new Uint8Array(w * h * 4) };
  const truth = { ...source, data: source.data.slice() };
  const draft = { ...source, data: source.data.slice() };
  const section = (v: number) => 106 * Math.exp(-((v + 5) ** 2) / 6)
    - 66 * Math.exp(-((v - 1) ** 2) / 8) + 45 * Math.exp(-((v - 8) ** 2) / 5);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = (x + 0.5) / scaleX - 0.5;
      const py = (y + 0.5) / scaleY - 0.5;
      const acrossRail = Math.round(py - 100);
      const acrossUpright = Math.round((px - 250 + (py - 230) / 4) / Math.hypot(1, 1/4));
      const onRail = px < 220 && (!endsEarly || px <= 120);
      const onUpright = py > 162 && !endsEarly;
      const tone = Math.round(104 + (onRail ? section(acrossRail) : 0) + (onUpright ? section(acrossUpright) : 0));
      const blocked = (px >= 90 && px < 151 && py >= 78 && py < 126)
        || (py >= 212 && py < 255 && px >= 220 && px < 279)
        || (py >= 162 && py < 207 && px >= 345 && px < 382);
      const protectedPrint = blocked && px >= 109 && px < 114 && py >= 97 && py < 104;
      const partialPermission = blocked && px >= 121 && px < 123 && py >= 88 && py < 115;
      const transparent = blocked && px >= 129 && px < 132 && py >= 96 && py < 103;
      const pixel = y * w + x;
      const coverage = transparent ? 122 : 255;
      const neutral = [tone, tone + 4, tone - 6, coverage];
      const red = [215, 30, 80, coverage];
      permission[pixel] = partialPermission ? 127 : blocked && !protectedPrint ? 255 : 0;
      matteAlpha[pixel] = permission[pixel]!;
      protectedPixels[pixel] = protectedPrint ? 255 : 0;
      source.data.set(blocked ? red : neutral, pixel * 4);
      truth.data.set(protectedPrint || partialPermission || transparent ? red : neutral, pixel * 4);
      draft.data.set(completeDraft ? truth.data.subarray(pixel * 4, pixel * 4 + 4)
        : permission[pixel] === 255 && !transparent ? [104, 108, 98, coverage]
        : source.data.subarray(pixel * 4, pixel * 4 + 4), pixel * 4);
    }
  }
  const roi = { x: 36, y: 24, width: patch.width, height: patch.height };
  const alpha = new Uint8Array(roi.width * roi.height);
  if (scaleX === 1 && scaleY === 1) {
    for (let y = 0; y < roi.height; y++) {
      const start = (roi.y + y) * w + roi.x;
      alpha.set(matteAlpha.subarray(start, start + roi.width), y * roi.width);
    }
  }
  const matte: ResolvedMatte = { roi, alpha, band: new Uint8Array(alpha.length), reliable: true, edge: 'bounded' };
  return { source, draft, truth, matte, permission, protectedPixels };
}

function maskedError(result: Raster, truth: Raster, permission: Uint8Array) {
  let error = 0;
  for (let i = 0; i < permission.length; i++) {
    if (permission[i] !== 255) continue;
    for (let c = 0; c < 3; c++) error += Math.abs(result.data[4 * i + c]! - truth.data[4 * i + c]!);
  }
  return error;
}

it('fits independent rail and slanted upright crossings in one oversized matte with a third flat zone', () => {
  const work = scene(1, 1);
  const native = scene(1.67, 1.53);
  expect(work.matte.alpha.length).toBeGreaterThan(MAX_RAIL_CROP_AREA);
  const repaired = extrudeCatalogueCrossings({ ...work, working: work.source, native });
  expect(repaired.metrics.fitCalls).toBeGreaterThanOrEqual(2);
  expect(repaired.metrics.maxWindowPixels).toBeLessThanOrEqual(MAX_RAIL_CROP_AREA);
  expect(repaired.metrics.crossingsExtruded).toBeGreaterThanOrEqual(2);
  const originalRails = repaired.measurePreview(work.draft);
  expect(originalRails.witnessed).toBeGreaterThanOrEqual(2);
  expect(originalRails.minEnergyRetention).toBeLessThan(0.9);
  expect(repaired.measurePreview(repaired.preview).minEnergyRetention).toBeGreaterThanOrEqual(0.9);
  for (const [grid, raster] of [[work, repaired.preview], [native, repaired.result]] as const) {
    const limit = grid.permission.map((value, i) => value === 255 && grid.source.data[4 * i + 3] === 255 ? 255 : 0);
    expect(outsideWrites(grid.draft, raster, limit)).toBe(0);
    expect(raster.data.filter((_, i) => i % 4 === 3)).toEqual(grid.source.data.filter((_, i) => i % 4 === 3));
    expect(maskedError(raster, grid.truth, limit)).toBeLessThan(0.5 * maskedError(grid.draft, grid.truth, limit));
    const flat = Math.floor(grid.source.height * 184 / height) * grid.source.width + Math.floor(grid.source.width * 356 / width);
    expect(raster.data.slice(4 * flat, 4 * flat + 4)).toEqual(grid.draft.data.slice(4 * flat, 4 * flat + 4));
  }
});

it.each([true, false])('preserves the draft when the rail is one-sided (%s) or already complete', endsEarly => {
  const work = scene(1, 1, endsEarly, !endsEarly);
  const outcome = extrudeCatalogueCrossings({ ...work, working: work.source });
  expect(outcome.metrics.fitCalls).toBeGreaterThan(0);
  if (!endsEarly) expect(outcome.metrics.existingFill).toBeGreaterThan(0);
  expect(outcome.metrics.crossingsExtruded).toBe(0);
  expect(outcome.result).toBe(work.draft);
});

function addShelf(target: ReturnType<typeof scene>, sx: number, sy: number) {
  const stops = [];
  for (let y = Math.ceil(90 * sy); y < 110 * sy; y++) for (let x = Math.ceil(92 * sx); x < 149 * sx; x++) {
    const p = y * target.source.width + x;
    if (target.permission[p] !== 255 || target.source.data[p * 4 + 3] !== 255) continue;
    const luma = x < 119 * sx && y >= 95 * sy && y <= 104 * sy ? 218 : 104;
    target.draft.data.set([luma, luma, luma], p * 4);
    target.source.data.set([215, 30, 80].map(channel => Math.round(channel * 0.6 + luma * 0.4)), p * 4);
    stops.push(p);
  }
  return stops;
}

it('stops a fitted rail strip at an intact interior shelf edge witnessed through the ink', () => {
  const work = scene(1, 1, false, true);
  addShelf(work, 1, 1);
  const outcome = extrudeCatalogueCrossings({ ...work, working: work.source });
  expect(outcome.metrics.interiorEndpoints).toBeGreaterThan(0);
  expect(outcome.result.data).toEqual(work.draft.data);
});

it('checks the native shelf endpoint separately when it is only visible on the native grid', () => {
  const work = scene(1, 1);
  const native = scene(1.67, 1.53);
  const stops = addShelf(native, 1.67, 1.53);
  const outcome = extrudeCatalogueCrossings({ ...work, working: work.source, native });
  expect(outcome.metrics.interiorEndpoints).toBe(0);
  expect(outcome.metrics.nativeInteriorEndpoints).toBeGreaterThan(0);
  expect(outcome.metrics.previewChanged).toBeGreaterThan(0);
  expect(stops.every(p => outcome.result.data[4 * p] === native.draft.data[4 * p])).toBe(true);
});

describe('catalogueEdgeContinuation', () => {
  const seam = [36, 62, 86, 255];
  const panel = [146, 154, 171, 255];
  const mark = [225, 19, 28, 255];

  function fixture(size: { width: number; height: number }, mask: Uint8Array, vertical = false) {
    const { width, height } = size;
    const center = Math.floor((vertical ? width : height) / 2);
    const clean = new Uint8Array(width * height * 4);
    const source = clean.slice(), draft = clean.slice();
    for (let i = 0; i < mask.length; i++) {
      const line = vertical ? i % width : Math.floor(i / width);
      const color = line < center ? seam : panel;
      clean.set(color, 4 * i);
      source.set(mask[i] ? mark : color, 4 * i);
      draft.set(mask[i] ? panel : color, 4 * i);
    }
    return { clean, source: { ...size, data: source }, draft: { ...size, data: draft } };
  }

  function crossingMask(width: number, height: number, vertical = false) {
    const mask = new Uint8Array(width * height);
    const x = Math.floor(width / 2), y = Math.floor(height / 2);
    for (let row = y - (vertical ? 5 : 2); row < y + (vertical ? 4 : 2); row++) {
      mask.fill(255, row * width + x - (vertical ? 2 : 5), row * width + x + (vertical ? 2 : 4));
    }
    return mask;
  }

  describe('cohort edge continuation', () => {
    it.each([false, true])('continues the source edge through the mask on both flanks, vertical=%s', vertical => {
      const size = { width: 65, height: 49 };
      const mask = crossingMask(size.width, size.height, vertical);
      const { source, draft, clean } = fixture(size, mask, vertical);
      const actual = continueCatalogueEdges(source, draft, mask);
      expect(actual.spans).toBeGreaterThan(0);
      expect(actual.confirmed).toBeGreaterThan(0);
      expect(actual.changed).toBe(18);
      expect(actual.raster.data).toEqual(clean);
      expect(outsideWrites(draft, actual.raster, mask)).toBe(0);
      const finished = continueCatalogueEdges(source, actual.raster, mask);
      expect(finished.confirmed).toBeGreaterThan(0);
      expect(finished.raster).toBe(actual.raster);
    });

    it.each(['misaligned', 'transparent', 'wide', 'protected'] as const)(
      'reaches the span checks and keeps the existing draft when the flank is %s', flaw => {
        const width = 97, height = 49, y = Math.floor(height / 2);
        const edge = Math.floor(width / 2) + 4;
        const mask = crossingMask(width, height);
        if (flaw === 'wide') {
          mask.fill(255, (y - 1) * width + 12, (y - 1) * width + 84);
          mask.fill(255, (y - 2) * width + 12, (y - 2) * width + 84);
        }
        const { source, draft } = fixture({ width, height }, mask);
        const protectedPixels = new Uint8Array(mask.length);
        for (let row = y - 5; row <= y + 4; row++) {
          for (let x = edge; x < width; x++) {
            const pixel = row * width + x;
            if (flaw === 'misaligned' && row === y - 1) source.data.set(panel, 4 * pixel);
            if (flaw === 'transparent') source.data[4 * pixel + 3] = 0;
            if (flaw === 'protected') protectedPixels[pixel] = 255;
          }
        }
        const actual = continueCatalogueEdges(source, draft, mask, protectedPixels);
        expect(actual.spans).toBeGreaterThan(0);
        const guard = {
          misaligned: 'disagreeingGeometry',
          transparent: 'transparentReads',
          wide: 'wideSpans',
          protected: 'protectedReads',
        } as const;
        expect(actual.rejected[guard[flaw]]).toBeGreaterThan(0);
        expect(actual.changed).toBe(0);
        expect(actual.raster).toBe(draft);
      },
    );

    it.each([{ side: seam }, { side: [90, 118, 173, 255] }])('keeps a draft edge within source alignment uncertainty (%j)', ({ side }) => {
      const width = 65, height = 49, y = Math.floor(height / 2);
      const mask = crossingMask(width, height);
      const { source, draft } = fixture({ width, height }, mask);
      for (let x = 27; x < 36; x++) {
        draft.data.set(side, 4 * ((y - 2) * width + x));
      }
      const actual = continueCatalogueEdges(source, draft, mask);
      expect(actual.confirmed).toBeGreaterThan(0);
      expect(actual.rejected.existingEdge).toBeGreaterThan(0);
      expect(actual.raster).toBe(draft);
    });

    it('executes on working and native grids and retains touching same-colour print across rounding', () => {
      const native = { width: 117, height: 91 };
      const working = { width: 61, height: 47 };
      const sourceMask = crossingMask(native.width, native.height);
      for (let y = 41; y < 43; y++) sourceMask.fill(255, y * native.width + 53, y * native.width + 62);
      const protectedPixels = new Uint8Array(sourceMask.length);
      const neighbor = 46 * native.width + 62;
      sourceMask[neighbor] = protectedPixels[neighbor] = 255;
      const atlas: PartAtlas = {
        workingSize: working, nativeSize: native, getMask: () => null,
        isReliable: () => false, listPicks: () => [], listParts: () => [],
      };
      const limit = removalMaskAtlas(atlas, 'mark', native, working, sourceMask, protectedPixels);
      const high = fixture(native, limit.limit);
      high.source.data.set(mark, 4 * neighbor);
      high.draft.data.set(mark, 4 * neighbor);
      const low = fixture(working, limit.work);
      const grids = [
        [low, limit.work, limit.workProtected],
        [high, limit.limit, protectedPixels],
      ] as const;
      expect(limit.workProtected?.some(Boolean)).toBe(true);
      for (const [input, mask, protect] of grids) {
        const actual = continueCatalogueEdges(input.source, input.draft, mask, protect);
        expect(actual.confirmed).toBeGreaterThan(0);
        expect(actual.changed).toBeGreaterThan(0);
        expect(outsideWrites(input.source, actual.raster, mask)).toBe(0);
        expect(outsideWrites(input.draft, actual.raster, mask)).toBe(0);
        expectAlpha(input.source, actual.raster);
      }
    });
  });

  function expectAlpha(before: Raster, after: Raster) {
    expect(after.data.every((value, i) => i % 4 !== 3 || before.data[i] === value)).toBe(true);
  }
});

describe('throughInkPrint', () => {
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
});
