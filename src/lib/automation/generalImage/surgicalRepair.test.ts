import { describe, expect, it } from 'vitest';
import { DAMAGE_KINDS, detectDamage, type DamageInput } from './damageDetectors';
import { describeSurgicalDefect, paidPatchPrompt } from './paidPatchPrompt';
import { boundedRepairDelta, repairSurgicalDamage, surgicalWriteMask, validatePaidSurgicalRepair, validateScopedFallbackRepair } from './surgicalRepair';

const width = 32, height = 24;
const at = (x: number, y: number) => y * width + x;

function seam(): DamageInput {
  const data = new Uint8Array(width * height * 4).fill(130);
  for (let p = 0; p < width * height; p++) data[p * 4 + 3] = 255;
  const source = { width, height, data: data.slice() };
  const draft = { width, height, data };
  const markCore = new Uint8Array(width * height);
  for (let y = 5; y <= 12; y++) {
    markCore[at(5, y)] = 255;
    source.data.set([200, 35, 45, 255], at(5, y) * 4);
  }
  for (let y = 8; y <= 15; y++) for (let x = 15; x <= 20; x++) data.set([143, 143, 143, 255], at(x, y) * 4);
  const authorizedWriteMask = new Uint8Array(width * height).fill(255);
  authorizedWriteMask[at(15, 11)] = 0;
  authorizedWriteMask[at(16, 11)] = 151;
  return { draft, source, markCore, sourceExclusion: markCore.slice(), authorizedWriteMask, sigmaFlat: 1 };
}

