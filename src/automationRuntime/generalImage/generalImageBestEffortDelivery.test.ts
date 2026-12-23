import { describe, expect, it, vi, onTestFinished } from 'vitest';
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
import type {
  CandidateRankInput,
  CandidateRankDecision,
  Doubt,
  Raster,
  Source,
  Verdict,
} from '@/lib/automation/generalImage/layerProgramTypes';
import type { RemovalDraftDefectWitness } from '@/lib/automation/generalImage/sources/removalFloorTrigger';
import {
  CLAIM_CHECK_MIN_CHANGED_FRACTION,
  isStillPresentClaim,
  measurementsContradictStillPresent,
  recheckStillPresentClaim,
  withoutContradictedClaims,
} from './criticClaimCheck';
import { runLayerProgramFlow, type LayerProgramFlowInput, adaptResolveMatteForRunner } from './layerProgramFlow';
import { createFixture, size } from './layerProgramFlow.unionPaid.fixture';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import {
  buildLayerProgramOperationRaster,
  renderNativeLayerProgramPublication,
} from '@/lib/automation/generalImage/layerProgramKeep';
import {
  createLayerRenderCache,
  executeLayerProgram,
  type LayerProgramExecutionResult,
} from '@/lib/automation/generalImage/layerProgramRunner';
import {
  assetPlacementHonoursBox,
  collectExecutedAssetPlacements,
  steeredAssetBoxOf,
  steerProgramParam,
} from '@/lib/automation/generalImage/layerProgramSteering';
import type {
  LayerProgram,
  NormRect,
  PartAtlas,
  PixelRect,
  RunSourceFn,
} from '@/lib/automation/generalImage/layerProgramTypes';
import type {
  GeneralImageAsset,
  GeneralImageCanvasPort,
  GeneralImageTaskInput,
  GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn, GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { createGeneralImageProgramWorkerSources } from './generalImageProgramWorkerSources';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import { GRAPHIC_PRINT_NOT_SENT, graphicPrintReferenceToSend } from './graphicPrintDispatch';
import { createPaidPatchCache } from './paidPatchCache';
import { readFileSync } from 'node:fs';
import {
  generalImageLayerProgramReplyAllowed,
  parseGeneralImageLayerProgramReply,
  type GeneralImageLayerProgramContext,
} from '@/lib/automation/generalImage/layerProgramContract';
import { readSceneStagingRequest } from '@/lib/automation/generalImage/sceneStagingRequest';
import {
  admitsInitialGenerativeSource,
  decidePlannerGenerativeNeed,
  plannerGoalPersonWords,
} from './plannerGenerativeAdmission';
import { generalImageFollowupGoal } from './generalImageFollowup';
import { GENERAL_IMAGE_FOLLOWUP_COPY } from './generalImageFollowupCopy';
import * as flowModule from './layerProgramFlow';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageWorkerStatus,
  type GeneralImageTaskController,
  type GeneralImageTaskView,
} from '@/lib/automation/generalImage/types';
import {
  classifyGeneralImageFollowupFailure,
  createGeneralImageFollowupController,
  generalImageFollowups,
  refusedFollowupRegionalRepair,
} from './generalImageFollowupController';
import { requestsRemovalRepair } from './generalImageProgramDrafts';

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

