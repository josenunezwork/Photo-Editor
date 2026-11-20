import { describe, expect, it, vi } from 'vitest';
import type { GeneralImageCandidate, GeneralImageCandidateReview, GeneralImageDeliveryGateResult, GeneralImagePixels, GeneralImageVerifiedFacts } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityFinding, type GeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { formatGeneralImageCollateralFact } from '@/lib/automation/generalImage/collateralFacts';
import { generalImageBestEffortDelivery, generalImageBestEffortPick, generalImageCitedAreaChange, generalImageDeliveryRank, generalImageMaskBounds, generalImageRelaxedAccept } from './generalImageBestEffortDelivery';
import { generalImageMinorFindingDelivery } from './generalImageDeadlineReserve';

const W = 8, H = 8;
function raster(paint: (x: number, y: number) => readonly [number, number, number, number] = () => [100, 120, 140, 255]): GeneralImagePixels {
  const bytes = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) bytes.set(paint(x, y), (y * W + x) * 4);
  return encodeGeneralImagePixels(W, H, bytes)!;
}
const BASE = raster();
type Severity = GeneralImageQualityFinding['severity'];
const finding = (severity: Severity, origin: GeneralImageQualityFinding['origin'] = 'inherited', bbox = { x: 0, y: 0, width: 2, height: 2 }): GeneralImageQualityFinding => ({
  requirementId: 'req-1', viewIds: ['v1'], bbox, category: 'other', sourceObservation: 'Source.', candidateObservation: 'Candidate.', origin, disposition: 'defect', severity, confidence: 'high', suggestedIntervention: 'local-compositing',
});
const context = (intentEpoch: number): GeneralImageQualityReviewContext => ({ version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, taskId: 't', intentEpoch, reviewUnitId: 'u', sourceSha256: 's', candidateSha256: 'c', sourceWidth: W, sourceHeight: H, detailAvailability: 'available', views: [], viewSetDigest: 'd' });
type Options = Readonly<{ review?: GeneralImageCandidateReview; revision?: number | null; findings?: readonly GeneralImageQualityFinding[]; hard?: 'passed' | 'failed'; facts?: Partial<GeneralImageVerifiedFacts>; summary?: string; uncertainContext?: number; pixels?: GeneralImagePixels; regressed?: boolean }>;
function candidate(n: number, options: Options = {}): GeneralImageCandidate {
  return Object.freeze({
    id: `candidate-${n}`, pixels: options.pixels ?? BASE, summary: options.summary ?? 'Edited.', measurement: { changedPixels: 4, totalPixels: W * H, meanAbsoluteDelta: 1, maxOutsideMaskDelta: 0, opaquePixels: W * H },
    hardChecks: options.hard ?? 'passed', review: options.review ?? 'revise', reviewSummary: 'Review.', reviewRevision: options.revision === undefined ? 1 : options.revision, requirementIds: ['req-1'], metRequirementIds: [],
    ...(options.facts ? { verifiedFacts: { dimensionsMatchSource: true, sourceAlphaPreserved: true, outsidePermissionPreserved: null, ...options.facts } as GeneralImageVerifiedFacts } : {}),
    ...(options.findings ? { qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: 'd', findings: options.findings } } : {}),
    ...(options.uncertainContext !== undefined ? { qualityReviewContext: context(options.uncertainContext) } : {}),
    ...(options.regressed ? { regressedFromParent: true } : {}),
  }) as GeneralImageCandidate;
}
const accepted = (n: number) => candidate(n, { review: 'accepted', findings: [] });
const minorOnly = (n: number) => candidate(n, { findings: [finding('minor')] });
const uncertainClean = (n: number) => candidate(n, { review: 'unreviewed', revision: null, findings: [], uncertainContext: 1 });
const majorOnly = (n: number) => candidate(n, { findings: [finding('major')] });
const rejected = (n: number) => candidate(n, { review: 'rejected', findings: [] });
const pickId = (list: readonly GeneralImageCandidate[], gate?: Parameters<typeof generalImageBestEffortDelivery>[2]) => generalImageBestEffortDelivery(list, 1, gate)?.id ?? null;
const FAIL: GeneralImageDeliveryGateResult = { pass: false, failures: ['product-drift de_p95 7.1'], measured: ['de_p95'] };

