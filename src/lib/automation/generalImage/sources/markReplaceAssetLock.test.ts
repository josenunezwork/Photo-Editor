import { describe, expect, it, vi } from 'vitest';
import { applyHomography, homographyFromUnitSquare, type QuadCorners } from '@/lib/homography';
import type { RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { executeMarkReplaceSandwich, type MarkReplaceSandwichResult } from './assetSource';
import type { GenerativeSourceRequest } from './types';

/**
 * Mark-replace asset lock: the replacement graphic is placed from the supplied file on-device; the one paid call
 * may only rebuild the blank substrate under the old mark. It never receives the asset, and whatever it returns
 * (a clean plate, a plate with an invented logo, a plate where it "drew" the replacement itself) cannot change the
 * hue of the asset's opaque pixels or leave model-drawn ink beside them.
 */

const W = 144, H = 112;
const ART_W = 36, ART_H = 20;
const INK: readonly [number, number, number] = [36, 86, 164];

function isStroke(x: number, y: number): boolean {
  return x >= 2 && x < ART_W - 2 && y >= 2 && y < ART_H - 2 && (x < 8 || y < 6 || y >= ART_H - 6 || (x >= 20 && x < 26));
}

function fixture() {
  const clean = new Uint8Array(W * H * 4), allowed = new Uint8Array(W * H), protectedMask = new Uint8Array(W * H);
  const oldMark = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    const inSlot = x >= 18 && x < 126 && y >= 16 && y < 96;
    if (inSlot && x < 28 && y < 32) protectedMask[i] = 255;
    else if (inSlot) allowed[i] = 255;
    // Crossing rails make a flat local fill fail, so the paid clean plate is requested deterministically.
    const tone = Math.max(0, Math.min(255, (y % 14 < 7 ? 55 : 180) + ((x + y) % 2 === 0 ? 2 : -2)));
    clean.set([tone, tone, tone, 255], i * 4);
  }
  const marked = clean.slice();
  for (let y = 26; y < 78; y++) for (let x = 44; x < 88; x++) {
    const i = y * W + x, p = i * 4;
    oldMark[i] = 255;
    marked[p] = Math.min(255, Math.round(clean[p]! * 0.8 + 44));
    marked[p + 1] = Math.round(clean[p + 1]! * 0.8 + 8);
    marked[p + 2] = Math.round(clean[p + 2]! * 0.8 + 8);
  }
  const art = new Uint8Array(ART_W * ART_H * 4);
  for (let y = 0; y < ART_H; y++) for (let x = 0; x < ART_W; x++) if (isStroke(x, y)) art.set([...INK, 255], (y * ART_W + x) * 4);
  const placementCorners: QuadCorners = [{ x: 34, y: 28 }, { x: 112, y: 32 }, { x: 108, y: 80 }, { x: 38, y: 76 }];
  const roi = { x: 0, y: 0, width: W, height: H };
  return {
    rgbCrop: { width: W, height: H, roi, data: marked } satisfies RgbCrop,
    clean,
    asset: { width: ART_W, height: ART_H, data: art },
    allowed,
    protectedMask,
    oldMark,
    ring: computeRing(allowed, W, H, 10),
    placementCorners,
  };
}

type Fixture = ReturnType<typeof fixture>;
type PlateFn = (req: GenerativeSourceRequest, f: Fixture) => Uint8Array;

async function run(f: Fixture, plate: PlateFn | null) {
  const requests: GenerativeSourceRequest[] = [];
  const runGenerative = vi.fn(async (req: GenerativeSourceRequest): Promise<RgbCrop> => {
    requests.push(req);
    return { ...req.rgbCrop, data: plate!(req, f) };
  });
  const result = await executeMarkReplaceSandwich({
    rgbCrop: f.rgbCrop,
    asset: f.asset,
    allowed: f.allowed,
    ring: f.ring,
    markReplace: {
      oldMarkAlpha: f.oldMark,
      placementCorners: f.placementCorners,
      protectedMask: f.protectedMask,
      localMethod: 'match-ring',
      allowCleanPlateEscalation: plate !== null,
    },
    ctx: plate ? { runGenerative } : {},
  });
  return { result, requests, calls: runGenerative.mock.calls.length };
}