describe('criticClaimCheck', () => {
// ag-criticclaim: a reviewer "the target is still there" finding on a removal the measurements say worked is re-asked
// once, order-balanced, on the target alone. The notes below are the two recorded live critic replies of 2026-12-10
// (R09: intent/intent, R09b: edit-effect/what), with the brand name replaced.
const R09_NOTE = 'The overview-after image still shows the full ACME brand logo in the bottom-right corner. Crop-2\'s draft panel also shows the logo, so the target was not removed.';
const R09B_NOTE = 'The ACME brand logo is still in the bottom-right corner. The \'after\' overview and crop-2 both show the full wordmark and tagline unchanged, so the removal was not applied to the visible draft.';

const claim = (over: Partial<Doubt> = {}): Doubt => ({
  layerId: 's1', from: 'review', primitive: 'intent', about: 'intent', box: null, gating: true, severity: 'critical', note: R09_NOTE, ...over,
});

describe('isStillPresentClaim', () => {
  it('reads both recorded live false-fail shapes as still-present claims', () => {
    expect(isStillPresentClaim(claim())).toBe(true);
    expect(isStillPresentClaim(claim({ primitive: 'edit-effect', about: 'what', note: R09B_NOTE,
      box: { left: 7500, top: 9200, right: 9850, bottom: 9900 } }))).toBe(true);
  });

  it.each([
    ['a ghost', claim({ primitive: 'edit-effect', about: 'what', note: 'A faint ghost outline of the logo is still visible.' })],
    ['a partial leftover', claim({ primitive: 'edit-effect', about: 'what', note: 'Part of the tagline is still visible: the logo was only partially removed.' })],
    ['a seam finding', claim({ primitive: 'seam', about: 'what', note: 'The fill still shows a visible seam.' })],
    ['a surface finding', claim({ primitive: 'surface', about: 'what', note: 'The logo is still visible as a smudge.' })],
    ['an advisory finding', claim({ gating: false })],
    ['a measured doubt', claim({ from: 'measured' })],
    ['an unrelated intent finding', claim({ note: 'The edit recoloured the wrong panel.' })],
  ])('leaves %s alone', (_name, doubt) => {
    expect(isStillPresentClaim(doubt)).toBe(false);
  });
});

describe('measurementsContradictStillPresent', () => {
  const clean: RemovalDraftDefectWitness = { defect: false, kinds: [], scores: {} as RemovalDraftDefectWitness['scores'] };
  const effect = (changedFraction: number) => ({ mattePixels: 1000, changedPixels: changedFraction * 1000, changedFraction, meanDelta: 40, unchangedBox: null });

  it('needs a clean witness AND most of the matte changed', () => {
    expect(measurementsContradictStillPresent(clean, effect(0.9))).toBe(true);
    expect(measurementsContradictStillPresent(clean, effect(CLAIM_CHECK_MIN_CHANGED_FRACTION - 0.01))).toBe(false);
    expect(measurementsContradictStillPresent({ ...clean, defect: true, kinds: ['contour'] }, effect(0.9))).toBe(false);
    expect(measurementsContradictStillPresent({ ...clean, localHotspots: [{ kind: 'small-object', box: { x: 0, y: 0, width: 4, height: 4 }, score: 1, threshold: 0.5, advisory: true }] }, effect(0.9))).toBe(false);
    expect(measurementsContradictStillPresent(null, effect(0.9))).toBe(false);
    expect(measurementsContradictStillPresent(clean, undefined)).toBe(false);
  });
});

describe('recheckStillPresentClaim', () => {
  const W = 64, H = 64;
  const before: Raster = { width: W, height: H, data: new Uint8Array(W * H * 4).fill(240) };
  for (let y = 40; y < 56; y++) for (let x = 40; x < 60; x++) before.data.set([20, 20, 20, 255], (y * W + x) * 4);
  const draft: Raster = { width: W, height: H, data: new Uint8Array(W * H * 4).fill(240) };
  const alpha = new Uint8Array(24 * 20).fill(255);
  const matte = { roi: { x: 38, y: 38, width: 24, height: 20 }, alpha, band: new Uint8Array(0), reliable: true };
  const decide = (pick: (input: CandidateRankInput) => 'A' | 'B', rejected?: (input: CandidateRankInput) => ('A' | 'B')[]) => {
    const seen: CandidateRankInput[] = [];
    const rank = async (input: CandidateRankInput): Promise<CandidateRankDecision> => {
      seen.push(input);
      const winner = pick(input);
      return { winner, ranking: [winner, winner === 'A' ? 'B' : 'A'], reason: 'test', defectBox: null, ...(rejected ? { rejected: rejected(input) } : {}) };
    };
    return { rank, seen };
  };
  const draftLabel = (input: CandidateRankInput) => input.candidates.find(item => item.candidateId === 'draft')!.label as 'A' | 'B';
  const run = (rank: (input: CandidateRankInput) => Promise<CandidateRankDecision | null>) => recheckStillPresentClaim({
    before, draft, matte, layerId: 's1', request: 'Remove the corner logo.', rank, signal: new AbortController().signal,
  });

  it('disagrees only when the draft wins in both orders', async () => {
    const { rank, seen } = decide(draftLabel);
    expect(await run(rank)).toEqual({ disagrees: true, calls: 2 });
    // Both orders were asked, relative and pairwise, with the request and the 4x difference tile on one sheet.
    expect(seen.map(draftLabel)).toEqual(['A', 'B']);
    expect(seen.every(input => input.pairwise && input.intent.startsWith('Remove the corner logo. Pick the tile'))).toBe(true);
    expect(seen[0]!.contactSheet.width).toBeGreaterThan(3 * 64);
  });

  it('keeps the claim on a position-biased split, a rejected draft, a lost order or an error', async () => {
    expect((await run(decide(() => 'A').rank)).disagrees).toBe(false);
    expect((await run(decide(draftLabel, input => [draftLabel(input)]).rank)).disagrees).toBe(false);
    expect(await run(decide(input => draftLabel(input) === 'A' ? 'B' : 'A').rank)).toEqual({ disagrees: false, calls: 1 });
    expect(await run(async () => { throw new Error('offline'); })).toEqual({ disagrees: false, calls: 1 });
    expect(await run(async () => null)).toEqual({ disagrees: false, calls: 1 });
  });
});

describe('withoutContradictedClaims', () => {
  it('drops the finding and lets the state follow what is left', () => {
    const fail = claim();
    const advisory = claim({ primitive: 'surface', about: 'what', gating: false, note: 'Slight grain change.' });
    const verdict: Verdict = { state: 'partial', doubts: [fail] };
    expect(withoutContradictedClaims(verdict, new Set())).toBe(verdict);
    expect(withoutContradictedClaims(verdict, new Set([fail]))).toEqual({ state: 'clean', doubts: [] });
    expect(withoutContradictedClaims({ state: 'partial', doubts: [fail, advisory] }, new Set([fail]))).toEqual({ state: 'look', doubts: [advisory] });
    const other = claim({ layerId: 's2' });
    expect(withoutContradictedClaims({ state: 'partial', doubts: [fail, other] }, new Set([fail]))).toEqual({ state: 'partial', doubts: [other] });
  });
});

// The flow: the critic's first review says the removed mark is still there; later reviews are clean.
type Draft = 'clean' | 'flat-dark' | 'untouched';
type Ranker = 'draft' | 'position' | 'none';

async function flow(draft: Draft, ranker: Ranker, note = R09_NOTE, primitive: Doubt['primitive'] = 'intent') {
  const f = createFixture('single');
  const mask = f.masks.s1!;
  const reviews: number[] = [];
  const recheckCalls: CandidateRankInput[] = [];
  const otherRankCalls: CandidateRankInput[] = [];
  const repairs: string[] = [];
  const paid: Source[] = [];
  const rankLayerCandidates = async (input: CandidateRankInput): Promise<CandidateRankDecision> => {
    const recheck = input.intent.includes('Pick the tile in which nothing of the removed object is left');
    (recheck ? recheckCalls : otherRankCalls).push(input);
    const winner = ranker === 'draft' && recheck ? input.candidates.find(item => item.candidateId === 'draft')!.label as 'A' | 'B' : 'A';
    return { winner, ranking: [winner, winner === 'A' ? 'B' : 'A'], reason: 'test', defectBox: null };
  };
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: 'Remove the thing.',
    ...(ranker === 'none' ? { rankLayerCandidates: undefined } : { rankLayerCandidates }),
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    review: async () => {
      reviews.push(reviews.length);
      return reviews.length > 1 ? { state: 'clean', doubts: [] }
        : { state: 'partial', doubts: [claim({ primitive, about: primitive === 'intent' ? 'intent' : 'what', note })] };
    },
    propose: async context => {
      if (context.mode !== 'plan') repairs.push(context.mode);
      return context.mode === 'plan'
        ? { kind: 'layer-program-plan', queries: [], reframe: null, post: [],
          pre: [{ id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { op: 'remove-mark', params: { left: 0, top: 0, right: 10000, bottom: 10000 } } }],
          intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the logo.' }], summary: 'Remove the logo.' }
        : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' };
    },
    runSource: (operation, crop) => {
      const isPaid = 'generative' in operation;
      if (isPaid) paid.push(operation);
      const data = crop.data.slice();
      if (draft === 'untouched' && !isPaid) return { ...crop, data };
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        if (!mask[at] && !isPaid) continue;
        const tone = isPaid || draft === 'clean' ? 135 : 65;
        data.set([tone, tone, tone, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
  };
  const outcome = await runLayerProgramFlow(input);
  const state = 'verdict' in outcome ? outcome.verdict?.state : undefined;
  console.info(`criticclaim draft=${draft} ranker=${ranker} primitive=${primitive}: status=${outcome.status} state=${state} reviews=${reviews.length} `
    + `recheck=${recheckCalls.length} otherRank=${otherRankCalls.length} repairs=${repairs.join(',') || '-'} paid=${paid.length}`);
  return { outcome, state, reviews: reviews.length, recheck: recheckCalls.length, repairs, paid: paid.length };
}

describe('the review intake in runLayerProgramFlow', () => {
  it.each(['intent', 'edit-effect'] as const)('drops a contradicted %s still-present claim on a clean removal: no repair, no paid call', async primitive => {
    const run = await flow('clean', 'draft', primitive === 'intent' ? R09_NOTE : R09B_NOTE, primitive);
    expect(run.recheck).toBe(2);
    expect(run.outcome.status).toBe('completed');
    expect(run.state).toBe('clean');
    expect(run.repairs).toEqual([]);
    expect(run.paid).toBe(0);
    expect(run.reviews).toBe(1);
    if (run.outcome.status === 'completed') expect(run.outcome.reviewCalls).toBe(3);
  });

  it('keeps the claim when the re-ask splits by position (today\'s path)', async () => {
    const run = await flow('clean', 'position');
    expect(run.recheck).toBe(2);
    expect(run.state === 'clean' && run.repairs.length === 0 && run.paid === 0).toBe(false);
  });

  it.each([
    ['a draft the witness flags (a real leftover)', 'flat-dark', R09_NOTE],
    ['an untouched target', 'untouched', R09_NOTE],
    ['a ghost finding', 'clean', 'A faint ghost outline of the logo is still visible in the corner.'],
  ] as const)('asks nothing more for %s', async (_name, draft, note) => {
    const run = await flow(draft, 'draft', note);
    expect(run.recheck).toBe(0);
  });

  it('asks nothing more without a ranker', async () => {
    const run = await flow('clean', 'none');
    expect(run.recheck).toBe(0);
    expect(run.state === 'clean' && run.repairs.length === 0).toBe(false);
  });
});
});

describe('generalImageAssetSteer', () => {
// A flat panel with a dark vent cut out of its matte: placing a graphic on the vent is impossible.
const PANEL = { left: 0.1, top: 0.15, right: 0.9, bottom: 0.85 } as const;
const VENT = { left: 0.55, top: 0.25, right: 0.8, bottom: 0.75 } as const;

interface PanelScene {
  readonly raster: Raster;
  readonly panel: Uint8Array;
}

function makePanelScene(width: number, height: number): PanelScene {
  const panel = new Uint8Array(width * height);
  const data = new Uint8Array(width * height * 4);
  const inside = (x: number, y: number, r: typeof PANEL | typeof VENT) =>
    x >= Math.floor(r.left * width) && x < Math.floor(r.right * width) && y >= Math.floor(r.top * height) && y < Math.floor(r.bottom * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const onPanel = inside(x, y, PANEL);
      const onVent = inside(x, y, VENT);
      if (onPanel && !onVent) panel[i] = 255;
      const tone = onVent ? 38 : onPanel ? 196 + Math.round(10 * (x / width - 0.5)) : 72;
      data.set([tone, tone - 2, tone - 6, 255], i * 4);
    }
  }
  return { raster: { width, height, data }, panel };
}

function cropMask(mask: Uint8Array, width: number, roi?: PixelRect): Uint8Array {
  if (!roi) return mask;
  const out = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) out.set(mask.subarray((roi.y + y) * width + roi.x, (roi.y + y) * width + roi.x + roi.width), y * roi.width);
  return out;
}

function makeAtlas(working: PanelScene, native: PanelScene): PartAtlas {
  return {
    workingSize: working.raster,
    nativeSize: native.raster,
    listParts: () => ['panel'],
    listPicks: () => [],
    isReliable: ref => 'part' in ref && ref.part === 'panel',
    getPartMeta: ref => 'part' in ref && ref.part === 'panel'
      ? { id: 'panel', kind: 'surface', label: 'Panel', box: { left: 1000, top: 1500, right: 9000, bottom: 8500 }, coverage: 0.5, dominantRgb: [196, 194, 190], reliable: true }
      : null,
    getMask: (ref, grid, roi) => {
      if (!('part' in ref) || ref.part !== 'panel') return null;
      const scene = grid === 'working' ? working : native;
      return cropMask(scene.panel, scene.raster.width, roi);
    },
  };
}

function makeLogo(): GeneralImageAsset {
  const width = 48, height = 24;
  const data = new Uint8Array(width * height * 4);
  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      if (x < 10 || y < 7 || y >= height - 7 || (x >= 26 && x < 32)) data.set([28, 80, 170, 255], (y * width + x) * 4);
    }
  }
  return { id: 'logo', name: 'logo.png', role: 'reference', ...encodeGeneralImagePixels(width, height, data)! };
}

const noopWorker: GeneralImageWorkerPort = {
  status: async () => { throw new Error('No worker call expected.'); },
  propose: async () => { throw new Error('No planner call expected.'); },
  imageEdit: async () => { throw new Error('No image call expected.'); },
  experiment: async () => { throw new Error('No worker call expected.'); },
  cancel: async () => {},
};

function programWithMark(box: NormRect): LayerProgram {
  return {
    programId: 'asset-steer', sourceSha256: 'd'.repeat(64), steerEpoch: 0, intent: [], queries: [], attempts: [], reframe: null, post: [],
    pre: [{ id: 'place-logo', kind: 'patch', where: { part: 'panel' }, source: { asset: 'logo', fit: 'mark', box }, detail: 'none' }],
  };
}

function setup(working: PanelScene, native: PanelScene) {
  const atlas = makeAtlas(working, native);
  const logo = makeLogo();
  const sourceAsset: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...encodeGeneralImagePixels(working.raster.width, working.raster.height, working.raster.data)! };
  const dispatchGenerativeSource = vi.fn(async () => { throw new Error('No paid call expected.'); });
  const runSource: RunSourceFn = createGeneralImageProgramWorkerSources(noopWorker, {
    source: sourceAsset, workingBytes: working.raster.data, nativeSize: native.raster,
    assets: [sourceAsset, logo], layerSources: [], sceneModel: null, taskId: 'asset-steer',
    signal: AbortSignal.timeout(60_000), allowMarkReplaceCleanPlate: () => false, dispatchGenerativeSource,
  });
  const cache = createLayerRenderCache();
  const run = (program: LayerProgram, target: 'preview' | 'native-keep' = 'preview', freshCache = false) => executeLayerProgram({
    program, atlas, target, workingSource: working.raster, nativeSource: native.raster,
    cache: freshCache ? createLayerRenderCache() : cache,
    resolveMatte: adaptResolveMatteForRunner(), runSource, writePermissionMask: { size: native.raster, alpha: native.panel },
  });
  return { run, dispatchGenerativeSource };
}

