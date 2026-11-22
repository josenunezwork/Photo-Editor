import { requestContract } from './requestContract';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import { GENERAL_IMAGE_FINDING_SCOPE_LIMITS as LIMITS, GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX, buildGeneralImageVerifiedCleanMask, deriveCompositeSubjectSeamBoxes, deriveGeneralImageFindingScopedMask, expandCompositeGroundingFindingBoxes, expandRepeatedPartFindingBoxes, generalImageFindingReach, generalImageMaskCoverageRatio, generalImageMaskRing, generalImageOpenFindingBoxMetadata, generalImageOpenFindingBoxes, generalImageVerifiedCleanBoxes, resolveGeneralImageFindingScope, subtractDilatedPersonMasks, trimRectsOutsidePersonMasks } from './findingScopedFootprint';
import type { GeneralImageQualityFinding } from './qualityEvidenceTypes';
import type { GeneralImageRegionResource } from './regionTypes';
import type { GeneralImageInspectionRect, GeneralImagePixels } from './types';

const alphaMask = (width: number, height: number, inside: (x: number, y: number) => number): GeneralImagePixels => {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) rgba[(y * width + x) * 4 + 3] = inside(x, y);
  return encodeGeneralImagePixels(width, height, rgba)!;
};
const alpha = (pixels: GeneralImagePixels) => { const rgba = decodeGeneralImagePixels(pixels)!; return Array.from({ length: pixels.width * pixels.height }, (_, index) => rgba[index * 4 + 3]!); };
const rgb = (pixels: GeneralImagePixels) => { const rgba = decodeGeneralImagePixels(pixels)!; return rgba.filter((_, index) => index % 4 !== 3); };
const inBox = (x: number, y: number, box: GeneralImageInspectionRect, pad: number) => x >= box.x - pad && x < box.x + box.width + pad && y >= box.y - pad && y < box.y + box.height + pad;

