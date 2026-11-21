import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityFinding, type GeneralImageQualityReviewContext, type GeneralImageQualityView } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageInspectionRect, type GeneralImageModelRequest, type GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { bindVerifiedOverlayPlateReview } from './workingInputReview';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';

const OVERLAY_GOAL = 'Remove the red promotional text. Keep the mailbox exactly as it is.';
const source1000 = { id: 'source', name: '04-mailbox.jpg', role: 'source' as const, width: 1000, height: 1000 };
const fullDownsampledSource = { assetId: 'source', role: 'source' as const, width: 512, height: 512, dataUrl: 'data:image/png;base64,c291cmNl' };
const fullDownsampledCand = { assetId: 'candidate-1', role: 'candidate' as const, width: 512, height: 512, dataUrl: 'data:image/png;base64,Y2FuZA==' };

const T4_US_MAIL: GeneralImageInspectionRect = { x: 546, y: 385, width: 23, height: 12 };
const T4_TAG_1P: GeneralImageInspectionRect = { x: 549, y: 475, width: 12, height: 19 };
const T5_OUTGOING: GeneralImageInspectionRect = { x: 624, y: 313, width: 125, height: 32 };
const T5_US_MAIL: GeneralImageInspectionRect = { x: 664, y: 385, width: 40, height: 51 };

function nativeCropPair(rect: GeneralImageInspectionRect) {
  return [
    { assetId: 'source', role: 'source' as const, width: rect.width, height: rect.height, dataUrl: 'data:image/png;base64,c291cmNl', crop: { ...rect, sourceWidth: 1000, sourceHeight: 1000 } },
    { assetId: 'candidate-1', role: 'candidate' as const, width: rect.width, height: rect.height, dataUrl: 'data:image/png;base64,Y2FuZA==', crop: { ...rect, sourceWidth: 1000, sourceHeight: 1000 } },
  ];
}

function makeQualityContext(crops: readonly GeneralImageInspectionRect[]): GeneralImageQualityReviewContext {
  const views: GeneralImageQualityView[] = [
    { viewId: 'quality-view-0', previewIndex: 0, assetId: 'source', role: 'source', kind: 'individual-full', width: 512, height: 512, sourceRect: { x: 0, y: 0, width: 1000, height: 1000 }, scale: 'downsampled', previewSha256: 'd'.repeat(64) },
    { viewId: 'quality-view-1', previewIndex: 1, assetId: 'candidate-1', role: 'candidate', kind: 'individual-full', width: 512, height: 512, sourceRect: { x: 0, y: 0, width: 1000, height: 1000 }, scale: 'downsampled', previewSha256: 'e'.repeat(64) },
    ...crops.flatMap((rect, index): GeneralImageQualityView[] => [
      { viewId: `quality-view-${2 + index * 2}`, previewIndex: 2 + index * 2, assetId: 'source', role: 'source', kind: 'native-detail', width: rect.width, height: rect.height, sourceRect: rect, scale: 'native', previewSha256: 'd'.repeat(64) },
      { viewId: `quality-view-${3 + index * 2}`, previewIndex: 3 + index * 2, assetId: 'candidate-1', role: 'candidate', kind: 'native-detail', width: rect.width, height: rect.height, sourceRect: rect, scale: 'native', previewSha256: 'e'.repeat(64) },
    ]),
  ];
  return {
    version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,
    taskId: 'overlay-review-task',
    intentEpoch: 0,
    reviewUnitId: 'candidate-1',
    sourceSha256: 'a'.repeat(64),
    candidateSha256: 'b'.repeat(64),
    sourceWidth: 1000,
    sourceHeight: 1000,
    detailAvailability: 'available',
    viewSetDigest: 'c'.repeat(64),
    views,
  };
}