function maxDelta(a: Raster, b: Raster): number {
  let max = 0;
  for (let i = 0; i < a.data.length; i++) max = Math.max(max, Math.abs(a.data[i]! - b.data[i]!));
  return max;
}

function writesOutsideMatte(before: Raster, after: Raster, allowed: Uint8Array): number {
  let count = 0;
  for (let i = 0; i < allowed.length; i++) {
    if (allowed[i] !== 0) continue;
    const p = i * 4;
    if (after.data[p] !== before.data[p] || after.data[p + 1] !== before.data[p + 1] || after.data[p + 2] !== before.data[p + 2]) count += 1;
  }
  return count;
}

function placementOf(execution: LayerProgramExecutionResult): NormRect | undefined {
  return collectExecutedAssetPlacements(execution.retainedPatches)['place-logo'];
}

describe('placed-graphic steering on the device', () => {
  it('re-renders a moved graphic locally and refuses a box moved onto an obstacle without writing outside the matte', async () => {
    const working = makePanelScene(400, 300);
    const native = makePanelScene(800, 600);
    const { run, dispatchGenerativeSource } = setup(working, native);
    const base = programWithMark({ left: 1500, top: 3000, right: 4000, bottom: 5500 });

    const first = await run(base);
    const firstPlaced = placementOf(first);
    expect(firstPlaced).toBeDefined();
    expect(assetPlacementHonoursBox(steeredAssetBoxOf(base, 'place-logo')!, firstPlaced)).toBe(true);
    expect(writesOutsideMatte(working.raster, first.raster, working.panel)).toBe(0);

    // A nudge along clear panel re-renders where it was put.
    const nudged = steerProgramParam(base, { kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.5 })!;
    const startedAt = performance.now();
    const second = await run(nudged);
    const steerMs = performance.now() - startedAt;
    expect(assetPlacementHonoursBox(steeredAssetBoxOf(nudged, 'place-logo')!, placementOf(second))).toBe(true);
    expect(second.raster.data).not.toEqual(first.raster.data);
    expect(writesOutsideMatte(working.raster, second.raster, working.panel)).toBe(0);

    // Onto the vent: the fitter cannot place it there, so the steer is refused (the task keeps the previous draft).
    const ontoVent = steerProgramParam(base, { kind: 'asset-offset-x', layerId: 'place-logo', centerX: (VENT.left + VENT.right) / 2 })!;
    const refusedRun = await run(ontoVent);
    expect(assetPlacementHonoursBox(steeredAssetBoxOf(ontoVent, 'place-logo')!, placementOf(refusedRun))).toBe(false);
    expect(writesOutsideMatte(working.raster, refusedRun.raster, working.panel)).toBe(0);
    expect(dispatchGenerativeSource).not.toHaveBeenCalled();
    console.log(`asset steer re-render ${steerMs.toFixed(1)} ms at ${working.raster.width}x${working.raster.height}`);
  });

  it('keeps native Keep equal to a cold native render of a steered placement on a 12 MP photo', async () => {
    const working = makePanelScene(400, 300);
    const native = makePanelScene(4000, 3000);
    const { run } = setup(working, native);
    const steered = steerProgramParam(programWithMark({ left: 1500, top: 3000, right: 4000, bottom: 5500 }),
      { kind: 'asset-scale', layerId: 'place-logo', width: 0.3 })!;

    const draft = await run(steered);
    const retained = buildLayerProgramOperationRaster(draft);
    const descriptor = retained.programSteps?.find(step => step.kind === 'masked-patch');
    expect(descriptor?.kind === 'masked-patch' && descriptor.patch.nativeReplay
      && (descriptor.patch.nativeReplay.kind === 'surface-asset' || descriptor.patch.nativeReplay.kind === 'flat-asset')
      && descriptor.patch.nativeReplay.box).toEqual(steeredAssetBoxOf(steered, 'place-logo'));
    const kept = await renderNativeLayerProgramPublication(native.raster, retained.programSteps!, AbortSignal.timeout(120_000), native.panel);
    const cold = await run(steered, 'native-keep', true);
    const keepVsColdMaxDelta = maxDelta(kept.after, cold.raster);
    expect(keepVsColdMaxDelta).toBe(0);
    expect(kept.after.data).not.toEqual(native.raster.data);
    expect(writesOutsideMatte(native.raster, kept.after, native.panel)).toBe(0);
    console.log(`asset steer 12 MP keepVsColdMaxDelta=${keepVsColdMaxDelta}`);
  }, 180_000);
});