describe('best-effort delivery ordering', () => {
  it('ranks accepted, minor-only, uncertain-clean, major-only, then reject', () => {
    const ladder = [accepted(1), minorOnly(2), uncertainClean(3), majorOnly(4), rejected(5)];
    expect(ladder.map(entry => generalImageDeliveryRank(entry, 1)![0])).toEqual([0, 1, 2, 3, 4]);
    for (let index = 0; index < ladder.length; index += 1) expect(pickId(ladder.slice(index))).toBe(ladder[index]!.id);
  });
  it('treats a stale intent as the last tier', () => {
    expect(generalImageDeliveryRank(candidate(1, { review: 'accepted', revision: 0, findings: [] }), 1)![0]).toBe(4);
    expect(pickId([candidate(1, { review: 'accepted', revision: 0, findings: [] }), majorOnly(2)])).toBe('candidate-2');
  });
  it('breaks a tier tie on fewer introduced findings, then not regressed, then fewer findings and smaller area, then the later review', () => {
    expect(pickId([candidate(1, { findings: [finding('minor', 'introduced')] }), candidate(2, { findings: [finding('minor')] })])).toBe('candidate-2');
    expect(pickId([candidate(1, { findings: [finding('minor', 'introduced')] }), candidate(2, { findings: [finding('minor')] })].reverse())).toBe('candidate-2');
    expect(pickId([candidate(1, { findings: [finding('minor')], regressed: true }), candidate(2, { findings: [finding('minor')] })])).toBe('candidate-2');
    expect(pickId([candidate(1, { findings: [finding('minor'), finding('minor')] }), candidate(2, { findings: [finding('minor')] })])).toBe('candidate-2');
    expect(pickId([candidate(1, { findings: [finding('minor', 'inherited', { x: 0, y: 0, width: 4, height: 4 })] }), candidate(2, { findings: [finding('minor')] })])).toBe('candidate-2');
    expect(pickId([candidate(2, { findings: [finding('minor')] }), candidate(1, { findings: [finding('minor')] })])).toBe('candidate-2');
    expect(pickId([candidate(1, { findings: [finding('minor')] }), candidate(2, { findings: [finding('minor')] })])).toBe('candidate-2');
  });
  it('counts strong collateral boxes before open findings', () => {
    const strong = formatGeneralImageCollateralFact('strong', [{ reason: 'edge change', box: { x: 1, y: 1, width: 2, height: 2 } }]);
    expect(pickId([candidate(1, { findings: [finding('minor')] }), candidate(2, { findings: [finding('minor')], summary: `Edited. ${strong}` })])).toBe('candidate-1');
  });
  it('fewer critical then fewer major findings win inside the last tier', () => {
    expect(pickId([candidate(1, { findings: [finding('critical')] }), candidate(2, { review: 'rejected', findings: [finding('major')] })])).toBe('candidate-2');
  });
});