function makeOverlayCriticRequest(options: {
  readonly crops?: readonly GeneralImageInspectionRect[];
  readonly plateRects?: readonly GeneralImageInspectionRect[];
  readonly flatPanelRects?: readonly GeneralImageInspectionRect[];
  readonly fullIsNative?: boolean;
  readonly withQuality?: boolean;
  readonly remainingInspections?: number;
  readonly goal?: string;
} = {}): GeneralImageModelRequest {
  const crops = options.crops ?? [];
  const fullSrc = options.fullIsNative ? { ...fullDownsampledSource, width: 1000, height: 1000 } : fullDownsampledSource;
  const fullCand = options.fullIsNative ? { ...fullDownsampledCand, width: 1000, height: 1000 } : fullDownsampledCand;
  const previews = [fullSrc, fullCand, ...crops.flatMap(nativeCropPair)];
  const qualityEvidence = options.withQuality ? makeQualityContext(crops) : undefined;
  const req: GeneralImageModelRequest = {
    version: GENERAL_IMAGE_PROTOCOL,
    taskId: 'overlay-review-task',
    intentEpoch: 0,
    role: 'critic',
    routingPolicyId: 'policy',
    routing: { route: 'critic', reason: 'critic' },
    maxModelCostMicros: 5_000_000,
    planAllowed: false,
    goal: options.goal ?? OVERLAY_GOAL,
    assets: [source1000],
    journal: [],
    previews,
    feedback: '',
    previousProgram: null,
    shareEvidence: true,
    remainingInspections: options.remainingInspections ?? 2,
    observations: [],
    userDirections: [],
    remainingExperiments: 4,
    imageServicesAllowed: false,
    maxImageCostMicros: 0,
    requirements: [{ id: 'req-1', text: options.goal ?? OVERLAY_GOAL }],
    step: 2,
    ...(qualityEvidence ? { qualityEvidence } : {}),
  };
  if ((options.plateRects && options.plateRects.length > 0) || (options.flatPanelRects && options.flatPanelRects.length > 0)) {
    const bound = bindVerifiedOverlayPlateReview(req, {
      taskId: req.taskId,
      intentEpoch: req.intentEpoch,
      outputId: 'output-1',
      sourceSha256: 'a'.repeat(64),
      candidatePixelDigest: 'b'.repeat(64),
      width: 1000,
      height: 1000,
      evidence: {
        platesRecovered: options.plateRects?.length ?? 0,
        restoreApplied: (options.plateRects?.length ?? 0) > 0,
        hasDropShadow: false,
        plateRects: options.plateRects ?? [],
        ...(options.flatPanelRects ? { flatPanelRects: options.flatPanelRects } : {}),
      },
    }, () => true);
    expect(bound).toBe(true);
  }
  return req;
}

function acceptProposal(findings?: readonly GeneralImageQualityFinding[]) {
  return {
    proposal: {
      kind: 'critique',
      verdict: 'accept',
      uncertainReason: null,
      summary: 'Removed the red CUSTOM lettering while keeping the mailbox labels crisp.',
      issues: [],
      metRequirementIds: ['req-1'],
      unmetRequirementIds: [],
      sourceComparison: {
        revision: 'source-comparison-v2',
        reviewScope: 'individual-item',
        edgeEvidence: 'sufficient',
        requirements: [{
          requirementId: 'req-1',
          sourceObservation: 'Diagonal red CUSTOM text crosses the mailbox and plates.',
          candidateObservation: 'Red CUSTOM text is removed and underlying metal and plates remain clear.',
          result: 'met',
        }],
        preservation: {
          sourceLandmarks: ['U.S. MAIL plate, 1P tag, mailbox doors and locks'],
          candidateDifferences: ['Red overlay text removed cleanly'],
          result: 'preserved',
        },
        ...(findings !== undefined ? { localizedEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: null, findings } } : {}),
      },
    },
  };
}