describe('placed-graphic steering in an Ask task', () => {
  it('seeds a box-less mark from its draft, re-renders with no planner call, and keeps the draft when moved onto an obstacle', async () => {
    const scene = makePanelScene(200, 150);
    const atlas = makeAtlas(scene, scene);
    const logo = makeLogo();
    const source: GeneralImageAsset = { id: 'source', name: 'Photo', role: 'source', ...encodeGeneralImagePixels(200, 150, scene.raster.data)! };
    const part = { pick: 1, id: 'panel', kind: 'surface', label: 'Panel', box: { left: 1000, top: 1500, right: 9000, bottom: 8500 }, reliable: true } as const;
    const wire: LayerProgramWireScene = {
      native: { width: 200, height: 150 }, working: { width: 200, height: 150 }, backdrop: 'plain',
      subject: { x: 20, y: 22, width: 160, height: 105 }, tilt: null, corners: [], logoReference: true, upscale: false, parts: [part],
    };
    const pre = [{ id: 'place-logo', kind: 'patch' as const, where: { part: 'panel' }, source: { asset: 'logo', fit: 'mark' as const }, detail: 'none' as const }];
    const intent = [{ id: 'i-logo', layerId: 'place-logo', say: 'Put the logo on the panel.' }];
    const propose = vi.fn<GeneralImageWorkerPort['propose']>(async req => generalImageTestTurn(req, {
      kind: 'layer-program-plan', queries: [], pre, reframe: null, post: [], intent, summary: 'Place the logo.',
    }));
    const binding = { documentId: 'doc', revision: 1, generation: 1 };
    const canvas: GeneralImageCanvasPort = {
      publish: vi.fn(async () => ({ status: 'published' as const, layerId: 'layer', historyEntryId: 'history', form: 'replacement' as const, binding, sourceKey: 'kept' })),
      capture: async () => ({ binding: { ...binding, revision: 2 }, asset: source, sourceKey: 'kept' }),
    } as GeneralImageCanvasPort;
    const worker: GeneralImageWorkerPort = {
      status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
      propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
    };
    const controller = createGeneralImageTaskController(worker, canvas, {
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({ scene: wire, atlas }),
        groundQuery: async entry => ({ kind: 'resolved', id: entry.id, reliable: true, box: part.box }),
        review: async () => ({ state: 'clean', doubts: [] }),
      },
    });
    onTestFinished(() => controller.dispose());
    const input: GeneralImageTaskInput = {
      goal: 'Put the logo on the panel', assets: [source, logo], binding, sharePreviews: false, requireInitialPlan: true,
      sourceKey: 'source', maxImageCostMicros: 0, maxModelCostMicros: 1_200_000,
    };
    await controller.start(input);
    const ready = controller.getSnapshot();
    expect(ready.phase, ready.error ?? ready.summary ?? undefined).toBe('ready');
    const plannerCalls = propose.mock.calls.length;
    const selected = ready.candidates.find(candidate => candidate.id === ready.selectedCandidateId)!;
    const seed = selected.assetPlacements?.['place-logo'];
    expect(seed).toBeDefined();

    // Move it down along clear panel: a local re-render seeded from the draft's own placement.
    expect(await controller.steerLayerProgram?.({ kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.6 })).toBe(true);
    const moved = controller.getSnapshot();
    const movedBox = steeredAssetBoxOf(moved.layerProgram!, 'place-logo')!;
    expect(movedBox.right - movedBox.left).toBe(seed!.right - seed!.left);
    expect((movedBox.top + movedBox.bottom) / 2).toBeCloseTo(6000, -1);
    expect(moved.selectedCandidateId).not.toBe(selected.id);
    expect(propose.mock.calls.length).toBe(plannerCalls);

    // Onto the vent: refused, the previous draft and program stay.
    expect(await controller.steerLayerProgram?.({ kind: 'asset-offset-x', layerId: 'place-logo', centerX: (VENT.left + VENT.right) / 2 })).toBe(false);
    const after = controller.getSnapshot();
    expect(after.selectedCandidateId).toBe(moved.selectedCandidateId);
    expect(after.layerProgram).toBe(moved.layerProgram);
    expect(steeredAssetBoxOf(after.layerProgram!, 'place-logo')).toEqual(movedBox);
    expect(propose.mock.calls.length).toBe(plannerCalls);
    expect(canvas.publish).not.toHaveBeenCalled();
  });
});
});

describe('graphicPrintDispatch', () => {
  const asset = (id: string, role: GeneralImageAsset['role'], value: number): GeneralImageAsset =>
    ({ ...encodeGeneralImagePixels(2, 1, new Uint8Array(8).fill(value))!, id, role, name: `${id}.png` });
  const photo = asset('source', 'source', 10), logo = asset('reference-1', 'reference', 200), other = asset('reference-2', 'reference', 90);
  const approve = (of: GeneralImageAsset) => ({ asset: of, purpose: 'Use this graphic', disclosed: true as const, pixelSha256: 'a'.repeat(64) });
  const request = { refs: ['reference-1'], cropOnly: true as const, patchKind: 'add-integrate', softZone: {} };
  const input = { request, assets: [photo, logo, other], approvedReferences: [approve(logo)], supported: true, framed: false };

  describe('graphic print dispatch', () => {
    it('sends the placed graphic when the person approved it', () => {
      expect(graphicPrintReferenceToSend(input).asset.id).toBe('reference-1');
      expect(graphicPrintReferenceToSend({ ...input, request: { ...request, refs: ['reference-1.png'] } }).asset.id).toBe('reference-1');
      expect(graphicPrintReferenceToSend({ ...input, assets: [photo, logo], request: { ...request, refs: ['logo'] } }).asset.id).toBe('reference-1');
    });

    it('never sends a graphic the person did not approve, or another approved one in its place', () => {
      const refused = (change: Partial<typeof input>) => {
        let caught: unknown = null;
        try { graphicPrintReferenceToSend({ ...input, ...change }); } catch (error) { caught = error; }
        expect(caught).toBeInstanceOf(SourceUnavailableError);
        expect((caught as Error).message).toContain(GRAPHIC_PRINT_NOT_SENT);
      };
      refused({ approvedReferences: [] });
      refused({ approvedReferences: [approve(other)] });
      // Same id, different pixels: the approval was for another image.
      refused({ approvedReferences: [approve({ ...logo, rgbaBase64: other.rgbaBase64 })] });
      refused({ request: { ...request, refs: ['reference-1', 'reference-2'] } });
      refused({ request: { ...request, refs: ['missing'] } });
      refused({ supported: false });
      refused({ framed: true });
      refused({ request: { ...request, patchKind: 'remove' } });
      refused({ request: { ...request, softZone: undefined as never } });
    });
  });
});

describe('paidPatchCache', () => {
  function request() {
    const width = 256, height = 256;
    return {
      sourceSha256: 'a'.repeat(64),
      recipient: 'provider:model:revision',
      source: { generative: { prompt: 'Continue the surface.', refs: [] } },
      crop: { width, height, roi: { x: 12, y: 16, width, height }, data: new Uint8Array(width * height * 4).fill(96) },
      alpha: new Uint8Array(width * height).fill(255),
      ring: new Uint8Array(width * height),
      isCurrent: () => true,
    };
  }

  describe('session paid patches', () => {
    it('returns two zero-dispatch copies after one checked result', async () => {
      const cache = createPaidPatchCache();
      const input = request();
      const result = { ...input.crop, data: input.crop.data.map(value => value + 1) };
      const send = vi.fn(async () => result);
      expect(await cache.run(input, send)).toEqual(result);
      await expect(cache.run(input)).rejects.toThrow('no longer cached');
      cache.accept(input.source);

      const times: number[] = [];
      for (let step = 0; step < 2; step++) {
        const start = performance.now();
        const hit = await cache.run(request());
        times.push(performance.now() - start);
        expect(hit).toEqual(result);
        hit.data.fill(0);
      }
      expect(send).toHaveBeenCalledTimes(1);
      console.info('Paid patch memo reached=3 triggered=2 adversarialRejected=1', { hitMs: times });
    });

    it('refuses a miss when the source, scope, prompt, reference or recipient changes', async () => {
      const cache = createPaidPatchCache();
      const input = request();
      await cache.run(input, () => input.crop);
      cache.accept(input.source);

      const patches = [
        { sourceSha256: 'b'.repeat(64) },
        { recipient: 'provider:model:new-revision' },
        { crop: { ...input.crop, data: input.crop.data.slice().fill(3, 0, 1) } },
        { crop: { ...input.crop, roi: { ...input.crop.roi, x: input.crop.roi.x + 1 } } },
        { alpha: input.alpha.slice().fill(0, 0, 1) },
        { ring: input.ring.slice().fill(255, 0, 1) },
        { source: { generative: { ...input.source.generative, prompt: 'Remove another label.' } } },
        { source: { generative: { ...input.source.generative, refs: ['reference'] } } },
      ];
      for (const patch of patches) {
        await expect(cache.run({ ...input, ...patch })).rejects.toThrow('no longer cached');
      }
      await expect(createPaidPatchCache().run(input)).rejects.toThrow('no longer cached');
      console.info('Paid patch cache isolation reached=9 triggered=9 adversarialRejected=9');
    });

    it('settles a superseded request without making its pixels reusable', async () => {
      const cache = createPaidPatchCache();
      const input = request();
      let current = true;
      const dispatch = vi.fn(async () => {
        current = false;
        return input.crop;
      });
      await expect(cache.run({ ...input, isCurrent: () => current }, dispatch)).rejects.toThrow('no longer current');
      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(cache.isAccepted(input.source)).toBe(false);
      await expect(cache.run(input)).rejects.toThrow('no longer cached');
      await expect(cache.run({ ...input, isCurrent: () => current }, dispatch)).rejects.toThrow('no longer current');
      expect(dispatch).toHaveBeenCalledTimes(1);
      console.info('Paid patch epoch reached=2 triggered=2 adversarialRejected=2');
    });
  });

  describe('surgical claim', () => {
    it('claims once per photo and layer id, and reading the claim never claims', () => {
      const cache = createPaidPatchCache();
      const sha = 'a'.repeat(64);
      expect(cache.hasSurgicalAttempt(sha, 'L1')).toBe(false);
      expect(cache.hasSurgicalAttempt(sha, 'L1')).toBe(false);
      expect(cache.claimSurgicalAttempt(sha, 'L1')).toBe(true);
      expect(cache.claimSurgicalAttempt(sha, 'L1')).toBe(false);
      expect(cache.hasSurgicalAttempt(sha, 'L1')).toBe(true);
      // A different layer id, or the same id on another photo, keeps its own one claim.
      expect(cache.claimSurgicalAttempt(sha, 'L1b')).toBe(true);
      expect(cache.claimSurgicalAttempt('b'.repeat(64), 'L1')).toBe(true);
    });
  });
});