/** Output pixels under the asset's opaque stroke core (3x3 all-stroke in the file), mapped through the placed quad. */
function strokeCore(result: MarkReplaceSandwichResult): number[] {
  const h = homographyFromUnitSquare(result.corners)!;
  const out = new Set<number>();
  for (let y = 1; y < ART_H - 1; y++) for (let x = 1; x < ART_W - 1; x++) {
    let core = true;
    for (let dy = -1; dy <= 1 && core; dy++) for (let dx = -1; dx <= 1; dx++) if (!isStroke(x + dx, y + dy)) { core = false; break; }
    if (!core) continue;
    const p = applyHomography(h, { x: (x + 0.5) / ART_W, y: (y + 0.5) / ART_H })!;
    out.add(Math.floor(p.y) * W + Math.floor(p.x));
  }
  return [...out];
}

/** Pixels inside the placed quad that the asset leaves transparent (≥2 px from any stroke in the file). */
function quadGaps(result: MarkReplaceSandwichResult): number[] {
  const h = homographyFromUnitSquare(result.corners)!;
  const out = new Set<number>();
  for (let y = 0; y < ART_H; y++) for (let x = 0; x < ART_W; x++) {
    let near = false;
    for (let dy = -2; dy <= 2 && !near; dy++) for (let dx = -2; dx <= 2; dx++) if (isStroke(x + dx, y + dy)) { near = true; break; }
    if (near) continue;
    const p = applyHomography(h, { x: (x + 0.5) / ART_W, y: (y + 0.5) / ART_H })!;
    out.add(Math.floor(p.y) * W + Math.floor(p.x));
  }
  return [...out];
}

const blueShare = (d: Uint8Array, i: number) => d[i * 4 + 2]! / Math.max(1, d[i * 4]! + d[i * 4 + 1]! + d[i * 4 + 2]!);
const redExcess = (d: Uint8Array, i: number) => d[i * 4]! - Math.max(d[i * 4 + 1]!, d[i * 4 + 2]!);

/** Ground-truth clean substrate inside the sent mask. */
const cleanPlate: PlateFn = (req, f) => {
  const data = req.rgbCrop.data.slice();
  for (let i = 0; i < req.alpha.length; i++) if (req.alpha[i]) data.set(f.clean.subarray(i * 4, i * 4 + 4), i * 4);
  return data;
};

/** The model ignores "blank" and paints its own saturated red wordmark across the whole sent mask. */
const inventedLogo: PlateFn = (req, f) => {
  const data = cleanPlate(req, f);
  for (let i = 0; i < req.alpha.length; i++) {
    const x = i % W, y = Math.floor(i / W);
    if (req.alpha[i] && (x + y) % 6 < 3) data.set([220, 30, 30, 255], i * 4);
  }
  return data;
};

/** The model guesses the replacement and redraws it, warped and orange, over the clean plate. */
const redrawnAsset: PlateFn = (req, f) => {
  const data = cleanPlate(req, f);
  for (let i = 0; i < req.alpha.length; i++) {
    const x = i % W, y = Math.floor(i / W);
    if (req.alpha[i] && x >= 50 && x < 82 && (x < 58 || y < 36 || y >= 66)) data.set([236, 128, 24, 255], i * 4);
  }
  return data;
};

