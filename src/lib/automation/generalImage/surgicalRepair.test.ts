import { describe, expect, it } from 'vitest';
import { detectDamage, type DamageInput } from './damageDetectors';
import { boundedRepairDelta, repairSurgicalDamage, surgicalWriteMask, validatePaidSurgicalRepair } from './surgicalRepair';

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
    const attack = makeCandidate(130);
    attack.data[at(15, 11) * 4] = 231;
    expect(authorizedWriteMask[at(15, 11)]).toBe(0);
    expect(validatePaidSurgicalRepair(draft, attack, evidence, [])).toBeNull();
    console.info('validatePaidSurgicalRepair', {
      reached: 3, triggered: Number(checked !== null), adversarialRejected: 2,
    });
  });
});