function plateNonIssueFinding(rect: GeneralImageInspectionRect, viewIds: readonly string[]): GeneralImageQualityFinding {
  return {
    requirementId: 'req-1',
    viewIds,
    bbox: { x: rect.x / 1000, y: rect.y / 1000, width: rect.width / 1000, height: rect.height / 1000 },
    category: 'text-logo',
    sourceObservation: 'Original mailbox plate lettering beneath translucent red overlay.',
    candidateObservation: 'Recovered plate lettering is crisp and legible at 100% resolution.',
    origin: 'intentional-or-valid',
    disposition: 'nonissue',
    severity: 'none',
    confidence: 'high',
    suggestedIntervention: 'none',
  };
}

const asCritique = (proposal: GeneralImageProposal) => {
  if (proposal.kind !== 'critique') throw new Error(`expected critique, got ${proposal.kind}`);
  return proposal;
};

describe('overlay-text critic 100% plate inspection gate', () => {
  it('blocks accept with zero 100% inspections on a downsampled overlay-text task (T4 failure mode)', () => {
    const req = makeOverlayCriticRequest({ crops: [], plateRects: [T4_US_MAIL, T4_TAG_1P], remainingInspections: 2 });
    const contract = prepareGeneralImageModelContract(req);
    expect(contract.turnGuidance).toContain('Overlay-text inspection gate');
    expect(contract.turnGuidance).toContain('x=546');
    expect(contract.turnGuidance).toContain('x=549');
    const turnMeta = JSON.parse(contract.turnMetadata) as Record<string, unknown>;
    expect(turnMeta.overlayPlateReview).toMatchObject({
      platesRecovered: 2,
      restoreApplied: true,
      uncoveredCount: 2,
    });
    expect(() => validateGeneralImageModelProposal(acceptProposal(), req)).toThrow(expect.objectContaining({
      reason: 'invalid-proposal',
    }));

    // When no inspections remain, an uninspected accept projects to uncertain instead of slipping through.
    const noInspections = makeOverlayCriticRequest({ crops: [], plateRects: [T4_US_MAIL, T4_TAG_1P], remainingInspections: 0 });
    expect(asCritique(validateGeneralImageModelProposal(acceptProposal(), noInspections))).toMatchObject({
      verdict: 'uncertain',
      uncertainReason: 'insufficient-evidence',
    });
  });

  it('blocks accept when only one plate area was inspected at 100% and another plate area (U.S. MAIL) was missed (T5 failure mode)', () => {
    // Only OUTGOING MAIL [624..749, 313..345] is covered; U.S. MAIL [664..704, 385..436] is NOT covered.
    const outgoingCrop: GeneralImageInspectionRect = { x: 600, y: 290, width: 170, height: 80 };
    const req = makeOverlayCriticRequest({ crops: [outgoingCrop], plateRects: [T5_OUTGOING, T5_US_MAIL], remainingInspections: 1 });
    const contract = prepareGeneralImageModelContract(req);
    expect(contract.turnGuidance).toContain('x=664');
    expect(contract.turnGuidance).not.toContain('x=624');
    expect(() => validateGeneralImageModelProposal(acceptProposal(), req)).toThrow(expect.objectContaining({
      reason: 'invalid-proposal',
    }));
  });

  it('keeps small print inspectable even when the whole photo is native', () => {
    const req = makeOverlayCriticRequest({ crops: [], fullIsNative: true, plateRects: [T5_US_MAIL], remainingInspections: 1 });
    const contract = prepareGeneralImageModelContract(req);
    expect(contract.turnGuidance).toContain('softened micro-text');
    expect(() => validateGeneralImageModelProposal(acceptProposal(), req)).toThrow(expect.objectContaining({ reason: 'invalid-proposal' }));
  });

  it('requires localized 100% native findings covering every recovered plate when qualityEvidence is negotiated', () => {
    // Wide 512x512 native crop covers both OUTGOING MAIL and U.S. MAIL, as auto-crops do on 1000x1000 photos.
    const wideCrop: GeneralImageInspectionRect = { x: 244, y: 244, width: 512, height: 512 };
    const req = makeOverlayCriticRequest({
      crops: [wideCrop],
      plateRects: [T5_OUTGOING, T5_US_MAIL],
      withQuality: true,
      remainingInspections: 2,
    });
    const contract = prepareGeneralImageModelContract(req);
    expect(contract.turnGuidance).toContain('Overlay-text plate verification');
    expect(contract.turnGuidance).toContain('x=664');

    // Accepting with zero findings is refused so the critic actually inspects and reports on each plate.
    expect(() => validateGeneralImageModelProposal(acceptProposal([]), req)).toThrow(expect.objectContaining({
      reason: 'invalid-proposal',
    }));

    // Accepting while only verifying OUTGOING MAIL and omitting U.S. MAIL is blocked.
    const onlyOutgoing = [plateNonIssueFinding(T5_OUTGOING, ['quality-view-2', 'quality-view-3'])];
    expect(() => validateGeneralImageModelProposal(acceptProposal(onlyOutgoing), req)).toThrow(expect.objectContaining({
      reason: 'invalid-proposal',
    }));

    // Citing only the downsampled full preview (quality-view-0/1) instead of the 100% native pair does not satisfy the 100% check.
    const downsampledOnly = [
      plateNonIssueFinding(T5_OUTGOING, ['quality-view-0', 'quality-view-1']),
      plateNonIssueFinding(T5_US_MAIL, ['quality-view-0', 'quality-view-1']),
    ];
    expect(asCritique(validateGeneralImageModelProposal(acceptProposal(downsampledOnly), req))).toMatchObject({
      verdict: 'uncertain',
      uncertainReason: 'insufficient-evidence',
    });

    // Once every recovered plate is verified via a covering 100% native view pair, accept succeeds.
    const bothVerified = [
      plateNonIssueFinding(T5_OUTGOING, ['quality-view-2', 'quality-view-3']),
      plateNonIssueFinding(T5_US_MAIL, ['quality-view-2', 'quality-view-3']),
    ];
    expect(asCritique(validateGeneralImageModelProposal(acceptProposal(bothVerified), req))).toMatchObject({
      verdict: 'accept',
      metRequirementIds: ['req-1'],
    });
  });

  it('blocks accept on an overlay-text task with zero 100% crops even when no overlayPlateReview is bound, while still allowing revise and inspect', () => {
    const req = makeOverlayCriticRequest({ crops: [], remainingInspections: 2 });
    expect(() => validateGeneralImageModelProposal(acceptProposal(), req)).toThrow(expect.objectContaining({
      reason: 'invalid-proposal',
    }));
    // inspect is always permitted.
    const inspect = validateGeneralImageModelProposal({
      proposal: { kind: 'inspect', views: [{ assetId: 'candidate-1', rect: { x: 500, y: 350, width: 200, height: 200 } }] },
    }, req);
    expect(inspect.kind).toBe('inspect');
    // revise is always permitted.
    const revise = asCritique(validateGeneralImageModelProposal({
      proposal: {
        kind: 'critique',
        verdict: 'revise',
        uncertainReason: null,
        summary: 'Left a faint red outline across the mailbox door.',
        issues: ['Faint red outline remains on door 2.'],
        metRequirementIds: [],
        unmetRequirementIds: ['req-1'],
        sourceComparison: {
          revision: 'source-comparison-v2',
          reviewScope: 'individual-item',
          edgeEvidence: 'sufficient',
          requirements: [{
            requirementId: 'req-1',
            sourceObservation: 'Red text crosses door 2.',
            candidateObservation: 'Faint red outline remains on door 2.',
            result: 'unmet',
          }],
          preservation: {
            sourceLandmarks: ['Mailbox doors'],
            candidateDifferences: ['Red outline remains'],
            result: 'preserved',
          },
        },
      },
    }, req));
    expect(revise.verdict).toBe('revise');
  });

  it('keeps critic instructions and response schema byte-identical with and without overlayPlateReview (prompt-cache stability)', () => {
    const withoutPlates = makeOverlayCriticRequest({ crops: [], remainingInspections: 2 });
    const withPlates = makeOverlayCriticRequest({ crops: [{ x: 244, y: 244, width: 512, height: 512 }], plateRects: [T4_US_MAIL, T4_TAG_1P], flatPanelRects: [{ x: 368, y: 384, width: 160, height: 255 }], remainingInspections: 2 });
    const c1 = prepareGeneralImageModelContract(withoutPlates);
    const c2 = prepareGeneralImageModelContract(withPlates);
    expect(c2.instructions).toBe(c1.instructions);
    expect(c2.metadata).toBe(c1.metadata);
    expect(JSON.stringify(c2.schema)).toBe(JSON.stringify(c1.schema));
  });

  it('requires a 2x zoomed crop of flat panels on 1000 px photos even when fullIsNative is true (T5 door 1P blind spot)', () => {
    const T5_DOOR_1P: GeneralImageInspectionRect = { x: 368, y: 384, width: 160, height: 255 };
    // Even with fullIsNative=true (1000x1000 full preview, no zoomed crop), accept MUST be blocked until a 2x zoomed crop covers the flat panel.
    const fullNativeNoZoom = makeOverlayCriticRequest({
      crops: [],
      plateRects: [T5_OUTGOING, T5_US_MAIL],
      flatPanelRects: [T5_DOOR_1P],
      fullIsNative: true,
      remainingInspections: 2,
    });
    const contract = prepareGeneralImageModelContract(fullNativeNoZoom);
    expect(contract.turnGuidance).toContain('2× zoom');
    expect(contract.turnGuidance).toContain('x=368');
    expect(() => validateGeneralImageModelProposal(acceptProposal(), fullNativeNoZoom)).toThrow(expect.objectContaining({
      reason: 'invalid-proposal',
    }));

    // A wide 512x512 crop on a 1000x1000 photo (> half of 1000) is NOT a 2x zoom and still blocks accept for the flat panel.
    const wideOnly = makeOverlayCriticRequest({
      crops: [{ x: 244, y: 244, width: 512, height: 512 }],
      plateRects: [T5_OUTGOING, T5_US_MAIL],
      flatPanelRects: [T5_DOOR_1P],
      remainingInspections: 2,
    });
    expect(() => validateGeneralImageModelProposal(acceptProposal(), wideOnly)).toThrow(expect.objectContaining({
      reason: 'invalid-proposal',
    }));

    // A tight 2x zoomed crop (<= 500x500 on 1000x1000) covering the flat panel satisfies the flat-panel zoom gate.
    const zoomedDoor1P: GeneralImageInspectionRect = { x: 336, y: 352, width: 224, height: 319 };
    const withZoom = makeOverlayCriticRequest({
      crops: [{ x: 244, y: 244, width: 512, height: 512 }, zoomedDoor1P],
      plateRects: [T5_OUTGOING, T5_US_MAIL],
      flatPanelRects: [T5_DOOR_1P],
      remainingInspections: 2,
    });
    expect(asCritique(validateGeneralImageModelProposal(acceptProposal(), withZoom)).verdict).toBe('accept');

    // When remainingInspections is 0 and no 2x zoomed flat-panel crop is attached, accept projects to uncertain.
    const noInspections = makeOverlayCriticRequest({
      crops: [],
      flatPanelRects: [T5_DOOR_1P],
      fullIsNative: true,
      remainingInspections: 0,
    });
    expect(asCritique(validateGeneralImageModelProposal(acceptProposal(), noInspections))).toMatchObject({
      verdict: 'uncertain',
      uncertainReason: 'insufficient-evidence',
    });
  });
});