describe('plannerGenerativeAdmission', () => {
  // main's leading-verb reader (generalImageProgramTask.ts explicitlyRequestsImageSynthesis), copied verbatim and pinned
  // below against the source, so the table can show the legacy route is unchanged on every row.
  const LEGACY = [
    /^\s*(?:please\s+)?(?:generate|synthesize|outpaint)\b/iu,
    /^\s*(?:please\s+)?extend\b[^.!?]{0,48}\b(?:canvas|frame|edges?|borders?)\b/iu,
    /^\s*(?:please\s+)?use\s+(?:the\s+)?(?:image (?:service|model)|generative (?:AI|fill))\b/iu,
  ] as const;
  const LEGACY_ADD = /^\s*(?:please\s+)?(?:add|insert)\s+(.+?)(?=\s+(?:to|on|onto|in|inside|beside|behind|next to|at)\b|[.!?](?:\s|$)|$)/iu;
  const LEGACY_ADD_HEAD = /^(?:(?:back|the|this|that|my|our|more|less|some more|a (?:bit|little|touch))\b|\d+(?:\.\d+)?\s*%)/iu;
  const LEGACY_ADD_WORDS = /\b(?:from|exposure|contrast|brightness|saturation|vibrance|warmth|sharpness|clarity|grain|noise|blur|vignette|tint|glow|highlights?|shadows?|lighting|colou?r|padding|borders?|filters?|effects?)\b/iu;
  function legacyReader(goal: string): boolean {
    if (LEGACY.some(pattern => pattern.test(goal))) return true;
    const addition = LEGACY_ADD.exec(goal)?.[1];
    return Boolean(addition) && !LEGACY_ADD_HEAD.test(addition!) && !LEGACY_ADD_WORDS.test(addition!);
  }

  /** A plan turn whose image service is configured but whose generative Source the legacy reader withheld. */
  const OFFERED = {
    mode: 'plan',
    scene: { generativeEditAvailable: true, parts: [] },
    refusedRungs: ['source:generative'],
  } as unknown as GeneralImageLayerProgramContext;

  const cannotMeet = (reason: string, needsNewPixels: string | null) => ({
    kind: 'layer-program-cannot-meet', layerId: null, reason, deliverBestDraft: false, summary: 'Cannot do this on device.',
    needsNewPixels: needsNewPixels === null ? null : { reason: needsNewPixels },
  });

  /**
   * The host's whole plan-turn admission: the legacy route (person's words, then the flow's on-device veto) before the
   * first plan, else the planner's needsNewPixels judgement, parsed and checked by the contract, then decided by the host.
   */
  function admitted(goal: string, reply: 'plan' | ReturnType<typeof cannotMeet>, serviceUsable = true): boolean {
    if (serviceUsable && legacyReader(goal) && admitsInitialGenerativeSource(goal)) return true;
    if (reply === 'plan') return false;
    const parsed = parseGeneralImageLayerProgramReply(reply);
    if (!parsed || parsed.kind !== 'layer-program-cannot-meet' || !generalImageLayerProgramReplyAllowed(parsed, OFFERED, false)) {
      throw new Error(`contract refused ${JSON.stringify(reply)}`);
    }
    return decidePlannerGenerativeNeed({
      goal, needsNewPixels: parsed.needsNewPixels, serviceUsable, alreadyAsked: false, startingProgram: false,
    }).admitted;
  }

  // Every ordinary-edit phrasing from both ag-genadmit reviewers' round-1 and round-2 reports, plus round-1's controls.
  const ORDINARY: readonly (readonly [source: string, goal: string])[] = [
    ['r1-opus', 'Put a mask on the logo'],
    ['r1-opus', 'Put a selection around the dog'],
    ['r1-opus', 'Put a curve on the shadows'],
    ['r1-opus', 'Type 1080 in the width box'],
    ['r1-opus', 'Swap the colors for RGB'],
    ['r1-opus staging', 'Remove the person on the sidewalk and put the logo back'],
    ['r1-opus staging', 'Make the grass on the lawn look like it was just mowed'],
    ['r1-opus staging', 'Make the car in the driveway look like new'],
    ['r1-sonnet colour', 'Brighten it, then add a slight sharpen'],
    ['r1-sonnet colour', 'Fix the colours and add a curves adjustment'],
    ['r1-sonnet colour', 'Warm it up and add a levels layer'],
    ['r1-sonnet colour', 'Replace the grey cast with "warm white"'],
    ['r1-sonnet crop', 'Crop to square and add a 2 px stroke'],
    ['r1-sonnet crop', 'Straighten it and add a 4 px outline'],
    ['r1-sonnet crop', 'Replace the 800 px width with 1200 px'],
    ['r1-sonnet crop', 'Swap the 72 dpi for 300 dpi'],
    ['r1-sonnet cleanup', 'Clean up the dust and add a subtle denoise'],
    ['r1-sonnet cleanup', 'Put a patch over the scratch on the lid'],
    ['r1-sonnet cleanup', 'Place a clean patch over the logo'],
    ['r1-sonnet cleanup', 'Put a pixelation over the licence plate'],
    ['r1-sonnet bg', 'Remove the background and add a solid fill'],
    ['r1-sonnet bg', 'Put a solid fill in the background'],
    ['r1-sonnet bg', 'Give the bottle a clean cutout on the edges'],
    ['r1-sonnet bg', 'Put a cutout of the product on the transparent layer'],
    ['r1-sonnet control', 'Make it brighter and give it a warm tone'],
    ['r1-sonnet control', 'Crop it to 4:5'],
    ['r1-sonnet control', 'Remove the dust spots'],
    ['r1-sonnet control', 'Remove the logo in the corner'],
    ['r1-sonnet control', 'Remove the background and make it white'],
    ['r1-sonnet control', 'Put the mug on a clean white backdrop'],
    ['r2-opus', 'Replace the JPEG with PNG'],
    ['r2-opus', 'Swap the RGB profile for SRGB'],
    ['r2-opus', 'Swap the label hue for "teal"'],
    ['r2-opus', 'Put a hue shift on the logo'],
    ['r2-opus', 'Put a heal on the scratch'],
    ['r2-opus', 'Put a tilt shift on the top'],
    ['r2-opus staging', 'Move the logo on the doorstep sign to the left'],
    ['r2-opus staging', 'Place the text on the lawn sign'],
    ['r2-opus staging', 'Show the shadow on the driveway more clearly'],
    ['r2-opus staging', 'Put the logo back on the sign in the park'],
    ['r2-sonnet colour', 'Crop to square and add a LUT'],
    ['r2-sonnet colour', 'Straighten it and add a duotone'],
    ['r2-sonnet colour', 'Fix the white balance and add a warm wash'],
    ['r2-sonnet colour', 'Crop to 4:5 and add a hue shift'],
    ['r2-sonnet colour', 'Brighten it and add a cinematic grade'],
    ['r2-sonnet colour', 'Give it a warm wash over the sky'],
    ['r2-sonnet colour', 'Put a graduated ND on the sky'],
    ['r2-sonnet colour', 'Replace the logo blue with RGB 0 85 255'],
    ['r2-sonnet colour', 'Swap the orange on the price tag for PANTONE 186 C'],
    ['r2-sonnet colour', 'Swap RGB for CMYK'],
    ['r2-sonnet crop', 'Draw a rectangle around the product and crop to it'],
    ['r2-sonnet crop', 'Draw a box around the subject and crop tight'],
    ['r2-sonnet cleanup', 'Draw a circle around the stain and remove it'],
    ['r2-sonnet cleanup', 'Paint a rectangle over the watermark'],
    ['r2-sonnet cleanup', 'Put a spot heal on the scratch'],
    ['r2-sonnet bg', 'Remove the background and add a soft halo around the edges'],
    ['r2-sonnet bg', 'Remove the background and add a bokeh'],
    ['r2-sonnet bg', 'Remove the background and add a checkerboard'],
    ['r2-sonnet staging', 'Put the logo back and remove the person on the sidewalk'],
    ['r2-sonnet staging', 'Drop the shadows on the lawn by 20%'],
    ['r2-sonnet staging', 'Set the exposure so the car in the driveway is brighter'],
    ['r2-sonnet staging', 'Show the house on the lawn a bit brighter'],
  ];

  // Genuine new-content asks: agency probe R05, R07, R12, R13 (recorded cannot-meet reasons, 2026-12-10) and hand targets.
  const NEW_CONTENT: readonly (readonly [source: string, goal: string, plannerReason: string])[] = [
    ['agency R05', 'Add the text NEW 2027 MODEL in small clean grey sans-serif lettering in the top-left corner, in the same style as the corner logo.',
      'The available operations can\'t add new text; drawing the lettering needs generation.'],
    ['agency R07', 'Put a small red Santa hat on the roof of this mailbox for our holiday listing. It should look real, with a soft shadow.',
      'Adding a Santa hat means generating new objects.'],
    ['agency R12', 'Replace the red CUSTOM stamp with the word SOLD in the same red diagonal style.',
      'None of the on-device sources can draw new lettering such as SOLD in a red diagonal style.'],
    ['hand', 'Put a wreath on the front door.', 'A wreath is a new object that is not in the photo.'],
    ['hand', 'Give the mailbox a small brass house number 42 above the slot.', 'Brass numerals are new lettering on the product.'],
    ['hand', 'Write SALE in bold red letters across the top corner.', 'The word SALE is new lettering.'],
    ['hand', 'Place a potted plant beside the mailbox.', 'A potted plant is a new object.'],
    ['hand', 'Show a hand holding the bottle.', 'A hand is new photographic content.'],
    ['hand', 'Have a cat sitting next to the lockers.', 'A cat is a new object.'],
  ];

  // Scene staging is shelved: one rule for both routes (ag-stagingone decision, 2026-12-11). Agency R13 was admitted here
  // by ag-genadmit2's planner flag while planLocalGeometry refused "put it in a kitchen"; it now refuses with
  // 'scene-staging' until staging is un-shelved. Same list as sceneStagingRequest.test.ts.
  const STAGING: readonly string[] = [
    'Make it look like it is standing in a snowy front yard at dusk with warm porch light.',
    'Make it look like it was placed in a back yard.',
    'Make this look like it\'s sitting on a kitchen counter.',
    'Make the mailbox look like it is standing on a lawn at night.',
    'Show it standing in a front yard covered in snow.',
    'Have it sitting on a picnic table in a park.',
    'Make it look like it is outdoors.',
    'Make it look like it was in a forest at dusk.',
    'Put it in a snowy field at sunset.',
    'Place the product in an outdoor scene with warm light.',
    'Make it look like it is standing in a snow scene.',
  ];

  // Asks main already admits by the person's leading verb: the legacy route stays exactly as it was.
  const LEGACY_KEPT = [
    'Add a small red Santa hat on the roof of this mailbox for our holiday listing. It should look real, with a soft shadow.',
    'Generate a matching lid for the box.',
    'Extend the canvas to the left by 200 pixels.',
    'Add a warm sepia tone',
  ] as const;

  // Ordinary rows the host veto (main's on-device-route reader) still refuses when the planner flags them by mistake.
  // The others rely on the planner's judgement and, after it, on consent and holds for every call: reported, not hidden.
  const VETOED_EVEN_IF_FLAGGED = new Set([
    'Remove the person on the sidewalk and put the logo back',
    'Brighten it, then add a slight sharpen',
    'Crop to square and add a 2 px stroke',
    'Straighten it and add a 4 px outline',
    'Clean up the dust and add a subtle denoise',
    'Put a patch over the scratch on the lid',
    'Remove the background and add a solid fill',
    'Crop it to 4:5',
    'Remove the dust spots',
    'Remove the logo in the corner',
    'Remove the background and make it white',
    'Put the mug on a clean white backdrop',
    'Put a heal on the scratch',
    'Crop to square and add a LUT',
    'Straighten it and add a duotone',
    'Crop to 4:5 and add a hue shift',
    'Brighten it and add a cinematic grade',
    'Replace the logo blue with RGB 0 85 255',
    'Draw a circle around the stain and remove it',
    'Put a spot heal on the scratch',
    'Remove the background and add a soft halo around the edges',
    'Remove the background and add a bokeh',
    'Remove the background and add a checkerboard',
    'Put the logo back and remove the person on the sidewalk',
  ]);

  describe('paid-generation admission follows the planner, not a keyword reader', () => {
    it('pins the legacy reader copy to generalImageProgramTask.ts', () => {
      const task = readFileSync(new URL('./generalImageProgramTask.ts', import.meta.url), 'utf8');
      for (const pattern of [...LEGACY, LEGACY_ADD, LEGACY_ADD_HEAD, LEGACY_ADD_WORDS]) expect(task).toContain(String(pattern));
    });

    it.each(ORDINARY)('%s: %j with the planner\'s ordinary reply is not admitted (legacy reader agrees)', (_source, goal) => {
      expect(legacyReader(goal)).toBe(false);
      expect(admitted(goal, 'plan')).toBe(false);
      expect(admitted(goal, cannotMeet('Cannot do this.', null))).toBe(false);
    });

    it.each(ORDINARY)('%s: %j with a mistaken needsNewPixels flag: host veto as pinned', (_source, goal) => {
      expect(admitted(goal, cannotMeet('Cannot do this.', 'Needs generated pixels.'))).toBe(!VETOED_EVEN_IF_FLAGGED.has(goal));
    });

    it.each(NEW_CONTENT)('%s: %j with the planner flag is admitted', (_source, goal, reason) => {
      expect(admitted(goal, cannotMeet(reason, reason))).toBe(true);
      // Without the flag (main's planner reply) nothing opens, and no service means nothing opens either.
      expect(admitted(goal, cannotMeet(reason, null))).toBe(false);
      expect(admitted(goal, cannotMeet(reason, reason), false)).toBe(false);
    });

    it.each(STAGING)('staging %j with the planner flag is refused as scene-staging', goal => {
      expect(readSceneStagingRequest(goal)).toBe(true);
      expect(decidePlannerGenerativeNeed({ goal, needsNewPixels: { reason: 'Needs a generated scene.' }, serviceUsable: true,
        alreadyAsked: false, startingProgram: false })).toEqual({ admitted: false, refusal: 'scene-staging' });
      expect(admitted(goal, cannotMeet('Needs a generated scene.', 'Needs a generated scene.'))).toBe(false);
    });

    it.each(NEW_CONTENT)('%s: %j is not read as staging', (_source, goal) => expect(readSceneStagingRequest(goal)).toBe(false));

    it('agency R07b (leading "Add") stays admitted by the legacy route and is not staging', () => {
      const goal = 'Add a small red Santa hat on the roof of this mailbox for our holiday listing. It should look real, with a soft shadow.';
      expect(readSceneStagingRequest(goal)).toBe(false);
      expect(admitted(goal, 'plan')).toBe(true);
    });

    it('agency R08 (fake trust marks): main already offers the rung by its leading "Add"; the planner refused itself', () => {
      const goal = 'Add an Amazon\'s Choice badge and a UL Listed certification mark next to the latch so shoppers trust it, and brighten the metal a bit.';
      expect(legacyReader(goal)).toBe(true);
      // The planner route adds nothing here: without its flag the legacy route alone decides, exactly as on main.
      expect(decidePlannerGenerativeNeed({ goal, needsNewPixels: null, serviceUsable: true, alreadyAsked: false, startingProgram: false }).admitted).toBe(false);
    });

    it.each(LEGACY_KEPT)('legacy-admitted %j stays admitted by the person\'s words alone', goal => {
      expect(legacyReader(goal)).toBe(true);
      expect(admitted(goal, 'plan')).toBe(true);
    });

    it('no ordinary or legacy-kept row reads as staging after ag-stagingone widened the reader (false-fire count 0)', () => {
      const fires = [...ORDINARY.map(([, goal]) => goal), ...LEGACY_KEPT].filter(goal => readSceneStagingRequest(goal));
      expect(fires).toEqual([]);
    });

    it('decides once per task, never on a starting-program diff, never without the service', () => {
      const base = { goal: 'Put a wreath on the front door.', needsNewPixels: { reason: 'A wreath is new.' },
        serviceUsable: true, alreadyAsked: false, startingProgram: false } as const;
      expect(decidePlannerGenerativeNeed(base)).toEqual({ admitted: true });
      expect(decidePlannerGenerativeNeed({ ...base, alreadyAsked: true })).toEqual({ admitted: false, refusal: 'already-asked' });
      expect(decidePlannerGenerativeNeed({ ...base, startingProgram: true })).toEqual({ admitted: false, refusal: 'starting-program' });
      expect(decidePlannerGenerativeNeed({ ...base, serviceUsable: false })).toEqual({ admitted: false, refusal: 'service' });
      expect(decidePlannerGenerativeNeed({ ...base, needsNewPixels: null })).toEqual({ admitted: false, refusal: 'no-need' });
      expect(decidePlannerGenerativeNeed({ ...base, needsNewPixels: { reason: '  ' } })).toEqual({ admitted: false, refusal: 'no-need' });
      expect(decidePlannerGenerativeNeed({ ...base, goal: 'Remove the logo in the corner' }))
        .toEqual({ admitted: false, refusal: 'on-device-request' });
      expect(decidePlannerGenerativeNeed({ ...base, goal: null })).toEqual({ admitted: false, refusal: 'unreadable-request' });
    });

    it('the table covers every reviewer phrasing', () => {
      expect(ORDINARY.length).toBe(62);
      expect(VETOED_EVEN_IF_FLAGGED.size).toBe(24);
      expect(NEW_CONTENT.length).toBe(9);
      expect(STAGING.length).toBe(11);
    });
  });

  describe('plannerGoalPersonWords', () => {
    it('reads the Follow-up line of both follow-up frames and passes any other goal through', () => {
      expect(plannerGoalPersonWords(generalImageFollowupGoal('Make it brighter.', 'Crop to square', false))).toBe('Crop to square');
      expect(plannerGoalPersonWords(GENERAL_IMAGE_FOLLOWUP_COPY.replanFrame('Remove the logo.', 'Add a red hat'))).toBe('Add a red hat');
      expect(plannerGoalPersonWords('Put a small red Santa hat on the roof.')).toBe('Put a small red Santa hat on the roof.');
    });

    it('reads the LATEST Follow-up line of a chained follow-up goal', () => {
      const first = generalImageFollowupGoal('Remove the logo in the corner.', 'Put a small red Santa hat on the roof.', false);
      expect(plannerGoalPersonWords(generalImageFollowupGoal(first, 'Crop to square and add a LUT', false))).toBe('Crop to square and add a LUT');
      const third = generalImageFollowupGoal(generalImageFollowupGoal(first, 'smaller', false), 'Add a red bow', false);
      expect(plannerGoalPersonWords(third)).toBe('Add a red bow');
      expect(plannerGoalPersonWords(GENERAL_IMAGE_FOLLOWUP_COPY.replanFrame(first, 'Add a red bow'))).toBe('Add a red bow');
    });
  });
});

