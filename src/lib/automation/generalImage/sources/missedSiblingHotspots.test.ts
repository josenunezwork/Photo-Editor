import { describe, expect, it, vi } from 'vitest';
import type { PartAtlas, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { buildVerificationDossier } from '@/lib/automation/generalImage/verificationDossier';
import { measureMissedSiblings, MISSED_SIBLING_MAX_HOTSPOTS } from './missedSiblingHotspots';
import { missedSiblingProtectedFrame } from './missedSiblingProtection';
import { measureRemovalDraftDefects } from './removalFloorTrigger';

const W = 300, H = 220;
type Rgb = readonly [number, number, number];
const DROP: Rgb = [92, 58, 34];
/** A kept pale plate: close enough to the surface that a drop-coloured dot on it reads like a drop. */
const PRODUCT = { x0: 190, y0: 60, x1: 260, y1: 160 } as const;
const PRODUCT_RGB: Rgb = [214, 216, 222];
/** Drops the matte covers (and the draft fills) and drops it never covered. */
const REMOVED = [[40, 40], [90, 60], [150, 45], [60, 120], [120, 150], [170, 110]] as const;
const MISSED = [[100, 105], [45, 175]] as const;
/** A drop-coloured rivet on the kept product. */
const RIVET = [212, 110] as const;

function noise(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (((h ^ (h >>> 16)) >>> 0) / 0x100000000 - 0.5) * 6;
}
const surface = (x: number, y: number): Rgb => { const n = noise(x, y); return [226 + n, 222 + n, 214 + n]; };
const inDisc = (x: number, y: number, [cx, cy]: readonly [number, number], r = 4) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
const inProduct = (x: number, y: number) => x >= PRODUCT.x0 && x < PRODUCT.x1 && y >= PRODUCT.y0 && y < PRODUCT.y1;

function raster(pixel: (x: number, y: number) => Rgb): Raster {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const [r, g, b] = pixel(x, y);
    data.set([r, g, b, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, data };
}
function mask(inside: (x: number, y: number) => boolean): Uint8Array {
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (inside(x, y)) out[y * W + x] = 255;
  return out;
}
const matteOf = (alpha: Uint8Array): ResolvedMatte =>
  ({ roi: { x: 0, y: 0, width: W, height: H }, alpha, band: new Uint8Array(W * H), reliable: true });

const scene = (x: number, y: number, drops: readonly (readonly [number, number])[]): Rgb =>
  inProduct(x, y) ? (inDisc(x, y, RIVET) ? DROP : PRODUCT_RGB) : drops.some(drop => inDisc(x, y, drop)) ? DROP : surface(x, y);
const before = raster((x, y) => scene(x, y, [...REMOVED, ...MISSED]));
/** The clean-up draft: the covered drops are gone, the others and the product are untouched. */
const draft = raster((x, y) => scene(x, y, MISSED));
const matte = matteOf(mask((x, y) => REMOVED.some(drop => inDisc(x, y, drop, 6))));
const productFrame = mask(inProduct);
const covers = (box: { x: number; y: number; width: number; height: number }, [cx, cy]: readonly [number, number]) =>
  cx >= box.x && cx < box.x + box.width && cy >= box.y && cy < box.y + box.height;

describe('measureMissedSiblings', () => {
  it('boxes the drops the matte never covered and nothing on the protected product', () => {
    const read = measureMissedSiblings({ before, draft, matte, protection: () => productFrame });
    expect(read).toMatchObject({ refusal: null, removed: REMOVED.length, missed: MISSED.length });
    expect(read.hotspots).toHaveLength(MISSED_SIBLING_MAX_HOTSPOTS);
    for (const drop of MISSED) expect(read.hotspots.filter(spot => covers(spot.box, drop))).toHaveLength(1);
    expect(read.hotspots.some(spot => covers(spot.box, RIVET))).toBe(false);
  });

  it('counts the product rivet as a miss when no protection is given (why the witness asks for one)', () => {
    const read = measureMissedSiblings({ before, draft, matte });
    expect(read.missed).toBe(MISSED.length + 1);
  });

  it('reports nothing when every drop was covered', () => {
    const all = matteOf(mask((x, y) => [...REMOVED, ...MISSED].some(drop => inDisc(x, y, drop, 6))));
    const clean = raster((x, y) => scene(x, y, []));
    expect(measureMissedSiblings({ before, draft: clean, matte: all, protection: () => productFrame }))
      .toMatchObject({ refusal: null, missed: 0, hotspots: [] });
  });

  it('does not search for a single object with stray matte fragments, and never asks for the protection', () => {
    // The saved-capture shape: one object holding most of the matte, plus small fragments left by fringe growth.
    const object = (x: number, y: number) => ((x - 110) / 70) ** 2 + ((y - 100) / 22) ** 2 <= 1;
    const fragments = [[30, 30], [60, 170], [190, 40], [180, 180], [20, 110], [150, 20]] as const;
    const fragmented = matteOf(mask((x, y) => object(x, y) || fragments.some(spot => inDisc(x, y, spot, 2))));
    const protection = vi.fn(() => productFrame);
    const withObject = raster((x, y) => (object(x, y) ? DROP : scene(x, y, [...MISSED, ...fragments])));
    const read = measureMissedSiblings({ before: withObject, draft, matte: fragmented, protection });
    expect(read).toMatchObject({ refusal: 'not-an-instance-set', missed: 0, hotspots: [] });
    expect(protection).not.toHaveBeenCalled();
  });

  it('refuses a draft or matte on another grid', () => {
    const small = { width: W - 1, height: H, data: new Uint8Array((W - 1) * H * 4) };
    expect(measureMissedSiblings({ before, draft: small, matte }).refusal).toBe('size-mismatch');
    expect(measureMissedSiblings({ before, draft, matte: { ...matte, roi: { x: 10, y: 0, width: W, height: H } } }).refusal).toBe('size-mismatch');
  });
});

describe('removal witness: advisory missed-sibling hotspots', () => {
  const input = { before, draft, matte };

  it('adds advisory hotspots only when asked with a protection, and never a kind', () => {
    const plain = measureRemovalDraftDefects(input, { advisory: true });
    const withRead = measureRemovalDraftDefects(input, { advisory: true, missedSiblingProtection: () => productFrame });
    const spots = (withRead.localHotspots ?? []).filter(spot => spot.kind === 'missed-sibling');
    expect((plain.localHotspots ?? []).some(spot => spot.kind === 'missed-sibling')).toBe(false);
    expect(spots).toHaveLength(MISSED.length);
    expect(spots.every(spot => spot.advisory)).toBe(true);
    for (const drop of MISSED) expect(spots.some(spot => covers(spot.box, drop))).toBe(true);
    // Everything the deciding witness reports is unchanged: same verdict, kinds, scores and matte-local hotspots.
    expect({ ...withRead, localHotspots: (withRead.localHotspots ?? []).filter(spot => spot.kind !== 'missed-sibling') })
      .toEqual({ ...plain, localHotspots: plain.localHotspots ?? [] });
  });

  it('ignores the protection without the advisory reads (the deciding witness is unchanged)', () => {
    const protection = vi.fn(() => productFrame);
    expect(measureRemovalDraftDefects(input, { missedSiblingProtection: protection })).toEqual(measureRemovalDraftDefects(input));
    expect(protection).not.toHaveBeenCalled();
  });

  it('reaches the verification dossier as an advisory hotspot line and a crop seed', () => {
    const witness = measureRemovalDraftDefects(input, { advisory: true, missedSiblingProtection: () => productFrame });
    const dossier = buildVerificationDossier({ width: W, height: H, witnesses: [{ layerId: 'l-remove', witness }] });
    expect(dossier.lines.filter(line => /Witness hotspot missed-sibling at \d+,\d+,\d+,\d+ \(score [\d.]+ vs 0\.75, advisory\)/.test(line)).length)
      .toBeGreaterThan(0);
    expect(dossier.hotspots.filter(spot => spot.source === 'missed-sibling')).toHaveLength(MISSED.length);
  });
});

describe('missedSiblingProtectedFrame', () => {
  const table = mask(() => true);
  const lid = mask((x, y) => x < 20 && y < 20);
  const masks: Record<string, Uint8Array> = { product: productFrame, table, lid, drops: matte.alpha };
  const atlas = {
    workingSize: { width: W, height: H },
    getMask: (ref: { part?: string }) => (ref.part ? masks[ref.part] ?? null : null),
    listParts: () => Object.keys(masks),
    listEdgeProtectedParts: () => [],
  } as unknown as PartAtlas;
  const set = (frame: Uint8Array, x: number, y: number) => frame[y * W + x] === 1;

  it('masks parts the matte does not touch and leaves the surface the instances lie on searchable', () => {
    const frame = missedSiblingProtectedFrame(atlas, undefined, matte);
    expect(set(frame, 240, 150)).toBe(true); // the product beside the drops
    expect(set(frame, 5, 5)).toBe(true); // another object elsewhere
    expect(set(frame, MISSED[0][0], MISSED[0][1])).toBe(false); // the table overlaps the matte: still searched
  });

  it('always masks what the layer protects, even where the matte overlaps it', () => {
    const frame = missedSiblingProtectedFrame(atlas, { part: 'table' }, matte);
    expect(set(frame, MISSED[0][0], MISSED[0][1])).toBe(true);
  });

  it('returns an empty frame for a matte on another grid', () => {
    const frame = missedSiblingProtectedFrame(atlas, undefined, { roi: { x: 0, y: 0, width: W + 1, height: H }, alpha: matte.alpha });
    expect(frame.some(Boolean)).toBe(false);
  });
});