describe('best-effort eligibility', () => {
  it.each([
    ['dimensions', { dimensionsMatchSource: false }],
    ['alpha', { sourceAlphaPreserved: false }],
    ['outside permission', { outsidePermissionPreserved: false }],
  ] as const)('excludes a failed %s fact', (_name, facts) => {
    const failed = candidate(1, { review: 'accepted', findings: [], facts });
    expect(generalImageDeliveryRank(failed, 1)).toBeNull();
    expect(pickId([failed, rejected(2)])).toBe('candidate-2');
  });
  it('excludes failed hard checks', () => { expect(pickId([candidate(1, { review: 'accepted', findings: [], hard: 'failed' }), rejected(2)])).toBe('candidate-2'); });
  it.each(['critical', 'major'] as const)('excludes an introduced %s finding (a visible new artifact)', severity => {
    expect(pickId([candidate(1, { findings: [finding(severity, 'introduced')] }), rejected(2)])).toBe('candidate-2');
    // rejected(2) alone cannot prove exclusion: an inherited critical finding already loses to it on rank.
    // The candidate itself must be ineligible, and must lose to a pick it would otherwise outrank.
    expect(generalImageDeliveryRank(candidate(1, { findings: [finding(severity, 'introduced')] }), 1)).toBeNull();
    expect(generalImageDeliveryRank(candidate(1, { findings: [finding(severity)] }), 1)).not.toBeNull();
    expect(pickId([candidate(1, { findings: [finding(severity, 'introduced')] }), candidate(2, { review: 'rejected', findings: [finding('critical'), finding('critical')] })])).toBe('candidate-2');
  });
  it('excludes a gate fail and a gate throw, and runs the gate only on candidates past the static checks', () => {
    const gate = vi.fn((entry: GeneralImageCandidate): GeneralImageDeliveryGateResult => entry.id === 'candidate-1' ? FAIL : { pass: true, failures: [], measured: ['de_p95'] });
    const hardFailed = candidate(3, { hard: 'failed', review: 'accepted', findings: [] });
    expect(pickId([accepted(1), rejected(2), hardFailed], { gate })).toBe('candidate-2');
    expect(gate.mock.calls.map(([entry]) => entry.id).sort()).toEqual(['candidate-1', 'candidate-2']);
    expect(pickId([accepted(1), rejected(2)], { gate: entry => { if (entry.id === 'candidate-1') throw new Error('gate down'); return { pass: true, failures: [], measured: [] }; } })).toBe('candidate-2');
    expect(generalImageDeliveryRank(accepted(1), 1, FAIL)).toBeNull();
  });
  it('returns null only when every candidate is ineligible', () => {
    expect(pickId([])).toBeNull();
    expect(pickId([candidate(1, { hard: 'failed' }), candidate(2, { facts: { sourceAlphaPreserved: false } }), candidate(3, { findings: [finding('major', 'introduced')] }), accepted(4)], { gate: entry => entry.id === 'candidate-4' ? FAIL : { pass: true, failures: [], measured: [] } })).toBeNull();
  });
  it('keeps the minor-only delivery unchanged beside it', () => {
    expect(generalImageMinorFindingDelivery([majorOnly(1), rejected(2)], 1)).toBeNull();
    expect(generalImageMinorFindingDelivery([minorOnly(1), majorOnly(2)], 1)?.id).toBe('candidate-1');
  });
});

describe('best-effort determinism', () => {
  it('picks the same candidate and key from any order', () => {
    const pool = [majorOnly(1), rejected(2), candidate(3, { findings: [finding('major'), finding('minor')] }), candidate(4, { findings: [finding('major')], regressed: true }), majorOnly(5), uncertainClean(6), candidate(7, { hard: 'failed' })];
    const expected = JSON.stringify(generalImageBestEffortPick(pool, 1));
    let seed = 7;
    for (let round = 0; round < 25; round += 1) {
      const shuffled = [...pool].sort(() => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 - 0.5; });
      expect(JSON.stringify(generalImageBestEffortPick(shuffled, 1))).toBe(expected);
    }
    expect(generalImageBestEffortPick(pool, 1)?.candidate.id).toBe('candidate-6');
  });
});