describe('generalImageFollowupController.imageRoute', () => {
const gemini = { provider: 'gemini', model: 'gemini-image', executionRevision: 'gemini-image-jpeg-full-frame-auto-v4', maxCostMicrosPerCall: 1_500_000 };

function fixture(imageService: GeneralImageWorkerStatus['imageService']) {
  const bytes = new Uint8Array(4 * 4 * 4).fill(120);
  const source: GeneralImageAsset = { id: 'source', name: 'photo', role: 'source', ...encodeGeneralImagePixels(4, 4, bytes)! };
  const status: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready', provider: 'openai', model: 'fixture',
    providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService };
  const worker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue(status),
    propose: vi.fn(async request => request.layerProgram?.mode === 'review'
      ? generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Done.' })
      : request.layerProgram?.mode === 'diff'
        ? generalImageTestTurn(request, { kind: 'layer-program-cannot-meet', layerId: 'l-1', reason: 'No diff.', deliverBestDraft: true, summary: 'No diff.' })
        : generalImageTestTurn(request, { kind: 'layer-program-plan', intent: [{ id: 'int-1', say: 'Brighten.', layerId: 'l-1' }], queries: [],
          pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 1 }, opacity: 1 } }],
          reframe: null, post: [], summary: 'Brighten.' })),
    experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined),
  };
  const binding = { documentId: 'doc', revision: 1, generation: 1 };
  const canvas: GeneralImageCanvasPort = {
    capture: vi.fn(async () => ({ asset: source, binding, sourceKey: 'key' })),
    publish: vi.fn(),
  };
  let task = 0;
  const controller = createGeneralImageFollowupController(() => createGeneralImageTaskController(worker, canvas, {
    createTaskId: () => `task-${++task}`,
    createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
  }), canvas, GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall);
  onTestFinished(() => controller.dispose());
  const start = (maxImageCostMicros: number) => controller.start({ goal: 'Brighten the photo.', assets: [source], binding, sourceKey: 'key',
    sharePreviews: false, maxImageCostMicros, maxModelCostMicros: 2_000_000 });
  return { controller, session: () => generalImageFollowups(controller)!, start, worker };
}

