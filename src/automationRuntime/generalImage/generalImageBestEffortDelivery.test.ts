import { describe, expect, it, vi } from 'vitest';
import type { GeneralImageCandidate, GeneralImageCandidateReview, GeneralImageDeliveryGateResult, GeneralImagePixels, GeneralImageVerifiedFacts } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityFinding, type GeneralImageQualityReviewContext } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { formatGeneralImageCollateralFact } from '@/lib/automation/generalImage/collateralFacts';
import {
  GENERAL_IMAGE_RELAXED_MIN_REPAIR_ATTEMPTS,
  generalImageBestEffortDelivery,
  generalImageBestEffortPick,
  generalImageBestGatePassingPick,
  generalImageCitedAreaChange,
  generalImageDeliveryRank,
  generalImageFindingBoxCoverage,
  generalImageFindingsUnionCoverage,
  generalImageGatePassingRank,
  generalImageMaskBounds,
  generalImageRelaxedAccept,
  generalImageUpdateRunningBest,
  hasOnlyLocalEdgeOrRimFindings,
  hasOpenVisibleArtifactFinding,
  isGlobalScopeFinding,
  isLocalEdgeOrRimFinding,
  isVisibleArtifactFinding,
} from './generalImageBestEffortDelivery';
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
  it('requires at least two repair attempts on revise unless time or repair budget is exhausted, and never overrides visible artifact findings', () => {
    expect(GENERAL_IMAGE_RELAXED_MIN_REPAIR_ATTEMPTS).toBe(2);
    expect(generalImageRelaxedAccept(candidate(1, { pixels: changedInBox, findings: [] }), BASE, [box], 1, pass, { repairAttempts: 0 })).toBe(false);
    expect(generalImageRelaxedAccept(candidate(1, { pixels: changedInBox, findings: [finding('minor')] }), BASE, [box], 1, pass, { repairAttempts: 0, repairBudgetExhausted: false })).toBe(false);
    expect(generalImageRelaxedAccept(candidate(2, { pixels: changedInBox, findings: [] }), BASE, [box], 1, pass, { repairAttempts: 1, repairBudgetExhausted: false })).toBe(false);
    expect(generalImageRelaxedAccept(candidate(1, { pixels: changedInBox, findings: [] }), BASE, [box], 1, pass, { repairAttempts: 0, repairBudgetExhausted: true })).toBe(true);
    expect(generalImageRelaxedAccept(candidate(3, { pixels: changedInBox, findings: [] }), BASE, [box], 1, pass, { repairAttempts: 2, repairBudgetExhausted: false })).toBe(true);

    // An introduced minor artifact (T3 smudge on plate 1, T4 brown edge whiskers) is NEVER relaxed-accepted even after >=2 repairs or exhausted budget.
    const t3Smudge = {
      ...finding('minor', 'introduced', { x: 0.505, y: 0.238, width: 0.05, height: 0.04 }),
      candidateObservation: 'A grey smudge and broken border artifact appears on the lower-left corner of the number 1 label plate.',
    };
    const t4Whisker = {
      ...finding('minor', 'inherited', { x: 0.568, y: 0.308, width: 0.096, height: 0.116 }),
      candidateObservation: 'Grey-brown smudge artifacts protrude from the right mailbox edge onto the white background.',
    };
    expect(isVisibleArtifactFinding(t3Smudge)).toBe(true);
    expect(isVisibleArtifactFinding(t4Whisker)).toBe(true);
    expect(isVisibleArtifactFinding(finding('minor', 'inherited'))).toBe(false);
    const t3Cand = candidate(3, { pixels: changedInBox, findings: [t3Smudge] });
    const t4Cand = candidate(3, { pixels: changedInBox, findings: [t4Whisker] });
    expect(hasOpenVisibleArtifactFinding(t3Cand)).toBe(true);
    expect(hasOpenVisibleArtifactFinding(t4Cand)).toBe(true);
    expect(generalImageRelaxedAccept(t3Cand, BASE, [box], 1, pass, { repairAttempts: 2, repairBudgetExhausted: true })).toBe(false);
    expect(generalImageRelaxedAccept(t4Cand, BASE, [box], 1, pass, { repairAttempts: 2, repairBudgetExhausted: true })).toBe(false);
    // Even with empty structured findings, an explicit critic revise issue citing a smudge/patching artifact blocks relaxed-accept.
    expect(generalImageRelaxedAccept(candidate(3, { pixels: changedInBox, findings: [] }), BASE, [box], 1, pass, {
      repairAttempts: 2,
      repairBudgetExhausted: true,
      criticIssues: ['Smeared brown patching disrupts the vertical frame trim.'],
    })).toBe(false);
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
      repairAttempts: 2,
      streakFlagged: true,
      hasCleanerOnDeviceIncumbent: true,
    })).toBe(false);
    // Without a cleaner on-device incumbent, or when not streak-flagged, normal relaxed-accept still applies.
    expect(generalImageRelaxedAccept(streaky, BASE, [box], 1, pass, {
      repairAttempts: 2,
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

  it('classifies findings as global from measured scope (streak measurement and box coverage), not critic prose words like "repetitive"', () => {
    // Exact critic prose from the T1 tuned glass_recess v2 candidate (cand-3) whose rim comment contained "repetitive" and "milky".
    const t1Cand3RimFinding: GeneralImageQualityFinding = {
      requirementId: 'req-1',
      viewIds: ['v1', 'v2'],
      bbox: { x: 0.04, y: 0.28, width: 0.22, height: 0.58 },
      category: 'matte-edge',
      sourceObservation: 'Clean metal door frames around the locker glass openings.',
      candidateObservation: 'Added interior darkening to the lockers, but introduced repetitive per-pane vertical edge smudges and bright frosty border rings inside the glass openings. Per-pane vertical edge smudges and milky grey inner-border rings appear repeatedly around glass openings.',
      origin: 'introduced',
      disposition: 'defect',
      severity: 'major',
      confidence: 'high',
      suggestedIntervention: 'local-compositing',
    };
    const t1Cand3HaloFinding: GeneralImageQualityFinding = {
      requirementId: 'req-1',
      viewIds: ['v3', 'v4'],
      bbox: { x: 0.27, y: 0.17, width: 0.25, height: 0.45 },
      category: 'lighting',
      sourceObservation: 'Bright foreground items inside locker openings.',
      candidateObservation: 'Several bright foreground cutouts (such as the yellow hardhats, red/white coolers, and white plastic container) remain flatly lit in the center with frosty edge halos.',
      origin: 'introduced',
      disposition: 'defect',
      severity: 'major',
      confidence: 'high',
      suggestedIntervention: 'local-compositing',
    };

    // Measured scope is local (~0.128 and ~0.113 box coverage, union ~0.24 < 0.6) and not streak-flagged.
    expect(generalImageFindingBoxCoverage(t1Cand3RimFinding.bbox)).toBeCloseTo(0.1276, 4);
    expect(generalImageFindingsUnionCoverage([t1Cand3RimFinding, t1Cand3HaloFinding])).toBeLessThan(0.3);
    expect(isGlobalScopeFinding(t1Cand3RimFinding, { streakFlagged: false })).toBe(false);
    expect(isLocalEdgeOrRimFinding(t1Cand3RimFinding, { streakFlagged: false })).toBe(true);
    expect(isLocalEdgeOrRimFinding(t1Cand3HaloFinding, { streakFlagged: false })).toBe(true);

    // Same prose becomes global when the measured streak check flags the candidate.
    expect(isGlobalScopeFinding(t1Cand3RimFinding, { streakFlagged: true })).toBe(true);
    expect(isLocalEdgeOrRimFinding(t1Cand3RimFinding, { streakFlagged: true })).toBe(false);

    // A finding with clean rim prose still classifies as global when its measured bbox covers >= 50% of the frame.
    const wholeFrameRim: GeneralImageQualityFinding = {
      ...t1Cand3RimFinding,
      candidateObservation: 'Subtle grey border rim.',
      bbox: { x: 0.05, y: 0.05, width: 0.85, height: 0.70 },
    };
    expect(generalImageFindingBoxCoverage(wholeFrameRim.bbox)).toBeCloseTo(0.595, 3);
    expect(isGlobalScopeFinding(wholeFrameRim, { streakFlagged: false })).toBe(true);
    expect(isLocalEdgeOrRimFinding(wholeFrameRim, { streakFlagged: false })).toBe(false);

    // Split boxes whose union covers >= 60% of the frame also classify the candidate as global.
    const leftHalf: GeneralImageQualityFinding = { ...t1Cand3RimFinding, bbox: { x: 0.0, y: 0.1, width: 0.45, height: 0.75 } };
    const rightHalf: GeneralImageQualityFinding = { ...t1Cand3RimFinding, bbox: { x: 0.5, y: 0.1, width: 0.45, height: 0.75 } };
    expect(generalImageFindingsUnionCoverage([leftHalf, rightHalf])).toBeCloseTo(0.675, 3);
    expect(hasOnlyLocalEdgeOrRimFindings(candidate(9, { findings: [leftHalf, rightHalf] }), { streakFlagged: false })).toBe(false);

    // Full T1 replay: cand-1 (default glass_recess, clean), cand-2 (IE1, streak-flagged), cand-3 (tuned glass_recess, clean with "repetitive" rim prose),
    // cand-4 (ad-hoc dimming, streak-flagged). Every candidate has introduced major findings, and tuned cand-3 wins over both streak-flagged competitors and cand-1.
    const cand1DefaultGlass = candidate(1, { pixels: changedInBox, findings: [t1Cand3RimFinding, t1Cand3HaloFinding] });
    const cand2StreakyIE = candidate(2, { pixels: changedInBox, findings: [t1Cand3RimFinding] });
    const cand3TunedGlass = candidate(3, { pixels: changedInBox, findings: [t1Cand3RimFinding, t1Cand3HaloFinding] });
    const cand4StreakyAdHoc = candidate(4, { pixels: changedInBox, findings: [t1Cand3RimFinding] });
    const streakFlagged = (entry: GeneralImageCandidate) => entry.id === 'candidate-2' || entry.id === 'candidate-4';

    expect(pickId([cand1DefaultGlass, cand2StreakyIE, cand3TunedGlass, cand4StreakyAdHoc], { gate: pass, streakFlagged })).toBe('candidate-3');
    expect(pickId([cand4StreakyAdHoc, cand3TunedGlass, cand2StreakyIE, cand1DefaultGlass], { gate: pass, streakFlagged })).toBe('candidate-3');

    // A candidate whose findings span >= 60% of the frame in union is still excluded beside a streak-flagged competitor.
    const globalCoverageCand = candidate(5, { pixels: changedInBox, findings: [leftHalf, rightHalf] });
    expect(pickId([globalCoverageCand, cand2StreakyIE], { gate: pass, streakFlagged })).toBeNull();
  });
});

describe('running best gate-passing selection (never worse than the best seen)', () => {
  const pass: GeneralImageDeliveryGateResult = { pass: true, failures: [], measured: ['product-hue'] };
  const localRim = (w = 0.2, h = 0.2): GeneralImageQualityFinding => ({
    requirementId: 'req-1', viewIds: ['v1'], bbox: { x: 0.1, y: 0.1, width: w, height: h }, category: 'matte-edge',
    sourceObservation: 'Clean edge.', candidateObservation: 'Rim smudge.', origin: 'introduced', disposition: 'defect', severity: 'major', confidence: 'high', suggestedIntervention: 'local-compositing',
  });
  const nonLocalMajor = (w = 0.3, h = 0.3): GeneralImageQualityFinding => ({
    requirementId: 'req-1', viewIds: ['v1'], bbox: { x: 0.2, y: 0.2, width: w, height: h }, category: 'text-logo',
    sourceObservation: 'Clean surface.', candidateObservation: 'Red strip left.', origin: 'introduced', disposition: 'defect', severity: 'major', confidence: 'high', suggestedIntervention: 'bounded-image-repair',
  });

  it('keeps the earlier running best on ties and regressions, and upgrades only on strict improvement', () => {
    const c1 = candidate(1, { findings: [nonLocalMajor(0.3, 0.3)] });
    const c2Equal = candidate(2, { findings: [nonLocalMajor(0.3, 0.3)] });
    const c3Worse = candidate(3, { findings: [nonLocalMajor(0.3, 0.3), nonLocalMajor(0.2, 0.2)] });
    const c4Better = candidate(4, { findings: [localRim(0.15, 0.15)] });

    let best = generalImageUpdateRunningBest(null, c1, 1, { gate: pass });
    expect(best?.candidate.id).toBe('candidate-1');
    best = generalImageUpdateRunningBest(best, c2Equal, 1, { gate: pass });
    expect(best?.candidate.id).toBe('candidate-1');
    best = generalImageUpdateRunningBest(best, c3Worse, 1, { gate: pass });
    expect(best?.candidate.id).toBe('candidate-1');
    best = generalImageUpdateRunningBest(best, c4Better, 1, { gate: pass });
    expect(best?.candidate.id).toBe('candidate-4');

    // Deterministic regardless of input order: chronological fold keeps candidate-1 over equal candidate-2.
    expect(generalImageBestGatePassingPick([c2Equal, c1, c3Worse], 1, { gate: pass })?.candidate.id).toBe('candidate-1');
    expect(generalImageBestGatePassingPick([c3Worse, c4Better, c1], 1, { gate: pass })?.candidate.id).toBe('candidate-4');
  });

  it('excludes gate-failed candidates and ranks smaller measured scope ahead of larger scope at equal severity', () => {
    const smallScope = candidate(1, { findings: [nonLocalMajor(0.2, 0.2)] });
    const largeScope = candidate(2, { findings: [nonLocalMajor(0.8, 0.8)] });
    const gateFailed = candidate(3, { review: 'accepted', findings: [] });

    expect(generalImageGatePassingRank(gateFailed, 1, FAIL)).toBeNull();
    expect(generalImageBestGatePassingPick([largeScope, smallScope, gateFailed], 1, {
      gate: entry => entry.id === 'candidate-3' ? FAIL : pass,
    })?.candidate.id).toBe('candidate-1');
  });
});