describe('relaxed accept', () => {
  const box = { x: 0, y: 0, width: 4, height: 4 };
  const changedInBox = raster((x, y) => x < 4 && y < 4 ? [200, 60, 60, 255] : [100, 120, 140, 255]);
  const changedOutside = raster((x, y) => x >= 4 && y >= 4 ? [200, 60, 60, 255] : [100, 120, 140, 255]);
  const pass: GeneralImageDeliveryGateResult = { pass: true, failures: [], measured: [] };
  it('accepts a revise with no critical or major finding that changed the cited area', () => {
    expect(generalImageRelaxedAccept(candidate(2, { pixels: changedInBox, findings: [finding('minor')] }), BASE, [box], 1, pass)).toBe(true);
    expect(generalImageRelaxedAccept(candidate(2, { pixels: changedInBox, review: 'rejected', findings: [] }), BASE, [box], 1)).toBe(true);
  });
  it('refuses unchanged pixels inside the cited boxes', () => {
    expect(generalImageRelaxedAccept(candidate(2, { pixels: changedOutside, findings: [finding('minor')] }), BASE, [box], 1, pass)).toBe(false);
    expect(generalImageCitedAreaChange(BASE, changedOutside, [box])).toMatchObject({ pixels: 16, meanDeltaE: 0, changed: false });
  });
  it('measures the frame when no box is cited', () => {
    expect(generalImageRelaxedAccept(candidate(2, { pixels: changedOutside, findings: [] }), BASE, [], 1)).toBe(true);
  });
  it('refuses a major finding, a stale intent, an accepted or unreviewed verdict, and a gate fail', () => {
    expect(generalImageRelaxedAccept(candidate(2, { pixels: changedInBox, findings: [finding('major')] }), BASE, [box], 1)).toBe(false);
    expect(generalImageRelaxedAccept(candidate(2, { pixels: changedInBox, findings: [], revision: 0 }), BASE, [box], 1)).toBe(false);
    expect(generalImageRelaxedAccept(candidate(2, { pixels: changedInBox, review: 'accepted', findings: [] }), BASE, [box], 1)).toBe(false);
    expect(generalImageRelaxedAccept(candidate(2, { pixels: changedInBox, review: 'unreviewed', findings: [], uncertainContext: 1 }), BASE, [box], 1)).toBe(false);
    expect(generalImageRelaxedAccept(candidate(2, { pixels: changedInBox, findings: [] }), BASE, [box], 1, FAIL)).toBe(false);
  });
  it('requires at least one repair attempt on revise unless time or repair budget is exhausted', () => {
    expect(generalImageRelaxedAccept(candidate(1, { pixels: changedInBox, findings: [] }), BASE, [box], 1, pass, { repairAttempts: 0 })).toBe(false);
    expect(generalImageRelaxedAccept(candidate(1, { pixels: changedInBox, findings: [finding('minor')] }), BASE, [box], 1, pass, { repairAttempts: 0, repairBudgetExhausted: false })).toBe(false);
    expect(generalImageRelaxedAccept(candidate(1, { pixels: changedInBox, findings: [] }), BASE, [box], 1, pass, { repairAttempts: 0, repairBudgetExhausted: true })).toBe(true);
    expect(generalImageRelaxedAccept(candidate(2, { pixels: changedInBox, findings: [] }), BASE, [box], 1, pass, { repairAttempts: 1, repairBudgetExhausted: false })).toBe(true);
  });
  it('uses ΔE76: a small shift stays below both thresholds', () => {
    const nudged = raster((x, y) => x < 4 && y < 4 ? [101, 120, 140, 255] : [100, 120, 140, 255]);
    expect(generalImageCitedAreaChange(BASE, nudged, [box])!.changed).toBe(false);
    expect(generalImageCitedAreaChange(BASE, changedInBox, [box])!.meanDeltaE).toBeGreaterThan(20);
  });
  it('bounds a permission mask by its non-transparent pixels', () => {
    expect(generalImageMaskBounds(raster((x, y) => x >= 2 && x < 5 && y === 3 ? [255, 255, 255, 255] : [0, 0, 0, 0]))).toEqual({ x: 2, y: 3, width: 3, height: 1 });
    expect(generalImageMaskBounds(raster(() => [0, 0, 0, 0]))).toBeNull();
  });
  it('refuses relaxed-accept and prefers the cleaner incumbent when a later candidate is flagged by the glass streak check', () => {
    const clean = candidate(1, { pixels: changedInBox, findings: [finding('minor')] });
    const streaky = candidate(2, { pixels: changedInBox, findings: [finding('minor')] });
    expect(generalImageRelaxedAccept(streaky, BASE, [box], 1, pass, {
      repairAttempts: 1,
      streakFlagged: true,
      hasCleanerOnDeviceIncumbent: true,
    })).toBe(false);
    // Without a cleaner on-device incumbent, or when not streak-flagged, normal relaxed-accept still applies.
    expect(generalImageRelaxedAccept(streaky, BASE, [box], 1, pass, {
      repairAttempts: 1,
      streakFlagged: false,
      hasCleanerOnDeviceIncumbent: true,
    })).toBe(true);
    // Best-effort ranking also prefers the clean earlier candidate over the later streak-flagged candidate.
    expect(pickId([clean, streaky], { streakFlagged: entry => entry.id === 'candidate-2' })).toBe('candidate-1');
  });

  it('ranks a streak-flagged candidate below any gated candidate whose findings are only local (rim, edge), including introduced border-rim findings', () => {
    const localRimMajor: GeneralImageQualityFinding = {
      requirementId: 'req-1',
      viewIds: ['v1'],
      bbox: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
      category: 'matte-edge',
      sourceObservation: 'Clean locker door frame.',
      candidateObservation: 'Inset grey border rim along the glass pane edge.',
      origin: 'introduced',
      disposition: 'defect',
      severity: 'major',
      confidence: 'high',
      suggestedIntervention: 'local-compositing',
    };
    const localRimInherited: GeneralImageQualityFinding = {
      ...localRimMajor,
      origin: 'inherited',
    };
    const globalDamageMajor: GeneralImageQualityFinding = {
      requirementId: 'req-1',
      viewIds: ['v1'],
      bbox: { x: 0.1, y: 0.1, width: 0.4, height: 0.4 },
      category: 'geometry',
      sourceObservation: 'Intact metal handle.',
      candidateObservation: 'Missing handle and warped keypad.',
      origin: 'introduced',
      disposition: 'defect',
      severity: 'major',
      confidence: 'high',
      suggestedIntervention: 'regenerate',
    };

    const glassRecessIntroducedRim = candidate(1, { pixels: changedInBox, findings: [localRimMajor] });
    const glassRecessInheritedRim = candidate(1, { pixels: changedInBox, findings: [localRimInherited] });
    const streakyMinor = candidate(2, { pixels: changedInBox, findings: [finding('minor')] });
    const streakyFlag = (entry: GeneralImageCandidate) => entry.id === 'candidate-2';

    // 1. Streak-flagged candidate with only a minor finding still ranks below an inherited major local-rim candidate.
    expect(pickId([glassRecessInheritedRim, streakyMinor], { gate: pass, streakFlagged: streakyFlag })).toBe('candidate-1');
    expect(pickId([streakyMinor, glassRecessInheritedRim], { gate: pass, streakFlagged: streakyFlag })).toBe('candidate-1');

    // 2. Streak-flagged candidate ranks below a gated glass_recess candidate whose only finding is an introduced border-rim.
    expect(pickId([glassRecessIntroducedRim, streakyMinor], { gate: pass, streakFlagged: streakyFlag })).toBe('candidate-1');
    expect(pickId([streakyMinor, glassRecessIntroducedRim], { gate: pass, streakFlagged: streakyFlag })).toBe('candidate-1');

    // 3. A candidate that fails the delivery gate is still never picked over the gated streak-flagged candidate.
    expect(pickId([glassRecessIntroducedRim, streakyMinor], {
      gate: entry => (entry.id === 'candidate-1' ? FAIL : pass),
      streakFlagged: streakyFlag,
    })).toBe('candidate-2');

    // 4. A candidate with introduced structural/non-local damage remains ineligible even beside a streak-flagged candidate.
    const damaged = candidate(1, { pixels: changedInBox, findings: [globalDamageMajor] });
    expect(pickId([damaged, streakyMinor], { gate: pass, streakFlagged: streakyFlag })).toBe('candidate-2');

    // 5. Without a streak-flagged candidate, introduced major rim findings stay excluded by the static artifact guard.
    expect(pickId([glassRecessIntroducedRim], { gate: pass })).toBeNull();
  });
});