describe('mark-replace asset lock', () => {
  it('sends the paid clean-plate call only the original photo and the old-mark footprint, never the asset', async () => {
    const f = fixture();
    const { requests, calls, result } = await run(f, cleanPlate);
    expect(calls).toBe(1);
    const [req] = requests;
    expect(req!.patchKind).toBe('clean-plate');
    expect(req!.cropOnly).toBe(true);
    expect(req!.refs).toEqual([]);
    // Byte-identical to the input crop: no asset pixel is composited before the paid call.
    expect(Buffer.from(req!.rgbCrop.data).equals(Buffer.from(f.rgbCrop.data))).toBe(true);
    let inkPixels = 0, maskOutsideAllowed = 0, maskPixels = 0;
    for (let i = 0; i < W * H; i++) {
      const p = i * 4;
      if (Math.abs(req!.rgbCrop.data[p]! - INK[0]) < 6 && Math.abs(req!.rgbCrop.data[p + 1]! - INK[1]) < 6
        && Math.abs(req!.rgbCrop.data[p + 2]! - INK[2]) < 6) inkPixels++;
      if (!req!.alpha[i]) continue;
      maskPixels++;
      if (!f.allowed[i] || f.protectedMask[i]) maskOutsideAllowed++;
    }
    expect(inkPixels).toBe(0);
    expect(maskOutsideAllowed).toBe(0);
    expect(maskPixels).toBeGreaterThan(0);
    // The brief asks for a blank substrate; nothing about the replacement graphic.
    expect(req!.prompt).toMatch(/blank/u);
    expect(req!.prompt).not.toMatch(/\b(?:logo|graphic|asset|replacement|brand|wordmark)\b/iu);
    expect(result.substrateSource).toBe('paid-clean-plate');
  });

  it('keeps the asset hue under every paid return and never shows model-drawn ink inside the placed graphic', async () => {
    const f = fixture();
    const local = await run(f, null);
    const core = strokeCore(local.result);
    const gaps = quadGaps(local.result);
    expect(core.length).toBeGreaterThan(80);
    expect(gaps.length).toBeGreaterThan(40);
    const inkShare = INK[2] / (INK[0] + INK[1] + INK[2]);
    let localShare = 0;
    for (const i of core) localShare = Math.max(localShare, Math.abs(blueShare(local.result.crop.data, i) - inkShare));
    const summary: string[] = [`local share=${localShare.toFixed(3)}`];

    // An honest blank plate is accepted; the asset lands from the file on top of it.
    {
      const { result } = await run(f, cleanPlate);
      expect(result.substrateSource).toBe('paid-clean-plate');
      // Placement is decided on-device from the corners, not from anything the model returned.
      expect(result.corners).toEqual(local.result.corners);
      expect(result.artworkGradientCorrelation.correlation).toBeGreaterThanOrEqual(0.98);
      let worstShare = 0, worstVsLocal = 0, redInGaps = 0;
      for (const i of core) {
        worstShare = Math.max(worstShare, Math.abs(blueShare(result.crop.data, i) - inkShare));
        worstVsLocal = Math.max(worstVsLocal, Math.abs(blueShare(result.crop.data, i) - blueShare(local.result.crop.data, i)));
      }
      for (const i of gaps) if (redExcess(result.crop.data, i) > 40) redInGaps++;
      // The plate may relight the ink (shading), never re-hue it: the core stays as close to the file's ink as the
      // paid-free result does.
      expect(worstShare).toBeLessThanOrEqual(localShare + 0.01);
      expect(worstVsLocal).toBeLessThan(0.1);
      expect(redInGaps).toBe(0);
      summary.push(`clean share=${worstShare.toFixed(3)} vsLocal=${worstVsLocal.toFixed(3)} redGaps=${redInGaps}`);
    }

    // A plate that carries model-drawn ink (its own logo, or its guess at the replacement) is refused, and the
    // output is byte-identical to the paid-free result.
    for (const [name, plate] of [['invented-logo', inventedLogo], ['redrawn-asset', redrawnAsset]] as const) {
      const { result, calls } = await run(f, plate);
      expect(calls).toBe(1);
      expect(result.counters).toMatchObject({ paidEscalated: 1, paidAccepted: 0, paidRejected: 1 });
      expect(result.substrateSource).toBe(local.result.substrateSource);
      expect(Buffer.from(result.crop.data).equals(Buffer.from(local.result.crop.data))).toBe(true);
      let redInGaps = 0;
      for (const i of gaps) if (redExcess(result.crop.data, i) > 40) redInGaps++;
      expect(redInGaps).toBe(0);
      summary.push(`${name}:${result.substrateSource} rejected identical`);
    }
    console.log(`markReplace asset lock core=${core.length} gaps=${gaps.length} ${summary.join(' ')}`);
  });
});
