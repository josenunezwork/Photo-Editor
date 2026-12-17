import { describe, expect, it } from 'vitest';
import type { Doubt, Raster, ResolvedMatte, RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { buildRemovalZone, registerPaidRemovalZone, type PaidRemovalZone } from '@/lib/automation/generalImage/paidMarkFootprint';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageServiceRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { generativeSourcePlugin } from './generativeSource';
import {
  chooseNearMissResult,
  composeNearMissResult,
  countNearMissOutsideChanges,
  DEFAULT_NEAR_MISS_SECOND_PAID,
  locateNearMissResidual,
  measureNearMissResidualDeparture,
  NEAR_MISS_MAX_ZONE_SHARE,
  NEAR_MISS_MIN_RELATIVE_GAIN,
  planNearMissSecondPaidCall,
  resolveNearMissSecondPaidSetting,
  type NearMissSecondPaidInput,
} from './nearMissRefinement';
import type { GenerativeSourceRequest } from './types';

// Synthetic live-shaped scene (no photo): a wood board with a cable and a plug at its right end. The "paid" composite is
// the clean board except a soft lighter blur where the plug was (the w15 watch near-miss).
const W = 480, H = 320;
type Rgb = readonly [number, number, number];

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 0x100000000);
}
const noise = rng(11);
const wood: Rgb[] = [];
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const grain = 22 * Math.sin(y * 0.85 + 1.6 * Math.sin(x * 0.045)) + 9 * Math.sin(y * 2.3 + x * 0.11);
  const n = (noise() - 0.5) * 12;
  wood.push([150 + grain + n, 104 + grain * 0.8 + n, 62 + grain * 0.5 + n]);
}
const cableY = (x: number) => 140 + 14 * Math.sin(x * 0.03);
const onCable = (x: number, y: number) => x >= 20 && x < 190 && Math.abs(y - cableY(x)) <= 3;
const PLUG = { x: 180, y: 130, width: 26, height: 22 } as const;
const onPlug = (x: number, y: number) => x >= PLUG.x && x < PLUG.x + PLUG.width && y >= PLUG.y && y < PLUG.y + PLUG.height;

function raster(pixel: (x: number, y: number, i: number) => Rgb): Raster {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, [r, g, b] = pixel(x, y, i);
    data.set([Math.round(Math.max(0, Math.min(255, r))), Math.round(Math.max(0, Math.min(255, g))), Math.round(Math.max(0, Math.min(255, b))), 255], i * 4);
  }
  return { width: W, height: H, data };
}
const truth = raster((_x, _y, i) => wood[i]!);
const photo = raster((x, y, i) => onPlug(x, y) ? [235, 235, 232] : onCable(x, y) ? [242, 242, 240] : wood[i]!);
/** Paid composite: clean, except a flat lighter blur over the plug area (texture gone, ~+28 levels). */
const paid = raster((x, y, i) => onPlug(x, y) ? [178, 132, 90] : wood[i]!);

const core = new Uint8Array(W * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (onCable(x, y) || onPlug(x, y)) core[y * W + x] = 255;
const paidZone = buildRemovalZone({ width: W, height: H, core, relightPer1024Px: 100 })!;

const toNorm = (r: { x: number; y: number; width: number; height: number }) => ({
  left: Math.floor(r.x / W * 10_000), top: Math.floor(r.y / H * 10_000),
  right: Math.ceil((r.x + r.width) / W * 10_000), bottom: Math.ceil((r.y + r.height) / H * 10_000),
});
const finding = (over: Partial<Doubt> = {}): Doubt => ({
  findingId: 'f-plug', layerId: 'remove-cable', primitive: 'surface', about: 'what', from: 'review', gating: true,
  severity: 'major', box: toNorm(PLUG), note: 'A soft lighter blur remains where the plug was.', ...over,
});

const layerMatte = (): ResolvedMatte => {
  const { roi } = paidZone;
  const alpha = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) if (core[(roi.y + y) * W + roi.x + x]) alpha[y * roi.width + x] = 255;
  return { roi, alpha, band: new Uint8Array(alpha.length), reliable: true };
};
const coreOnRoi = () => {
  const { roi } = paidZone;
  const out = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) out[y * roi.width + x] = core[(roi.y + y) * W + roi.x + x]!;
  return out;
};

const residualOf = (doubts: readonly Doubt[] = [finding()]) => {
  const located = locateNearMissResidual({ layerId: 'remove-cable', doubts, paidZone });
  if (!('residual' in located)) throw new Error(`no residual: ${located.refusal}`);
  return located.residual;
};
const inZone = (zone: PaidRemovalZone, gx: number, gy: number) => {
  const x = gx - zone.roi.x, y = gy - zone.roi.y;
  return x >= 0 && y >= 0 && x < zone.roi.width && y < zone.roi.height && zone.zone[y * zone.roi.width + x] > 0;
};