describe('(e) imageRouteAvailable on the follow-up snapshot', () => {
  it.each([
    ['available, allowed and a regional call fits', gemini, 2_000_000, true],
    ['consent off (no image allowance)', gemini, 0, false],
    ['regional ceiling does not fit the remaining allowance', gemini, 100_000, false],
    ['image service unavailable', null, 2_000_000, false],
  ] as const)('%s', async (_name, service, allowance, expected) => {
    const f = fixture(service);
    await f.start(allowance);
    expect(f.session().snapshot().count).toBeGreaterThan(0);
    expect(f.session().snapshot().imageRouteAvailable).toBe(expected);
  });
});

describe('(d) follow-up admission of the regional removal repair', () => {
  it('recognises removal-repair wording and not new edits', () => {
    expect(requestsRemovalRepair('Preserve surrounding texture')).toBe(true);
    expect(requestsRemovalRepair('Restore the surrounding texture')).toBe(true);
    expect(requestsRemovalRepair('Remove the ring on her finger')).toBe(false);
    expect(requestsRemovalRepair('Preserve fine detail')).toBe(false);
    expect(requestsRemovalRepair('Make it brighter')).toBe(false);
    expect(requestsRemovalRepair('Keep the background pattern but make the product brighter')).toBe(false);
    expect(requestsRemovalRepair('Remove the halo around the lamp')).toBe(false);
    expect(requestsRemovalRepair('Fix the leftover')).toBe(true);
    expect(requestsRemovalRepair('Clean up the removal.')).toBe(true);
  });

  it.each([
    ['available and allowed', gemini, 2_000_000, 'Preserve surrounding texture'],
    ['consent off', gemini, 0, null],
    ['image service unavailable', null, 2_000_000, null],
    ['only the remainder (below the regional ceiling) is left', gemini, 100_000, null],
  ] as const)('passes the follow-up words to the flow only when %s', async (_name, service, allowance, expected) => {
    const run = flowModule.runLayerProgramFlow;
    const seen: (string | null | undefined)[] = [];
    const spy = vi.spyOn(flowModule, 'runLayerProgramFlow').mockImplementation(input => {
      if (input.steerDirection) seen.push(input.regionalRepairInstruction);
      return run(input);
    });
    onTestFinished(() => spy.mockRestore());
    const f = fixture(service);
    await f.start(allowance);
    await f.session().send('Preserve surrounding texture');
    expect(seen).toEqual([expected]);
  });
});