describe('finding-scoped repair footprint', () => {
  it('builds a thin square-kernel ring outside and just inside the edge', () => {
    const disk = new Uint8Array(15 * 15); for (let y = 5; y < 10; y += 1) for (let x = 5; x < 10; x += 1) disk[y * 15 + x] = 255;
    const ring = generalImageMaskRing(disk, 15, 15, 2, 1);
    expect(ring[7 * 15 + 7]).toBe(0); // interior beyond the inward radius
    expect(ring[5 * 15 + 5]).toBe(255); // edge pixel
    expect(ring[3 * 15 + 3]).toBe(255); // Chebyshev corner at distance 2
    expect(ring[2 * 15 + 7]).toBe(0); // beyond the outward radius
  });

  it('is dilate(base) ∩ padded boxes ∩ permission, carries permission alpha and zero RGB', () => {
    const W = 80, H = 60;
    const base = alphaMask(W, H, (x, y) => x >= 20 && x < 40 && y >= 10 && y < 50 ? 255 : 0);
    const permission = alphaMask(W, H, (x) => x < 70 ? (x % 2 ? 200 : 255) : 0);
    const box = { x: 44, y: 20, width: 6, height: 6 };
    const mask = deriveGeneralImageFindingScopedMask({ base, permission, citedBoxes: [box], outwardPx: 6, width: W, height: H })!;
    const a = alpha(mask), p = alpha(permission);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const expected = inBox(x, y, box, LIMITS.boxPadPx) && x >= 14 && x < 46 && y >= 4 && y < 56 && p[y * W + x]! > 0 ? p[y * W + x] : 0;
      expect(a[y * W + x], `${x},${y}`).toBe(expected);
    }
    expect(rgb(mask).every(value => value === 0)).toBe(true);
    expect(deriveGeneralImageFindingScopedMask({ base, permission, citedBoxes: [{ x: 70, y: 0, width: 5, height: 5 }], outwardPx: 6, width: W, height: H })).toBeNull();
    expect(deriveGeneralImageFindingScopedMask({ base: null, permission: null, citedBoxes: [box], outwardPx: 6, width: W, height: H })).not.toBeNull();
    for (const outwardPx of [3, 21, 6.5]) expect(deriveGeneralImageFindingScopedMask({ base, permission, citedBoxes: [box], outwardPx, width: W, height: H })).toBeNull();
    expect(deriveGeneralImageFindingScopedMask({ base, permission, citedBoxes: Array(LIMITS.maxBoxes + 1).fill(box), outwardPx: 6, width: W, height: H })).toBeNull();
  });

  it('grows the outward radius only as far as a reachable box needs and reports the rest unreachable', () => {
    const W = 120, H = 60;
    const base = alphaMask(W, H, (x) => x < 40 ? 255 : 0);
    const near = { x: 44, y: 20, width: 4, height: 4 }, mid = { x: 52, y: 30, width: 4, height: 4 }, far = { x: 100, y: 20, width: 4, height: 4 };
    const nearOnly = resolveGeneralImageFindingScope({ base, permission: null, citedBoxes: [near], width: W, height: H })!;
    expect(nearOnly.scope.outwardPx).toBe(LIMITS.outwardPx);
    const both = resolveGeneralImageFindingScope({ base, permission: null, citedBoxes: [near, mid, far], width: W, height: H })!;
    expect(both.scope.unreachable).toEqual([2]);
    expect(both.scope.reach[1]).toBeGreaterThanOrEqual(LIMITS.minReach);
    expect(both.scope.outwardPx).toBeGreaterThan(LIMITS.outwardPx);
    expect(both.scope.outwardPx).toBeLessThanOrEqual(LIMITS.maxOutwardPx);
    const tighter = generalImageFindingReach(deriveGeneralImageFindingScopedMask({ base, permission: null, citedBoxes: [near, mid, far], outwardPx: both.scope.outwardPx - 1, width: W, height: H }), W, H, [mid]);
    expect(tighter[0]).toBeLessThan(LIMITS.minReach);
    expect(both.scope.boxes[0]).toEqual({ x: 32, y: 8, width: 28, height: 28 });
    expect(both.scope.bounds).toEqual({ x: 32, y: 8, width: both.scope.outwardPx + 8, height: 38 });
  });

  it('turns open localized findings into source-pixel boxes up to maxBoxes, most severe first, and keeps nonissue clean boxes separate', () => {
    const finding = (severity: GeneralImageQualityFinding['severity'], x: number, disposition: GeneralImageQualityFinding['disposition'] = 'defect', width = 0.1): GeneralImageQualityFinding => ({ requirementId: 'r1', viewIds: ['a', 'b'], bbox: { x, y: 0.5, width, height: 0.1 }, category: 'matte-edge', sourceObservation: 's', candidateObservation: 'c', origin: 'inherited', disposition, severity, confidence: 'high', suggestedIntervention: 'bounded-image-repair' });
    const findings = [finding('minor', 0.0), finding('none', 0.1), finding('major', 0.2, 'nonissue'), finding('critical', 0.3), finding('minor', 0.4, 'uncertain'), finding('major', 0.5, 'defect', 0), finding('major', 0.6), finding('minor', 0.7), finding('minor', 0.8)];
    const boxes = generalImageOpenFindingBoxes(findings, 200, 100);
    expect(boxes).toEqual([
      { x: 60, y: 50, width: 20, height: 10 },
      { x: 120, y: 50, width: 20, height: 10 },
      { x: 0, y: 50, width: 20, height: 10 },
      { x: 80, y: 50, width: 20, height: 10 },
      { x: 140, y: 50, width: 20, height: 10 },
      { x: 160, y: 50, width: 20, height: 10 },
    ]);
    expect(generalImageOpenFindingBoxMetadata(findings, 200, 100)).toHaveLength(6);
    expect(generalImageVerifiedCleanBoxes(findings, 200, 100)).toEqual([{ x: 40, y: 50, width: 20, height: 10 }]);
  });

  it('subtracts eroded verified-clean boxes from finding_mask unless directly overlapped by an open defect box', () => {
    const W = 60, H = 40;
    const base = alphaMask(W, H, () => 255);
    const defect = { x: 10, y: 10, width: 10, height: 10 };
    const clean = { x: 22, y: 8, width: 16, height: 16 };
    const mask = deriveGeneralImageFindingScopedMask({ base, permission: null, citedBoxes: [defect], verifiedCleanBoxes: [clean], outwardPx: 6, width: W, height: H })!;
    const a = alpha(mask);
    // Inside defect box stays editable.
    expect(a[15 * W + 15]).toBe(255);
    // Clean box interior (eroded by 2 px: x=24..35, y=10..21) falls inside defect's 12 px pad, yet stays locked out.
    expect(a[15 * W + 26]).toBe(0);
    // Border pixel of clean box (outside the 2 px erosion) inside defect pad remains editable for feathering.
    expect(a[15 * W + 22]).toBe(255);
    // When a clean box overlaps an open defect box directly, the defect box wins inside its raw bounds.
    const overlappingClean = { x: 12, y: 10, width: 14, height: 10 };
    const overlapMask = deriveGeneralImageFindingScopedMask({ base, permission: null, citedBoxes: [defect], verifiedCleanBoxes: [overlappingClean], outwardPx: 6, width: W, height: H })!;
    const oa = alpha(overlapMask);
    expect(oa[15 * W + 16]).toBe(255); // inside raw defect box
    expect(oa[15 * W + 22]).toBe(0);   // inside eroded clean box outside raw defect box
    const cleanMask = buildGeneralImageVerifiedCleanMask([clean], W, H)!;
    expect(alpha(cleanMask)[15 * W + 26]).toBe(255);
    expect(generalImageMaskCoverageRatio(mask, base, W, H)).toBeGreaterThan(0);
    expect(generalImageMaskCoverageRatio(mask, base, W, H)).toBeLessThan(0.5);
  });

  it('property: support stays inside padded boxes and permission, never above permission alpha (240 trials)', () => {
    let seed = 7; const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    let admitted = 0;
    for (let trial = 0; trial < 240; trial += 1) {
      const W = 20 + Math.floor(random() * 40), H = 20 + Math.floor(random() * 40);
      const cx = random() * W, cy = random() * H, r = 3 + random() * 12;
      const base = random() < 0.2 ? null : alphaMask(W, H, (x, y) => Math.hypot(x - cx, y - cy) < r ? 255 : 0);
      const permission = random() < 0.25 ? null : alphaMask(W, H, (x, y) => random() < 0.1 ? 0 : Math.floor(random() * 256) * ((x + y) % 7 === 0 ? 0 : 1));
      const boxes = Array.from({ length: 1 + Math.floor(random() * 4) }, () => { const width = 1 + Math.floor(random() * 8), height = 1 + Math.floor(random() * 8); return { x: Math.floor(random() * (W - width)), y: Math.floor(random() * (H - height)), width, height }; });
      const resolved = resolveGeneralImageFindingScope({ base, permission, citedBoxes: boxes, width: W, height: H })!;
      if (!resolved.mask) continue;
      admitted += 1;
      const a = alpha(resolved.mask), p = permission ? alpha(permission) : null;
      for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
        const value = a[y * W + x]!;
        if (!value) continue;
        expect(boxes.some(box => inBox(x, y, box, LIMITS.boxPadPx))).toBe(true);
        expect(value).toBe(p ? p[y * W + x] : 255);
      }
      expect(rgb(resolved.mask).every(byte => byte === 0)).toBe(true);
    }
    expect(admitted).toBeGreaterThan(100);
  });

  it('s04 wave 17: the leg fragment box is unreachable from the retained region_5 footprint and reachable when finding-scoped', () => {
    const fixture = JSON.parse(readFileSync(new URL('./__fixtures__/s04-wave17-region5-leg.json', import.meta.url), 'utf8')) as { frame: { width: number; height: number }; crop: GeneralImageInspectionRect; runs: number[]; findings: { bbox: GeneralImageInspectionRect }[] };
    const { crop, frame } = fixture; const bits: number[] = [];
    fixture.runs.forEach((run, index) => { for (let step = 0; step < run; step += 1) bits.push(index % 2); });
    expect(bits).toHaveLength(crop.width * crop.height);
    const retained = alphaMask(crop.width, crop.height, (x, y) => bits[y * crop.width + x] ? 255 : 0);
    const results = fixture.findings.map(({ bbox }) => {
      const [box] = generalImageOpenFindingBoxes([{ requirementId: 'r1', viewIds: ['a', 'b'], bbox, category: 'matte-edge', sourceObservation: 's', candidateObservation: 'c', origin: 'inherited', disposition: 'defect', severity: 'minor', confidence: 'high', suggestedIntervention: 'bounded-image-repair' }], frame.width, frame.height);
      const local = { x: box!.x - crop.x, y: box!.y - crop.y, width: box!.width, height: box!.height };
      const before = generalImageFindingReach(retained, crop.width, crop.height, [local])[0]!;
      const scoped = resolveGeneralImageFindingScope({ base: retained, permission: null, citedBoxes: [local], width: crop.width, height: crop.height })!;
      return { box, before, after: scoped.scope.reach[0]!, outwardPx: scoped.scope.outwardPx, unreachable: scoped.scope.unreachable };
    });
    for (const result of results) {
      expect(result.before).toBeLessThan(LIMITS.minReach);
      expect(result.after).toBeGreaterThanOrEqual(LIMITS.minReach);
      expect(result.unreachable).toEqual([]);
    }
    // Final C5 finding: x 150-198, y 704-735 in the 863x864 frame.
    expect(results[0]!.box).toEqual({ x: 150, y: 704, width: 48, height: 31 });
    expect(results.map(result => [Number(result.before.toFixed(3)), Number(result.after.toFixed(3)), result.outwardPx])).toEqual([[0.281, 0.517, 12], [0.29, 0.502, 7], [0.241, 0.512, 9]]);
  });

  it('expands a partial right-only floor-contact finding on composite-grounding tasks to the full subject-to-floor seam across the subject width', () => {
    const W = 400, H = 200;
    const lockersAlpha = new Uint8Array(W * H);
    const floorAlpha = new Uint8Array(W * H);
    // Diagonal locker bank spanning x=0..240; bottom slopes from y=199 (off-frame at x=0..30) up to y=140 at x=240.
    for (let x = 0; x <= 240; x += 1) {
      const bot = Math.min(H - 1, Math.round(206 - 0.275 * x));
      for (let y = 20; y <= bot; y += 1) lockersAlpha[y * W + x] = 255;
      if (x >= 40 && bot + 5 < H) {
        for (let y = bot + 5; y < H; y += 1) floorAlpha[y * W + x] = 255;
      }
    }
    for (let x = 241; x < W; x += 1) for (let y = 140; y < H; y += 1) floorAlpha[y * W + x] = 255;

    const toRegion = (id: string, alphaBytes: Uint8Array, bounds: GeneralImageInspectionRect): GeneralImageRegionResource => ({
      id, taskId: 't2', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: 'a'.repeat(64), maskSha256: 'b'.repeat(64),
      width: W, height: H, version: 1, bounds, coverage: alphaBytes.filter(Boolean).length / (W * H),
      parentIds: [], overlayPreviewId: null, provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64),
      score: 0.9, scoreKind: 'detector-confidence', alpha8Base64: Buffer.from(alphaBytes).toString('base64'),
    });
    const lockersRegion = toRegion('region_2_1', lockersAlpha, { x: 0, y: 20, width: 241, height: 180 });
    const floorRegion = toRegion('region_3_1', floorAlpha, { x: 40, y: 140, width: 360, height: 60 });

    // Critic only cited the rightmost 35% of the locker base (x=156..245, y=135..170).
    const partialBox: GeneralImageInspectionRect = { x: 156, y: 135, width: 89, height: 35 };
    const contactFinding: GeneralImageQualityFinding = {
      requirementId: 'req-1', viewIds: ['quality-view-0', 'quality-view-1'],
      bbox: { x: partialBox.x / W, y: partialBox.y / H, width: partialBox.width / W, height: partialBox.height / H },
      category: 'contact', sourceObservation: 'Base meets floor', candidateObservation: 'Pale base edge lacks floor contact shadow',
      origin: 'inherited', disposition: 'defect', severity: 'major', confidence: 'high', suggestedIntervention: 'bounded-image-repair',
    };

    expect(requestContract('The lockers look pasted onto the floor. Make them sit in the room: shadow where they touch the floor.').families.includes('composite')).toBe(true);
    expect(requestContract('Remove the red promotional text.').families.includes('composite')).toBe(false);

    const directSeam = deriveCompositeSubjectSeamBoxes(lockersAlpha, W, H);
    expect(directSeam.length).toBeGreaterThanOrEqual(2);
    expect(directSeam.length).toBeLessThanOrEqual(3);

    const expanded = expandCompositeGroundingFindingBoxes({
      goal: 'The lockers look pasted onto the floor. Make them sit in the room: shadow where they touch the floor, light that matches the warehouse.',
      findings: [contactFinding],
      citedBoxes: [partialBox],
      regions: [floorRegion, lockersRegion], // floor first to verify floor is NOT mistaken for subject
      width: W,
      height: H,
    });
    expect(expanded.length).toBeGreaterThanOrEqual(2);
    expect(expanded.length).toBeLessThanOrEqual(LIMITS.maxBoxes);
    // Expanded boxes must cover 100% of every in-frame bottom-edge column of the locker bank (x=0..240) and never include the far-right floor (x > 280).
    for (let x = 0; x <= 240; x += 1) {
      const bot = Math.min(H - 1, Math.round(206 - 0.275 * x));
      if (bot >= H - 2) continue;
      const covered = expanded.some(box => x >= box.x && x < box.x + box.width && bot >= box.y && bot < box.y + box.height);
      expect(covered, `seam column x=${x} bot=${bot} must be covered`).toBe(true);
    }
    expect(Math.max(...expanded.map(box => box.x + box.width))).toBeLessThanOrEqual(275);
    // Upper locker doors on the left (e.g., x=40, y=60) stay outside the sloped seam slices.
    expect(expanded.some(box => 40 >= box.x && 40 < box.x + box.width && 60 >= box.y && 60 < box.y + box.height)).toBe(false);

    // A non-seam finding (e.g. top cabinet outer halo) is preserved alongside the seam slices within maxBoxes=4.
    const topHaloBox: GeneralImageInspectionRect = { x: 180, y: 16, width: 60, height: 14 };
    const topHaloFinding: GeneralImageQualityFinding = {
      ...contactFinding, category: 'matte-edge',
      bbox: { x: topHaloBox.x / W, y: topHaloBox.y / H, width: topHaloBox.width / W, height: topHaloBox.height / H },
      candidateObservation: 'Faint blurry halo along the top cabinet edge',
    };
    const withTopHalo = expandCompositeGroundingFindingBoxes({
      goal: 'The lockers look pasted onto the floor. Make them sit in the room: shadow where they touch the floor.',
      findings: [contactFinding, topHaloFinding],
      citedBoxes: [partialBox, topHaloBox],
      regions: [floorRegion, lockersRegion],
      width: W,
      height: H,
    });
    expect(withTopHalo.length).toBeLessThanOrEqual(LIMITS.maxBoxes);
    expect(withTopHalo).toContainEqual(topHaloBox);

    // Non-composite goals never expand finding boxes.
    const nonComposite = expandCompositeGroundingFindingBoxes({
      goal: 'Remove the red promotional text. Keep the mailbox exactly as it is.',
      findings: [contactFinding],
      citedBoxes: [partialBox],
      regions: [lockersRegion],
      width: W,
      height: H,
    });
    expect(nonComposite).toEqual([partialBox]);
  });

  it('warehouse-lockers-composite: expanded seam rects and finding-scoped repair mask never overlap a detected person plus default 4 px margin', () => {
    // Recorded 1376x695 working geometry from warehouse-lockers-composite:
    // locker bank spans x=0..836 with sloped base from y=694 (left) up to y=568 (x=836);
    // left worker's trousers and shoe occupy x=832..966, y=460..658 immediately to the right of the bank.
    const W = 1376, H = 695;
    expect(GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX).toBe(4);

    const lockersAlpha = new Uint8Array(W * H);
    const floorAlpha = new Uint8Array(W * H);
    const personAlpha = new Uint8Array(W * H);

    // Worker silhouette: trousers x=834..961 (y=460..579), legs/shoe x=855..966 (y=580..625), shoe toe x=837..965 (y=620..658).
    for (let y = 460; y <= 658; y += 1) {
      const xStart = y < 580 ? 833 : y < 616 ? 855 : y <= 638 ? 837 : 920;
      const xEnd = y < 580 ? 961 : 966;
      const row = y * W;
      for (let x = xStart; x <= xEnd; x += 1) personAlpha[row + x] = 255;
    }

    // Locker bank (people subtracted as SAM region_1_3 does) + floor (region_2_4, people subtracted).
    for (let x = 0; x <= 836; x += 1) {
      const top = Math.round(63 + (x / 836) * 45);
      const bot = Math.min(H - 1, Math.round(702 - 0.16 * x));
      for (let y = top; y <= bot; y += 1) {
        if (!personAlpha[y * W + x]) lockersAlpha[y * W + x] = 255;
      }
      if (bot + 2 < H) {
        for (let y = bot + 2; y < H; y += 1) {
          if (!personAlpha[y * W + x]) floorAlpha[y * W + x] = 255;
        }
      }
    }
    for (let x = 837; x < W; x += 1) {
      for (let y = 555; y < H; y += 1) {
        if (!personAlpha[y * W + x]) floorAlpha[y * W + x] = 255;
      }
    }

    // Dilated person mask at default 4 px margin (the forbidden zone).
    const full = new Uint8Array(W * H).fill(255);
    const allowedMask = subtractDilatedPersonMasks(full, [personAlpha], W, H);
    const dilatedPerson = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i += 1) if (!allowedMask[i]) dilatedPerson[i] = 255;

    const toRegion = (id: string, alphaBytes: Uint8Array, bounds: GeneralImageInspectionRect): GeneralImageRegionResource => ({
      id, taskId: 't2-real', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: 'a'.repeat(64), maskSha256: 'b'.repeat(64),
      width: W, height: H, version: 1, bounds, coverage: alphaBytes.filter(Boolean).length / (W * H),
      parentIds: [], overlayPreviewId: null, provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64),
      score: 0.85, scoreKind: 'predicted-iou', alpha8Base64: Buffer.from(alphaBytes).toString('base64'),
    });
    const lockersRegion = toRegion('region_1_3', lockersAlpha, { x: 0, y: 63, width: 837, height: 632 });
    const floorRegion = toRegion('region_2_4', floorAlpha, { x: 0, y: 555, width: W, height: H - 555 });

    // Partial seam finding on the right half of the locker base (triggers 3-slice composite seam expansion).
    const partialBox: GeneralImageInspectionRect = { x: 560, y: 540, width: 270, height: 90 };
    const contactFinding: GeneralImageQualityFinding = {
      requirementId: 'req-1', viewIds: ['quality-view-0', 'quality-view-1'],
      bbox: { x: partialBox.x / W, y: partialBox.y / H, width: partialBox.width / W, height: partialBox.height / H },
      category: 'contact', sourceObservation: 'Base meets floor', candidateObservation: 'Base still lacks floor contact shadow',
      origin: 'inherited', disposition: 'defect', severity: 'major', confidence: 'high', suggestedIntervention: 'bounded-image-repair',
    };

    // Without personMasks, the raw rightmost expanded seam rect overflows onto x=837..861 (worker's trousers/shoe).
    const rawExpanded = expandCompositeGroundingFindingBoxes({
      goal: 'The lockers look pasted onto the floor. Make them sit in the room: shadow where they touch the floor.',
      findings: [contactFinding],
      citedBoxes: [partialBox],
      regions: [floorRegion, lockersRegion],
      width: W,
      height: H,
    });
    expect(Math.max(...rawExpanded.map(box => box.x + box.width))).toBeGreaterThan(840);

    // With personMasks (default 4 px margin), zero pixels of any expanded seam rect overlap the dilated person mask.
    const safeExpanded = expandCompositeGroundingFindingBoxes({
      goal: 'The lockers look pasted onto the floor. Make them sit in the room: shadow where they touch the floor.',
      findings: [contactFinding],
      citedBoxes: [partialBox],
      regions: [floorRegion, lockersRegion],
      personMasks: [personAlpha],
      width: W,
      height: H,
    });
    expect(safeExpanded.length).toBeGreaterThanOrEqual(2);
    for (const box of safeExpanded) {
      let rectOverlap = 0;
      for (let y = box.y; y < box.y + box.height; y += 1) {
        const row = y * W;
        for (let x = box.x; x < box.x + box.width; x += 1) {
          if (dilatedPerson[row + x]) rectOverlap += 1;
        }
      }
      expect(rectOverlap, `expanded seam rect ${JSON.stringify(box)} must not overlap dilated person`).toBe(0);
    }
    // Full left-to-right seam up to 4 px clear of the worker stays covered.
    expect(Math.min(...safeExpanded.map(box => box.x))).toBe(0);
    expect(Math.max(...safeExpanded.map(box => box.x + box.width))).toBeGreaterThanOrEqual(820);

    // Even when passed unclipped rects (e.g. from a client without person masks), deriveGeneralImageFindingScopedMask
    // with personMasks subtracts person ⊕ 4 px from the dilated base so 0 person/margin pixels are editable.
    const baseRgba = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i += 1) if (lockersAlpha[i] || floorAlpha[i]) baseRgba[i * 4 + 3] = 255;
    const basePixels = encodeGeneralImagePixels(W, H, baseRgba)!;
    const derivedSafe = deriveGeneralImageFindingScopedMask({
      base: basePixels,
      permission: null,
      citedBoxes: rawExpanded,
      outwardPx: 12,
      width: W,
      height: H,
      personMasks: [personAlpha],
    })!;
    expect(derivedSafe).not.toBeNull();
    const derivedRgba = decodeGeneralImagePixels(derivedSafe)!;
    let maskPersonOverlap = 0;
    let editableSeamPixels = 0;
    for (let i = 0; i < W * H; i += 1) {
      const a = derivedRgba[i * 4 + 3]!;
      if (a > 0) {
        editableSeamPixels += 1;
        if (dilatedPerson[i]) maskPersonOverlap += 1;
      }
    }
    expect(editableSeamPixels).toBeGreaterThan(20_000);
    expect(maskPersonOverlap).toBe(0);

    // trimRectsOutsidePersonMasks also trims arbitrary expanded rects cleanly at a custom margin (6 px).
    const trimmed6 = trimRectsOutsidePersonMasks([{ x: 550, y: 479, width: 311, height: 200 }], [personAlpha], W, H, 6);
    expect(trimmed6.length).toBe(1);
    expect(trimmed6[0]!.x + trimmed6[0]!.width).toBeLessThanOrEqual(827);
  });

  it('expandRepeatedPartFindingBoxes: a finding on one silver plate extends repair to all matching repeated plates while respecting verified-clean boxes and people', () => {
    const W = 240;
    const H = 160;
    const rgba = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i += 1) rgba.set([176, 174, 169, 255], i * 4);
    const plateXs = [36, 108, 180];
    for (const x0 of plateXs) {
      for (let y = 30; y < 48; y += 1) {
        const l = Math.round(115 + ((y - 30) / 18) * 60);
        for (let x = x0; x < x0 + 28; x += 1) {
          const isGlint = y >= 32 && y <= 34 && x >= x0 + 3 && x < x0 + 25;
          const isShadow = y >= 43 && y <= 45 && x >= x0 + 4 && x < x0 + 24;
          const v = isGlint ? 236 : isShadow ? 42 : l;
          rgba.set([v, v, v, 255], (y * W + x) * 4);
        }
      }
    }
    const source = encodeGeneralImagePixels(W, H, rgba)!;
    const leftPlate = { x: 36, y: 30, width: 28, height: 18 };
    const expanded = expandRepeatedPartFindingBoxes({ source, citedBoxes: [leftPlate] });
    expect(expanded).toHaveLength(3);
    expect(expanded.some(b => Math.abs(b.x - 108) <= 3 && Math.abs(b.y - 30) <= 3)).toBe(true);
    expect(expanded.some(b => Math.abs(b.x - 180) <= 3 && Math.abs(b.y - 30) <= 3)).toBe(true);

    // Verified-clean boxes remain protected even if they visually match the cited plate.
    const withCleanRight = expandRepeatedPartFindingBoxes({
      source,
      citedBoxes: [leftPlate],
      verifiedCleanBoxes: [{ x: 176, y: 26, width: 36, height: 26 }],
    });
    expect(withCleanRight).toHaveLength(2);
    expect(withCleanRight.some(b => Math.abs(b.x - 180) <= 3)).toBe(false);

    // Non-repeated flat areas do not expand spuriously.
    const flatBox = { x: 10, y: 100, width: 28, height: 18 };
    expect(expandRepeatedPartFindingBoxes({ source, citedBoxes: [flatBox] })).toEqual([flatBox]);
  });

  it('expandRepeatedPartFindingBoxes: expands a single cited plate or handle finding to all repeated parts on real T11 and T12 locker photos', () => {
    const findLockerFixture = (filename: string): string | null => {
      for (const base of [
        resolve(process.cwd(), 'tests/fixtures/photos/smb/lockers'),
        resolve(process.cwd(), '../..', 'Projects/Photo Editor/tests/fixtures/photos/smb/lockers'),
        '/Users/josenunez/Projects/Photo Editor/tests/fixtures/photos/smb/lockers',
      ]) {
        const candidate = resolve(base, filename);
        if (existsSync(candidate)) return candidate;
      }
      return null;
    };
    const t11Path = findLockerFixture('92-vented-single-tier-3wide-71368gy-u_f.jpg');
    const t12Path = findLockerFixture('95-vented-double-tier-3wide-72358tn-u_f.jpg');
    if (!t11Path || !t12Path) return;

    const loadRgba = (path: string) => {
      const raw = execFileSync('python3', ['-c', 'import sys; from PIL import Image; sys.stdout.buffer.write(Image.open(sys.argv[1]).convert("RGBA").tobytes())', path], { maxBuffer: 20_000_000 });
      return encodeGeneralImagePixels(1000, 1000, new Uint8Array(raw))!;
    };

    const t11 = loadRgba(t11Path);
    const t11Plates = expandRepeatedPartFindingBoxes({ source: t11, citedBoxes: [{ x: 408, y: 56, width: 29, height: 16 }] });
    expect(t11Plates).toHaveLength(3);
    expect(t11Plates.some(b => Math.abs(b.x - 536) <= 6 && Math.abs(b.y - 62) <= 6)).toBe(true);
    expect(t11Plates.some(b => Math.abs(b.x - 662) <= 6 && Math.abs(b.y - 68) <= 6)).toBe(true);

    const t11Handles = expandRepeatedPartFindingBoxes({ source: t11, citedBoxes: [{ x: 379, y: 428, width: 49, height: 74 }] });
    expect(t11Handles).toHaveLength(3);
    expect(t11Handles.some(b => Math.abs(b.x - 508) <= 8 && Math.abs(b.y - 424) <= 8)).toBe(true);
    expect(t11Handles.some(b => Math.abs(b.x - 634) <= 8 && Math.abs(b.y - 418) <= 8)).toBe(true);

    const t12 = loadRgba(t12Path);
    const t12Plates = expandRepeatedPartFindingBoxes({ source: t12, citedBoxes: [{ x: 403, y: 76, width: 25, height: 13 }] });
    expect(t12Plates).toHaveLength(6);
    expect(t12Plates.some(b => Math.abs(b.x - 542) <= 6 && Math.abs(b.y - 82) <= 6)).toBe(true);
    expect(t12Plates.some(b => Math.abs(b.x - 678) <= 6 && Math.abs(b.y - 88) <= 6)).toBe(true);
    expect(t12Plates.some(b => Math.abs(b.x - 402) <= 6 && Math.abs(b.y - 460) <= 6)).toBe(true);
    expect(t12Plates.some(b => Math.abs(b.x - 542) <= 6 && Math.abs(b.y - 454) <= 6)).toBe(true);
    expect(t12Plates.some(b => Math.abs(b.x - 676) <= 6 && Math.abs(b.y - 448) <= 6)).toBe(true);

    const t12Handles = expandRepeatedPartFindingBoxes({ source: t12, citedBoxes: [{ x: 373, y: 214, width: 52, height: 78 }] });
    expect(t12Handles).toHaveLength(6);
    expect(t12Handles.some(b => Math.abs(b.x - 513) <= 8 && Math.abs(b.y - 214) <= 8)).toBe(true);
    expect(t12Handles.some(b => Math.abs(b.x - 650) <= 8 && Math.abs(b.y - 214) <= 8)).toBe(true);
    expect(t12Handles.some(b => Math.abs(b.x - 373) <= 8 && Math.abs(b.y - 590) <= 8)).toBe(true);
    expect(t12Handles.some(b => Math.abs(b.x - 513) <= 8 && Math.abs(b.y - 580) <= 8)).toBe(true);
    expect(t12Handles.some(b => Math.abs(b.x - 650) <= 8 && Math.abs(b.y - 568) <= 8)).toBe(true);
  });
});