describe('locateNearMissResidual', () => {
  it('returns the paid zone inside the grown finding box, on the first call\'s crop', () => {
    const residual = residualOf();
    const { zone } = residual;
    expect(residual.zoneShare).toBeLessThan(NEAR_MISS_MAX_ZONE_SHARE);
    expect(residual.frameShare).toBeLessThan(0.03);
    expect(zone.roi).toEqual(paidZone.roi);
    // Every residual pixel is a first-zone pixel inside the plug box grown by the margin; the plug itself is covered.
    for (let gy = 0; gy < H; gy++) for (let gx = 0; gx < W; gx++) {
      if (inZone(zone, gx, gy)) {
        expect(inZone(paidZone, gx, gy)).toBe(true);
        expect(gx >= PLUG.x - 9 && gx < PLUG.x + PLUG.width + 9 && gy >= PLUG.y - 9 && gy < PLUG.y + PLUG.height + 9).toBe(true);
      }
      if (onPlug(gx, gy)) expect(inZone(zone, gx, gy)).toBe(true);
    }
    expect(zone.haloPx).toBe(0);
    expect(zone.relightPx).toBeUndefined();
  });

  it.each([
    ['minor only', [finding({ severity: 'minor' })], 'no-finding'],
    ['no review finding', [finding({ from: 'measured' })], 'no-finding'],
    ['protected detail alongside', [finding(), finding({ findingId: 'p', primitive: 'protected-detail' })], 'not-a-near-miss'],
    ['critical', [finding({ severity: 'critical' })], 'not-a-near-miss'],
    ['not actionable', [finding({ actionable: false })], 'not-a-near-miss'],
    ['no box', [finding({ box: null })], 'unlocalized'],
    ['box off the zone', [finding({ box: toNorm({ x: 2, y: 300, width: 10, height: 10 }) })], 'outside-zone'],
    ['box over the whole zone', [finding({ box: { left: 0, top: 0, right: 10_000, bottom: 10_000 } })], 'too-large'],
  ] as const)('refuses: %s', (_name, doubts, refusal) => {
    expect(locateNearMissResidual({ layerId: 'remove-cable', doubts, paidZone })).toEqual({ refusal });
  });
});

describe('planNearMissSecondPaidCall (spend guard)', () => {
  const ok = (): NearMissSecondPaidInput => ({
    setting: DEFAULT_NEAR_MISS_SECOND_PAID, firstCallAccepted: true, alreadyRefined: false, localRefinementCleared: false,
    hasImageServiceCapacity: true, residual: { residual: residualOf() },
  });

  it('defaults on and dispatches one call for a small localized residual', () => {
    expect(DEFAULT_NEAR_MISS_SECOND_PAID).toBe('auto');
    expect(resolveNearMissSecondPaidSetting(undefined)).toBe('auto');
    expect(resolveNearMissSecondPaidSetting('off')).toBe('off');
    expect(planNearMissSecondPaidCall(ok()).dispatch).toBe(true);
  });

  it.each([
    ['setting off', { setting: 'off' }, 'setting-off'],
    ['first call refused', { firstCallAccepted: false }, 'first-call-not-accepted'],
    ['second near-miss on the layer', { alreadyRefined: true }, 'already-refined'],
    ['the $0 refinement already cleared it', { localRefinementCleared: true }, 'local-refinement-cleared'],
    ['no task capacity left', { hasImageServiceCapacity: false }, 'no-capacity'],
    ['residual above the size bound', { residual: { refusal: 'too-large' } }, 'too-large'],
  ] as const)('refuses: %s', (_name, over, reason) => {
    expect(planNearMissSecondPaidCall({ ...ok(), ...over } as NearMissSecondPaidInput)).toEqual({ dispatch: false, reason });
  });
});

describe('composeNearMissResult and chooseNearMissResult', () => {
  it('replaces only the residual and keeps a refinement that clears the blur', () => {
    const residual = residualOf();
    const refined = composeNearMissResult(paid, truth, residual.zone);
    expect(countNearMissOutsideChanges(paid, refined, residual.zone)).toBe(0);
    for (let i = 0; i < W * H; i++) {
      const gx = i % W, gy = Math.floor(i / W);
      const src = inZone(residual.zone, gx, gy) ? truth : paid;
      expect(refined.data.subarray(i * 4, i * 4 + 4)).toEqual(src.data.subarray(i * 4, i * 4 + 4));
    }
    expect(measureNearMissResidualDeparture(paid, residual.zone)).toBeGreaterThan(10);
    const choice = chooseNearMissResult({ before: photo, base: paid, refined, matte: layerMatte(), core: coreOnRoi(), residual: residual.zone });
    expect(choice).toMatchObject({ keep: 'refined', reason: 'cleaner', outsideChanged: 0 });
    // The mean-departure term keeps the truth's own texture in the refined score, so the bar is the choose rule's gain.
    expect(choice.refinedDeparture).toBeLessThan(choice.baseDeparture * (1 - NEAR_MISS_MIN_RELATIVE_GAIN));
  });

  it('keeps the paid composite when the refinement is not measurably cleaner or adds a dark blotch', () => {
    const residual = residualOf();
    const same = composeNearMissResult(paid, paid, residual.zone);
    expect(chooseNearMissResult({ before: photo, base: paid, refined: same, matte: layerMatte(), residual: residual.zone }).keep).toBe('base');
    const dark = composeNearMissResult(paid, raster(() => [60, 40, 25]), residual.zone);
    expect(chooseNearMissResult({ before: photo, base: paid, refined: dark, matte: layerMatte(), residual: residual.zone }).keep).toBe('base');
  });

  it('refuses a refinement that changed a pixel outside the residual (pixel lock)', () => {
    const residual = residualOf();
    const refined = composeNearMissResult(paid, truth, residual.zone);
    const leaked = { ...refined, data: Uint8Array.from(refined.data) };
    leaked.data[(5 * W + 5) * 4] ^= 0x40;
    expect(chooseNearMissResult({ before: photo, base: paid, refined: leaked, matte: layerMatte(), residual: residual.zone }))
      .toMatchObject({ keep: 'base', reason: 'outside-changed', outsideChanged: 1 });
  });
});