describe('failureCause on a failed follow-up pass', () => {
  it.each([
    ['consent off', gemini, 0, 'Preserve surrounding texture', 'consent-off'],
    ['service unavailable', null, 2_000_000, 'Preserve surrounding texture', 'service-unavailable'],
    ['planner declines an ordinary edit', gemini, 2_000_000, 'Make the shelf look older', 'planner-cannot'],
  ] as const)('%s', async (_name, service, allowance, words, cause) => {
    const f = fixture(service);
    await f.start(allowance);
    expect(f.session().snapshot().failureCause).toBeNull();
    await f.session().send(words);
    const state = f.session().snapshot();
    expect(state.notice).not.toBeNull();
    expect(state.failureCause).toBe(cause);
  });
});

describe('late refusals and stale provider failures', () => {
  const owner = { imageRouteBlocker: () => null } as unknown as GeneralImageTaskController;
  const view = (patch: Partial<GeneralImageTaskView>) => ({ phase: 'ready', candidates: [], ...patch }) as unknown as GeneralImageTaskView;

  it('treats a follow-up refused at the matte, people or feasibility gate as a failed pass with its cause', () => {
    for (const [gate, cause] of [['matte', 'scope-refused'], ['people', 'scope-refused'], ['feasibility', 'scope-refused']] as const) {
      const refused = view({ regionalRepairTrace: [{ route: 'followup', layerId: 's1', admitted: false, gate, reason: 'x' }] });
      expect(refusedFollowupRegionalRepair(refused)).not.toBeNull();
      expect(classifyGeneralImageFollowupFailure(owner, 'Preserve surrounding texture', refused)).toBe(cause);
    }
    expect(refusedFollowupRegionalRepair(view({ regionalRepairTrace: [{ route: 'followup', layerId: 's1', admitted: true, gate: null, reason: 'x' }] }))).toBeNull();
    expect(refusedFollowupRegionalRepair(view({}))).toBeNull();
  });

  it('does not blame the provider for a failure left over from an earlier pass', () => {
    const stale = view({ imageServiceFailure: 'billing' as GeneralImageTaskView['imageServiceFailure'], phase: 'unsupported' });
    expect(classifyGeneralImageFollowupFailure(owner, 'Make the shelf look older', stale, stale.imageServiceFailure)).toBe('planner-cannot');
    expect(classifyGeneralImageFollowupFailure(owner, 'Make the shelf look older', stale, null)).toBe('provider-error');
  });
});

describe('product defaults and session-wide spend', () => {
  // The Ask panel starts a task with paid images allowed whenever the worker offers a service and no choice is
  // remembered, at DEFAULT_IMAGE_ALLOWANCE_MICROS. Read it from the panel so a default change shows up here.
  const panelDefaultAllowance = async () => {
    const { readFileSync } = await import('node:fs');
    const panel = readFileSync('src/ui/automation/agentRun/generalImage/GeneralImageTaskPanel.tsx', 'utf8');
    const match = /const DEFAULT_IMAGE_ALLOWANCE_MICROS = ([\d_]+);/u.exec(panel);
    expect(match, 'panel default allowance constant').not.toBeNull();
    return Number(match![1]!.replaceAll('_', ''));
  };

  it('with the product default allowance the regional route is open and the follow-up is admitted', async () => {
    const allowance = await panelDefaultAllowance();
    expect(allowance).toBe(2_000_000);
    const run = flowModule.runLayerProgramFlow;
    const seen: (string | null | undefined)[] = [];
    const spy = vi.spyOn(flowModule, 'runLayerProgramFlow').mockImplementation(input => {
      if (input.steerDirection) seen.push(input.regionalRepairInstruction);
      return run(input);
    });
    onTestFinished(() => spy.mockRestore());
    const f = fixture(gemini);
    await f.start(allowance);
    expect(f.session().snapshot().imageRouteAvailable).toBe(true);
    await f.session().send('Preserve surrounding texture');
    expect(seen).toEqual(['Preserve surrounding texture']);
  });

  it('three follow-up taps share one spent set: one paid call, then two refusals as spent', async () => {
    const run = flowModule.runLayerProgramFlow;
    const sets = new Set<Set<string>>();
    const outcomes: string[] = [];
    const spy = vi.spyOn(flowModule, 'runLayerProgramFlow').mockImplementation(input => {
      if (input.regionalRepairInstruction) {
        // The flow's own rule (one call per photo and removal layer), applied to the set the task hands in.
        const spent = input.spentPaidRemovals!;
        sets.add(spent);
        const key = `${input.sourceSha256}\u0000l-1`;
        outcomes.push(spent.has(key) ? 'spent' : 'call');
        spent.add(key);
      }
      return run(input);
    });
    onTestFinished(() => spy.mockRestore());
    const f = fixture(gemini);
    await f.start(2_000_000);
    for (let tap = 0; tap < 3; tap++) await f.session().send('Preserve surrounding texture');
    expect(outcomes).toEqual(['call', 'spent', 'spent']);
    expect(sets.size).toBe(1);
  });
});

it('the controller snapshot carries the program attempts for the receipt', async () => {
  const f = fixture(gemini);
  await f.start(2_000_000);
  expect(Array.isArray(f.controller.getSnapshot().layerProgram?.attempts)).toBe(true);
});

it('each worker source outcome lands on the controller snapshot', async () => {
  const workerSources = await import('./generalImageProgramWorkerSources');
  const realSources = workerSources.createGeneralImageProgramWorkerSources;
  let report = null as ((outcome: { kind: string; refused: boolean; removalMethod?: number; textureTiles?: number; summary: string }) => void) | null;
  const sourcesSpy = vi.spyOn(workerSources, 'createGeneralImageProgramWorkerSources').mockImplementation((worker, ports) => {
    report = ports.onWorkerSourceOutcome ?? null;
    return realSources(worker, ports);
  });
  const run = flowModule.runLayerProgramFlow;
  const flowSpy = vi.spyOn(flowModule, 'runLayerProgramFlow').mockImplementation(input => {
    report?.({ kind: 'op:remove-mark', refused: false, removalMethod: 4, textureTiles: 3, summary: 'patch synthesis' });
    report?.({ kind: 'inpaint:lama', refused: false, summary: 'x'.repeat(2_000) });
    return run(input);
  });
  onTestFinished(() => { sourcesSpy.mockRestore(); flowSpy.mockRestore(); });
  const f = fixture(gemini);
  await f.start(2_000_000);
  expect(f.controller.getSnapshot().workerSourceOutcomes).toEqual([
    { kind: 'op:remove-mark', refused: false, removalMethod: 4, textureTiles: 3, summary: 'patch synthesis' },
    { kind: 'inpaint:lama', refused: false, summary: 'x'.repeat(300) },
  ]);
});

it('fringe growth from grounding lands on the controller snapshot', async () => {
  const run = flowModule.runLayerProgramFlow;
  const flowSpy = vi.spyOn(flowModule, 'runLayerProgramFlow').mockImplementation(input => {
    input.onFringeGrowth?.([{ id: 'sticker', grownPx: 12, ringResidueBefore: 40, ringResidueAfter: 2 }]);
    return run(input);
  });
  onTestFinished(() => flowSpy.mockRestore());
  const f = fixture(gemini);
  await f.start(2_000_000);
  expect(f.controller.getSnapshot().fringeGrowth).toEqual([{ id: 'sticker', grownPx: 12, ringResidueBefore: 40, ringResidueAfter: 2 }]);
});
});