describe('surgical repair', () => {
  it('repairs an observed seam and preserves the excluded pixels within its collar', () => {
    const input = seam();
    const checkpoint = input.draft.data.slice();
    const repair = repairSurgicalDamage(input);
    expect(repair.triggered).toBeGreaterThan(0);
    expect(repair.raster.data[at(18, 12) * 4]).toBe(130);
    expect(repair.raster.data[at(15, 11) * 4]).toBe(143);
    expect(repair.raster.data[at(16, 11) * 4]).toBe(143);
    expect(repair.adversarialRejected).toBeGreaterThan(0);
    expect(boundedRepairDelta(input.draft, repair.raster, input.authorizedWriteMask)).not.toBeNull();
    expect(input.draft.data).toEqual(checkpoint);
    console.info('repairSurgicalDamage', { reached: repair.reached, triggered: repair.triggered,
      adversarialRejected: repair.adversarialRejected, rollbacks: repair.rollbacks });
  });

  it('clips the Manhattan four-pixel collar without mapping across a row edge', () => {
    const mask = new Uint8Array(width * height);
    mask[at(width - 1, 4)] = 255;
    const allowed = new Uint8Array(mask.length).fill(255);
    allowed[at(width - 1, 5)] = 0;
    allowed[at(width - 2, 4)] = 254;
    const collar = surgicalWriteMask(mask, allowed, width, height);
    expect(collar[at(width - 5, 4)]).toBe(255);
    expect(collar[at(width - 6, 4)]).toBe(0);
    expect(collar[at(width - 4, 7)]).toBe(0);
    expect(collar[at(0, 5)]).toBe(0);
    expect(collar[at(width - 1, 5)]).toBe(0);
    expect(collar[at(width - 2, 4)]).toBe(0);
  });

  it('rolls back the full checkpoint if an operator writes one protected pixel or changes alpha', () => {
    const input = seam();
    for (const channel of [0, 3]) {
      const before = input.draft.data.slice();
      const repair = repairSurgicalDamage(input, {
        propose(checkpoint, reference) {
          checkpoint.data.set(reference.data.subarray(at(18, 12) * 4, at(18, 12) * 4 + 4), at(18, 12) * 4);
          checkpoint.data[at(15, 11) * 4 + channel] = 22;
          return checkpoint;
        },
      });
      expect(repair.rollbacks).toBeGreaterThan(0);
      expect(repair.remaining).not.toHaveLength(0);
      expect(repair.raster).toBe(input.draft);
      expect(repair.raster.data).toEqual(before);
      expect(repair.repairedMask.some(Boolean)).toBe(false);
    }
  });

  it('restores the exact checkpoint when a scoped edit worsens its witness', () => {
    const input = seam();
    const proposed = repairSurgicalDamage(input, {
      propose(checkpoint) {
        checkpoint.data.set([205, 205, 205, 255], at(18, 12) * 4);
        return checkpoint;
      },
    });
    expect(proposed.reached).toBeGreaterThan(0);
    expect(proposed.triggered).toBeGreaterThan(0);
    expect(proposed.rollbacks).toBe(proposed.triggered);
    expect(proposed.raster).toBe(input.draft);
  });

  it('rejects a weak shadow repair before review and preserves a neighbouring hardware witness', () => {
    const input = seam();
    const { source, draft, markCore, authorizedWriteMask } = input;
    for (let p = 0; p < markCore.length; p++) {
      draft.data.set([130, 130, 130], p * 4);
    }
    for (let y = 8; y < 13; y++) for (let x = 18; x < 23; x++) {
      draft.data.set([90, 90, 90], at(x, y) * 4);
    }
    for (let y = 12; y < 15; y++) for (let x = 25; x < 28; x++) {
      draft.data.set([57, 57, 57], at(x, y) * 4);
    }
    const inspection = detectDamage(input);
    const repair = repairSurgicalDamage(input, { propose: () => null });
    const evidence = repair.paidRepair!;
    expect(evidence.finding.kind).toBe('knockout-shadow-cloud');
    expect(inspection.findings.some(item => item.kind === 'erased-or-duplicated-hardware')).toBe(true);
    const makeCandidate = (shadowLuma: number) => {
      const candidate = { ...draft, data: draft.data.slice() };
      for (let p = 0; p < markCore.length; p++) {
        if (evidence.finding.defectSubMask[p]) candidate.data.set([shadowLuma, shadowLuma, shadowLuma], p * 4);
      }
      return candidate;
    };
    expect(validatePaidSurgicalRepair(draft, makeCandidate(95), evidence, [])).toBeNull();
    const candidate = makeCandidate(130);
    const checked = validatePaidSurgicalRepair(draft, candidate, evidence, []);
    expect(checked).not.toBeNull();
    expect(checked?.raster.data[at(25, 12) * 4]).toBe(source.data[at(25, 12) * 4]);
    // paidWriteMask must stay strictly inside the detector's own 4-px Manhattan collar (surgicalWriteMask).
    const detectorCollar = surgicalWriteMask(evidence.finding.defectSubMask, authorizedWriteMask, width, height);
    expect(evidence.scope.some((value, p) => value > detectorCollar[p]!)).toBe(false);
    // Pixel (13, 10) is 5 px left of the shadow block [18..22] x [8..12]: outside the 4-px collar, inside 6 px.
    expect(detectorCollar[at(13, 10)]).toBe(0);
    expect(evidence.scope[at(13, 10)]).toBe(0);
    const collarOvershoot = makeCandidate(130);
    collarOvershoot.data.set([129, 129, 129], at(13, 10) * 4);
    expect(validatePaidSurgicalRepair(draft, collarOvershoot, evidence, [])).toBeNull();
    const attack = makeCandidate(130);
    attack.data[at(15, 11) * 4] = 231;
    expect(authorizedWriteMask[at(15, 11)]).toBe(0);
    expect(validatePaidSurgicalRepair(draft, attack, evidence, [])).toBeNull();
    console.info('validatePaidSurgicalRepair', {
      reached: 4, triggered: Number(checked !== null), adversarialRejected: 3,
    });
  });

  it('validates a scoped fallback candidate as a unit against scope, alpha, witness error, and unattested pixels', () => {
    const input = seam();
    const { draft, source, authorizedWriteMask, markCore } = input;
    const inspection = detectDamage(input);
    const defectMask = new Uint8Array(width * height);
    for (let y = 8; y <= 15; y++) for (let x = 15; x <= 20; x++) {
      const p = at(x, y);
      if (authorizedWriteMask[p] === 255 && inspection.referenceMask[p]) defectMask[p] = 255;
    }
    const scope = surgicalWriteMask(defectMask, authorizedWriteMask, width, height);

    // 1. Clean improvement inside defectMask passes.
    const good = { ...draft, data: draft.data.slice() };
    for (let p = 0; p < defectMask.length; p++) {
      if (defectMask[p]) good.data.set(source.data.subarray(p * 4, p * 4 + 3), p * 4);
    }
    const accepted = validateScopedFallbackRepair(draft, good, inspection, defectMask, scope);
    expect(accepted).not.toBeNull();
    expect(accepted?.raster.data[at(18, 12) * 4]).toBe(130);
    expect(accepted?.raster.data[at(15, 11) * 4]).toBe(143);
    expect(accepted?.raster.data[at(16, 11) * 4]).toBe(143);

    // 2. Writing one pixel outside scope (protected or beyond 4-px collar) rejects the whole candidate.
    const outsideCollar = { ...good, data: good.data.slice() };
    outsideCollar.data.set([129, 129, 129], at(28, 2) * 4);
    expect(validateScopedFallbackRepair(draft, outsideCollar, inspection, defectMask, scope)).toBeNull();

    const protectedWrite = { ...good, data: good.data.slice() };
    protectedWrite.data.set([130, 130, 130], at(15, 11) * 4);
    expect(validateScopedFallbackRepair(draft, protectedWrite, inspection, defectMask, scope)).toBeNull();

    // 3. Changing alpha by 1 rejects.
    const alphaDrift = { ...good, data: good.data.slice() };
    alphaDrift.data[at(18, 12) * 4 + 3] = 254;
    expect(validateScopedFallbackRepair(draft, alphaDrift, inspection, defectMask, scope)).toBeNull();

    // 4. Writing to an unattested pixel inside markCore rejects.
    const unattestedScope = scope.slice();
    unattestedScope[at(5, 8)] = 255;
    expect(markCore[at(5, 8)]).toBe(255);
    expect(inspection.referenceMask[at(5, 8)]).toBe(0);
    const unattestedWrite = { ...good, data: good.data.slice() };
    unattestedWrite.data.set([135, 135, 135], at(5, 8) * 4);
    expect(validateScopedFallbackRepair(draft, unattestedWrite, inspection, defectMask, unattestedScope)).toBeNull();

    // 5. Worsening a defect pixel or insufficient improvement (< 20%) rejects.
    const worse = { ...draft, data: draft.data.slice() };
    worse.data.set([190, 190, 190], at(18, 12) * 4);
    expect(validateScopedFallbackRepair(draft, worse, inspection, defectMask, scope)).toBeNull();

    const weak = { ...draft, data: draft.data.slice() };
    weak.data.set([142, 142, 142], at(18, 12) * 4);
    expect(validateScopedFallbackRepair(draft, weak, inspection, defectMask, scope)).toBeNull();

    console.info('validateScopedFallbackRepair', { reached: 7, accepted: 1, rejected: 6 });
  });

  it('accepts an anti-aliased occluded rail rebuild on a flat background while rejecting checkerboard, stripe, and weak fills', () => {
    const rw = 48, rh = 32;
    const idx = (x: number, y: number) => y * rw + x;
    const sourceData = new Uint8Array(rw * rh * 4).fill(255);
    const draftData = new Uint8Array(rw * rh * 4).fill(255);
    // Horizontal dark-gray rail across y = 14..18 (5 px tall) on flat studio-white background.
    for (let y = 14; y <= 18; y++) {
      for (let x = 0; x < rw; x++) {
        sourceData.set([90, 90, 90, 255], idx(x, y) * 4);
        draftData.set([90, 90, 90, 255], idx(x, y) * 4);
      }
    }
    const markCore = new Uint8Array(rw * rh);
    const sourceExclusion = new Uint8Array(rw * rh);
    // Mark occludes x = 16..31 across the rail; local removal leaves a flat white hole across x = 14..33
    // (observed rail damage at x = 14..15 and 32..33 corroborates the occluded continuation).
    for (let y = 12; y <= 20; y++) {
      for (let x = 16; x <= 31; x++) {
        markCore[idx(x, y)] = 255;
        sourceExclusion[idx(x, y)] = 255;
        sourceData.set([220, 60, 60, 255], idx(x, y) * 4);
      }
    }
    for (let y = 14; y <= 18; y++) {
      for (let x = 11; x <= 36; x++) {
        draftData.set([255, 255, 255, 255], idx(x, y) * 4);
      }
    }
    const authorizedWriteMask = new Uint8Array(rw * rh).fill(255);
    const input: DamageInput = {
      source: { width: rw, height: rh, data: sourceData },
      draft: { width: rw, height: rh, data: draftData },
      markCore,
      sourceExclusion,
      authorizedWriteMask,
      sigmaFlat: 0,
    };
    const localRepair = repairSurgicalDamage(input);
    const evidence = localRepair.paidRepair;
    expect(evidence).toBeDefined();
    expect(evidence!.finding.kind).toBe('broken-rail-or-silhouette');
    expect(evidence!.finding.occluded).toBe(true);
    const checkpoint = localRepair.raster;

    const fillOccluded = (pixelValue: (x: number, y: number) => [number, number, number]) => {
      const candidate = { ...checkpoint, data: checkpoint.data.slice() };
      for (let p = 0; p < evidence!.finding.defectSubMask.length; p++) {
        if (!evidence!.finding.defectSubMask[p]) continue;
        const x = p % rw, y = Math.floor(p / rw);
        const [r, g, b] = pixelValue(x, y);
        candidate.data.set([r, g, b], p * 4);
      }
      return candidate;
    };

    // Natural anti-aliased bevel rail (soft outer rows 120, solid inner rows 90):
    // interior vertical gradient rises from 0 (flat white hole) to ~15, well below half the correction,
    // while observed-anchored seam jumps fall sharply.
    const beveledRail = fillOccluded((_x, y) => {
      const v = y === 14 || y === 18 ? 120 : 90;
      return [v, v, v];
    });
    const accepted = validatePaidSurgicalRepair(checkpoint, beveledRail, evidence!, []);
    expect(accepted).not.toBeNull();

    // Adversarial 1-px checkerboard (+-60 around rail luma 90): every pixel is closer to 90 than 255,
    // and anchored seam jumps shrink, yet interior roughness exceeds the bound and must fail.
    const checkerboard = fillOccluded((x, y) => {
      const v = (x + y) % 2 === 0 ? 30 : 150;
      return [v, v, v];
    });
    expect(validatePaidSurgicalRepair(checkpoint, checkerboard, evidence!, [])).toBeNull();

    // Adversarial horizontal zebra (+-60 alternating rows) must also fail per-axis interior bound.
    const zebra = fillOccluded((_x, y) => {
      const v = y % 2 === 0 ? 30 : 150;
      return [v, v, v];
    });
    expect(validatePaidSurgicalRepair(checkpoint, zebra, evidence!, [])).toBeNull();

    // Weak repair (< 20% target reduction) must still fail.
    const weak = fillOccluded(() => [235, 235, 235]);
    expect(validatePaidSurgicalRepair(checkpoint, weak, evidence!, [])).toBeNull();

    // Non-occluded finding with identical beveled interior gradient still enforces the strict gradient check.
    const nonOccludedEvidence = {
      ...evidence!,
      finding: { ...evidence!.finding, occluded: false },
    };
    expect(validatePaidSurgicalRepair(checkpoint, beveledRail, nonOccludedEvidence, [])).toBeNull();

    console.info('validatePaidSurgicalRepair:occluded', {
      reached: 5, accepted: Number(accepted !== null), adversarialRejected: 4,
    });
  });

  it('maps every surgical DamageKind to a plain-English phrase without kebab slugs', () => {
    for (const kind of DAMAGE_KINDS) {
      const phrase = describeSurgicalDefect(kind);
      expect(phrase.length).toBeGreaterThan(0);
      expect(phrase).not.toContain('-');
      const prompt = paidPatchPrompt('', { kind: 'surgical-repair', defectKind: kind, width: 1024, height: 1024 });
      expect(prompt).not.toContain(kind);
      expect(prompt).toContain(phrase);
    }
  });

  it('recovers hardware hidden entirely under removed translucent ink and rejects paid candidates that duplicate hardware', () => {
    const w = 144, h = 112;
    const pAt = (x: number, y: number) => y * w + x;
    const baseData = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const tone = 162 + Math.round((x / w) * 40) - Math.round((y / h) * 14);
      baseData.set([tone, tone - 2, tone - 4, 255], pAt(x, y) * 4);
    }
    const drawStamp = (data: Uint8Array, x0: number, y0: number, mask?: Uint8Array) => {
      const glyph = [
        '1111001111',
        '1001001001',
        '0010001111',
        '0100001000',
        '1111001000',
      ];
      for (let dy = 0; dy < glyph.length; dy++) {
        for (let dx = 0; dx < glyph[dy]!.length; dx++) {
          if (glyph[dy]![dx] !== '1') continue;
          for (let sy = 0; sy < 2; sy++) for (let sx = 0; sx < 2; sx++) {
            const p = pAt(x0 + dx * 2 + sx, y0 + dy * 2 + sy);
            data.set([20, 22, 24, 255], p * 4);
            if (mask) mask[p] = 255;
          }
        }
      }
    };
    // Plant a dark stamp hidden completely inside the translucent red ink block (x=28..88, y=28..84),
    // plus an intact donor stamp outside the ink at (104, 22).
    const truthData = baseData.slice();
    const hiddenMask = new Uint8Array(w * h);
    drawStamp(truthData, 48, 50, hiddenMask);
    drawStamp(truthData, 104, 22);

    const markCore = new Uint8Array(w * h);
    const sourceData = truthData.slice();
    const ink = [224, 36, 23] as const;
    for (let y = 28; y < 84; y++) for (let x = 28; x < 88; x++) {
      const p = pAt(x, y);
      markCore[p] = 255;
      const o = p * 4;
      for (let c = 0; c < 3; c++) sourceData[o + c] = Math.round(truthData[o + c]! * 0.38 + ink[c]! * 0.62);
    }
    // Draft cleanly removed the red ink but erased the hidden stamp underneath; nothing outside markCore was damaged.
    const draftData = baseData.slice();
    drawStamp(draftData, 104, 22);
    const authorizedWriteMask = new Uint8Array(w * h).fill(255);
    // Protect a strip right outside the stamp to assert zero collateral writes.
    for (let y = 48; y < 64; y++) for (let x = 70; x < 74; x++) authorizedWriteMask[pAt(x, y)] = 0;

    const input: DamageInput = {
      source: { width: w, height: h, data: sourceData },
      draft: { width: w, height: h, data: draftData },
      authorizedWriteMask,
      markCore,
      sourceExclusion: markCore.slice(),
      sigmaFlat: 1,
    };
    // Baseline detectDamage sees 0 defects outside sourceExclusion, while repairSurgicalDamage recovers via B12 through-ink.
    expect(detectDamage(input).findings).toHaveLength(0);
    const repaired = repairSurgicalDamage(input);
    expect(repaired.triggered).toBeGreaterThan(0);
    expect(repaired.throughInkRecoveredPixels ?? 0).toBeGreaterThan(40);
    expect(repaired.hardwareInventory?.admitted).toBe(true);
    let hiddenErrBefore = 0, hiddenErrAfter = 0, hiddenPx = 0;
    for (let p = 0; p < w * h; p++) {
      if (!hiddenMask[p]) continue;
      hiddenPx++;
      const o = p * 4;
      hiddenErrBefore += Math.abs(draftData[o]! - truthData[o]!);
      hiddenErrAfter += Math.abs(repaired.raster.data[o]! - truthData[o]!);
    }
    expect(hiddenErrAfter / hiddenPx).toBeLessThan((hiddenErrBefore / hiddenPx) * 0.25);
    expect(boundedRepairDelta(input.draft, repaired.raster, authorizedWriteMask)).not.toBeNull();

    // Clean sham (draft === truth) stays byte-identical with zero recovered pixels.
    const sham = repairSurgicalDamage({ ...input, draft: { width: w, height: h, data: truthData.slice() } });
    expect(sham.raster.data).toEqual(truthData);
    expect(sham.throughInkRecoveredPixels).toBeUndefined();

    // Paid surgical validation must reject an adversarial candidate that introduces a duplicated donor stamp.
    const dupScope = new Uint8Array(w * h);
    const dupDefect = new Uint8Array(w * h);
    for (let y = 58; y < 86; y++) for (let x = 98; x < 130; x++) {
      dupScope[pAt(x, y)] = 255;
      dupDefect[pAt(x, y)] = 255;
    }
    const checkpointData = truthData.slice();
    // Make checkpoint slightly off on dupDefect so witness allows moving toward reference, while adversarial candidate stamps a duplicate '2P'.
    for (let p = 0; p < w * h; p++) {
      if (dupDefect[p]) checkpointData[p * 4] = Math.min(255, checkpointData[p * 4]! + 18);
    }
    const adversarialData = truthData.slice();
    drawStamp(adversarialData, 104, 64);
    const fakeRef = { width: w, height: h, data: adversarialData.slice() };
    const evidence = {
      finding: { kind: 'erased-or-duplicated-hardware' as const, defectSubMask: dupDefect, pixels: 32 * 28 },
      inspection: {
        findings: [],
        reference: fakeRef,
        referenceMask: dupScope.slice(),
        observedReferenceMask: dupScope.slice(),
        reached: 1,
        adversarialRejected: 0,
      },
      markCore,
      scope: dupScope,
      source: { width: w, height: h, data: sourceData },
      authorizedWriteMask,
      sourceExclusion: markCore.slice(),
    };
    expect(validatePaidSurgicalRepair({ width: w, height: h, data: checkpointData }, { width: w, height: h, data: adversarialData }, evidence, [])).toBeNull();

    console.info('repairSurgicalDamage:throughInk', {
      reached: 3, triggered: repaired.triggered, recovered: repaired.throughInkRecoveredPixels, adversarialRejected: 1,
    });
  });

  it('leaves a clean removal of an embossed achromatic engraving on sandstone byte-identical with zero surgical writes', () => {
    const w = 160, h = 96;
    const draftData = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const n = ((x * 37 + y * 53) % 7) - 3;
        draftData.set([222 + n, 210 + n, 190 + n, 255], (y * w + x) * 4);
      }
    }
    const sourceData = draftData.slice();
    const markCore = new Uint8Array(w * h);
    for (let y = 26; y < 70; y++) {
      for (let x = 32; x < 128; x++) {
        const p = y * w + x;
        const inStroke = (y < 38 || (y >= 44 && y < 56) || x < 46 || x >= 114);
        if (!inStroke) continue;
        markCore[p] = 255;
        const darkBevel = (y === 37 || y === 55 || y === 69 || x === 45 || x === 127 || y === 36 || y === 54 || y === 68);
        const rgb = darkBevel ? [146, 138, 128] : [244, 243, 241];
        sourceData.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], p * 4);
      }
    }
    const authorized = markCore.slice();
    const input: DamageInput = {
      source: { width: w, height: h, data: sourceData },
      draft: { width: w, height: h, data: draftData.slice() },
      authorizedWriteMask: authorized,
      markCore,
      sourceExclusion: markCore.slice(),
      sigmaFlat: 1,
    };
    const repaired = repairSurgicalDamage(input);
    expect(repaired.triggered).toBe(0);
    expect(repaired.throughInkRecoveredPixels).toBeUndefined();
    expect(repaired.hardwareInventory?.opacityFit.valid).toBe(false);
    expect(repaired.hardwareInventory?.erasedIslands).toHaveLength(0);
    expect(repaired.raster.data).toEqual(draftData);
  });
});