describe('the serialized second paid request (seam)', () => {
  /** The flow's dispatch path for a registered zone: generative source -> program-task wire -> worker parser. */
  async function serialize(zone: PaidRemovalZone, detail: string) {
    const source = { generative: { kind: 'remove', prompt: detail, refs: [] } } as Source;
    registerPaidRemovalZone(source, zone);
    const { roi } = zone;
    const crop = new Uint8Array(roi.width * roi.height * 4);
    for (let y = 0; y < roi.height; y++) crop.set(photo.data.subarray(((roi.y + y) * W + roi.x) * 4, ((roi.y + y) * W + roi.x + roi.width) * 4), y * roi.width * 4);
    const rgbCrop: RgbCrop = { width: roi.width, height: roi.height, data: crop, roi };
    let captured = null as GenerativeSourceRequest | null;
    await generativeSourcePlugin.execute(source, rgbCrop, zone.zone, new Uint8Array(zone.zone.length), {
      runGenerative: async req => { captured = req; return rgbCrop; },
    });
    const req = captured!;
    const maskRgba = new Uint8Array(W * H * 4), softRgba = new Uint8Array(W * H * 4);
    for (let i = 3; i < softRgba.length; i += 4) softRgba[i] = 255;
    for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
      const from = y * roi.width + x, to = ((roi.y + y) * W + roi.x + x) * 4;
      if (req.alpha[from]) maskRgba.fill(req.alpha[from]!, to, to + 4);
      if (req.softZone?.core[from]) softRgba[to] = 255;
      if (req.softZone?.protect[from]) softRgba[to + 1] = 255;
    }
    const wire = JSON.parse(JSON.stringify({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'near-miss', intentEpoch: 0, prompt: req.prompt,
      source: { id: 'source', role: 'source', name: 'Photo', ...encodeGeneralImagePixels(W, H, photo.data)! },
      mask: { id: 'mask', role: 'mask', name: 'Mask', ...encodeGeneralImagePixels(W, H, maskRgba)! },
      cropOnly: req.cropOnly, quality: 'low', patchKind: req.patchKind, maskOrigin: 'engine',
      ...(req.softZone ? { softZone: encodeGeneralImagePixels(W, H, softRgba)! } : {}),
      maxCostMicros: 50_000,
    })) as unknown;
    const parsed = parseGeneralImageServiceRequest(wire);
    if (!parsed) throw new Error('The second paid request does not parse on the worker side.');
    return { req, parsed };
  }

  it('sends the original photo with a mask and soft-zone core confined to the residual, same brief and cost hold', async () => {
    const residual = residualOf();
    const brief = 'surrounding wood continuing unbroken where the white cable was';
    const first = await serialize(paidZone, brief);
    const second = await serialize(residual.zone, brief);
    expect(second.parsed.cropOnly).toBe(true);
    expect(second.parsed.patchKind).toBe('remove');
    expect(second.parsed.maxCostMicros).toBe(first.parsed.maxCostMicros);
    // Same brief rules: the paid prompt is built by the same template from the same detail; only the crop size differs.
    expect(second.parsed.prompt).toContain('remove the white cable, together with any shadow. Fill the space with the wood already visible around it,');
    const mask = decodeGeneralImagePixels(second.parsed.mask!)!;
    const soft = decodeGeneralImagePixels(second.parsed.softZone!)!;
    let maskPixels = 0, firstMaskPixels = 0;
    const firstMask = decodeGeneralImagePixels(first.parsed.mask!)!;
    for (let i = 0; i < W * H; i++) {
      const gx = i % W, gy = Math.floor(i / W);
      if (firstMask[i * 4]) firstMaskPixels++;
      if (mask[i * 4]) {
        maskPixels++;
        expect(inZone(residual.zone, gx, gy)).toBe(true);
      }
      if (soft[i * 4]) expect(inZone(residual.zone, gx, gy)).toBe(true);
    }
    expect(maskPixels).toBe(residual.pixels);
    expect(maskPixels).toBeLessThan(firstMaskPixels * NEAR_MISS_MAX_ZONE_SHARE);
  });
});

