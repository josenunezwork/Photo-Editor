import { describe, expect, it } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createAdjustmentLayer } from '@/model/Layer';
import { cropOutputRect } from '@/tools/cropOutput';
import { perspectiveRequestForCardOrEngine } from '@/ui/automation/agentRun/creative/partner/host/askPerspectiveFaceRoute';
import {
  applyStraightenPreviewTransformV1,
  buildGeometryKeepOperationV1,
  splitCreativeAssignmentGraphV1,
  straightenTipAllowedV1,
} from '@/ui/canvas/agent/creativePartnerGeometryAndDenoise';
import { askSetFrame, cutAskSetFrame } from '@/ui/canvas/agent/partner/askSetFrame';
import { parseCreativeAssignmentGraphV1 } from './assignmentValidation';
import { CREATIVE_ASSIGNMENT_GRAPH_VERSION_V1, CREATIVE_ASSIGNMENT_VERSION_V1, type CreativeAssignmentBriefV1, type CreativeAssignmentGraphV1 } from './assignmentTypes';
import { readStraightenIntentV1 } from './geometryAndNoise';
import { interpretCreativeAssignmentLocallyV1 } from './intentCompiler';
import { describeCreativeAssignmentDraftReplyV1 } from './replyLine';
import { setGeometryOf, withoutIdleSetGeometry } from './setPhotoGeometry';
import { compileSetPhotoOperations } from './setPhotoOperations';
import { readAskSetRequest } from './setRequestCompiler';
import { repairAskSpellingV1 } from './spellingRepair';
import { straightenProposalForCompilerV1, straightenProposalFromAutoLevelV1, withMeasuredStraightenTipV1 } from './straightenTip';

const DIGEST = 'a'.repeat(64);
const SOURCE = {
  documentId: 'doc-1', revision: 1, replacementEpoch: 0, historyEpoch: 0, resourceGeneration: 1, rendererGeneration: 1,
  width: 1200, height: 800, sourceDigest: DIGEST, sourceDigestAlgorithm: 'sha256-native-source-v1' as const, sourceTier: 'S1' as const,
};
const EMPTY_GRAPH: CreativeAssignmentGraphV1 = {
  version: CREATIVE_ASSIGNMENT_GRAPH_VERSION_V1, sourceDigest: DIGEST, operations: [], regions: [], protection: null,
};
const EMPTY_BRIEF: CreativeAssignmentBriefV1 = {
  version: CREATIVE_ASSIGNMENT_VERSION_V1, assignmentId: 'a-1', originalText: '', intentRevision: 1, clauses: [], context: null, involvement: 'collaborate',
};

function interpretWithProposal(text: string, proposal: ReturnType<typeof straightenProposalFromAutoLevelV1>, graph = EMPTY_GRAPH, brief = EMPTY_BRIEF) {
  const raw = interpretCreativeAssignmentLocallyV1({
    attempt: { sessionId: 's-1', assignmentId: 'a-1', intentRevision: 1, workEpoch: 1, attemptId: 't-1', source: SOURCE, parentBranchId: null, origin: 'local' },
    brief: { ...brief, originalText: brief.originalText || text },
    graph, currentDraft: null, scope: { kind: 'whole-photo' }, text,
    straightenProposal: straightenProposalForCompilerV1(proposal),
  });
  return raw.code === 'interpreted' ? withMeasuredStraightenTipV1(raw, proposal) : raw;
}

describe('Ask straighten with vertical tip', () => {
  it('reads leaning buildings, walls, verticals and perspective as auto straighten, without catching lens bend, face-shape or generic fix requests', () => {
    expect(repairAskSpellingV1('make the vertical lines straight').repairs).toEqual([]);
    for (const words of [
      'fix the perspective',
      'the building leans',
      'straighten the walls',
      'straighten the buildings',
      'make the vertical lines straight',
      'make the walls straight',
      'make it straight',
      'the walls are not straight',
      'the walls are leaning',
      'make the walls upright',
      'fix the leaning walls',
      'fix the verticals',
      'straighten it',
    ]) {
      expect(readStraightenIntentV1(words), words).toEqual({ kind: 'auto' });
    }
    for (const words of [
      'the lines are bent',
      'fix the lens distortion',
      'make the page flat',
      'fix the perspective so the front face is rectangular',
      'fix the perspective without cropping',
      'do not straighten it',
      'fix the edges',
      'correct the edges',
      'fix the wall',
      'fix the building',
      'fix the house',
      'fix the doorway',
    ]) {
      expect(readStraightenIntentV1(words), words).toBeNull();
    }
  });

  it('lets Ask auto-level handle single-clause perspective crop requests even in engine-enabled builds', () => {
    for (const words of [
      'fix the perspective',
      'make the vertical lines straight',
      'straighten the leaning walls',
      'make the walls upright',
    ]) {
      expect(perspectiveRequestForCardOrEngine(words), words).toBeNull();
    }
    expect(perspectiveRequestForCardOrEngine('Fix the perspective and keep the whole photo.')).toBe('full-view-choice');
    expect(perspectiveRequestForCardOrEngine('Straighten the verticals without cropping, with transparent padding.')).toBe('full-view');
    expect(perspectiveRequestForCardOrEngine('Correct the perspective and brighten the image.')).toEqual({ kind: 'tone', position: 'post' });
    expect(perspectiveRequestForCardOrEngine('Fix the perspective so the front face is rectangular.')).toBe('unsupported-scope');
  });

  it('keeps saved straighten drafts without tipMillidegrees readable and bounds tipMillidegrees to ±25°', () => {
    const legacy = parseCreativeAssignmentGraphV1({
      ...EMPTY_GRAPH,
      operations: [{ kind: 'straighten', angleMillidegrees: 2400, instanceId: 'op-1', scope: { kind: 'whole-photo' } }],
    });
    expect(legacy?.operations[0]).toEqual({ kind: 'straighten', angleMillidegrees: 2400, instanceId: 'op-1', scope: { kind: 'whole-photo' } });

    const tipped = parseCreativeAssignmentGraphV1({
      ...EMPTY_GRAPH,
      operations: [{ kind: 'straighten', angleMillidegrees: 0, tipMillidegrees: 11000, instanceId: 'op-1', scope: { kind: 'whole-photo' } }],
    });
    expect(tipped?.operations[0]).toMatchObject({ kind: 'straighten', angleMillidegrees: 0, tipMillidegrees: 11000 });

    const outOfRange = parseCreativeAssignmentGraphV1({
      ...EMPTY_GRAPH,
      operations: [{ kind: 'straighten', angleMillidegrees: 0, tipMillidegrees: 26000, instanceId: 'op-1', scope: { kind: 'whole-photo' } }],
    });
    expect(outOfRange).toBeNull();
  });

  it('carries tip for pure-tip and turn+tip drafts, leaves turn-only drafts untouched, and gates tip through canTip', () => {
    const toTenths = (rad: number) => Math.round((rad * 1800) / Math.PI) || 0;

    // Turn-only photo gets only a turn.
    const turnOnly = straightenProposalFromAutoLevelV1({ angle: 2.4 * Math.PI / 180, tip: 0 }, toTenths, () => true);
    expect(turnOnly).toEqual({ confident: true, angleMillidegrees: 2400 });
    const turned = interpretWithProposal('straighten it', turnOnly);
    expect(turned.code).toBe('interpreted');
    if (turned.code === 'interpreted') {
      expect(turned.graph.operations[0]).toMatchObject({ kind: 'straighten', angleMillidegrees: 2400 });
      expect('tipMillidegrees' in turned.graph.operations[0]!).toBe(false);
      expect(describeCreativeAssignmentDraftReplyV1({ text: 'straighten it', before: EMPTY_GRAPH, after: turned.graph })?.text).toBe('Straightened, +2.4°');
    }

    // Pure-tip photo drafts tipMillidegrees and names it in the reply.
    const pureTip = straightenProposalFromAutoLevelV1({ angle: 0, tip: 8 * Math.PI / 180 }, toTenths, () => true);
    expect(pureTip).toEqual({ confident: true, angleMillidegrees: 0, tipMillidegrees: 8000 });
    const tipped = interpretWithProposal('the building leans', pureTip);
    expect(tipped.code).toBe('interpreted');
    if (tipped.code === 'interpreted') {
      expect(tipped.graph.operations[0]).toMatchObject({ kind: 'straighten', angleMillidegrees: 0, tipMillidegrees: 8000 });
      expect(splitCreativeAssignmentGraphV1(tipped.graph).straighten).toEqual({ kind: 'straighten', angleMillidegrees: 0, tipMillidegrees: 8000 });
      expect(describeCreativeAssignmentDraftReplyV1({ text: 'the building leans', before: EMPTY_GRAPH, after: tipped.graph })?.text).toBe('Set leaning lines upright, +8°');
    }

    // Turn + tip carries both and names both.
    const both = straightenProposalFromAutoLevelV1({ angle: -2.5 * Math.PI / 180, tip: 11 * Math.PI / 180 }, toTenths, () => true);
    const combined = interpretWithProposal('straighten it', both);
    expect(combined.code).toBe('interpreted');
    if (combined.code === 'interpreted') {
      expect(combined.graph.operations[0]).toMatchObject({ kind: 'straighten', angleMillidegrees: -2500, tipMillidegrees: 11000 });
      expect(describeCreativeAssignmentDraftReplyV1({ text: 'straighten it', before: EMPTY_GRAPH, after: combined.graph })?.text)
        .toBe('Straightened, −2.5°, and set leaning lines upright (+11°)');
    }

    // When canTip refuses on a pure-tip photo, it reports not sure rather than already level; turn+tip keeps only turn.
    expect(straightenProposalFromAutoLevelV1({ angle: 0, tip: 8 * Math.PI / 180 }, toTenths, () => false)).toEqual({ confident: false });
    expect(straightenProposalFromAutoLevelV1({ angle: 3 * Math.PI / 180, tip: 8 * Math.PI / 180 }, toTenths, () => false))
      .toEqual({ confident: true, angleMillidegrees: 3000 });
  });

  it('hands tip to Keep crop and preview after canApplyCropTip, matching Crop Auto, and refuses tips past the horizon', () => {
    const doc = createBlankDocument(1200, 800, 'Building');
    const straighten = { kind: 'straighten' as const, angleMillidegrees: -2500, tipMillidegrees: 11000 };
    const angle = (-2500 * Math.PI) / 180_000;
    const tip = (11000 * Math.PI) / 180_000;
    const expectedRect = cropOutputRect({ x: 0, y: 0, w: 1200, h: 800 }, doc, angle, true, tip);

    const keepOp = buildGeometryKeepOperationV1(doc, null, straighten);
    expect(keepOp).toMatchObject({ kind: 'crop', x: expectedRect.x, y: expectedRect.y, width: expectedRect.w, height: expectedRect.h });
    expect(keepOp.angle).toBeCloseTo(angle, 6);
    expect(keepOp.tip).toBeCloseTo(tip, 6);

    const preview = applyStraightenPreviewTransformV1(doc, { kind: 'straighten', angleMillidegrees: 0, tipMillidegrees: 8000 }, false);
    expect(preview.layers[0]?.type === 'raster' && preview.layers[0].quad).toBeTruthy();

    // Masked adjustment layer blocks tip through canApplyCropTip.
    const maskedDoc = {
      ...doc,
      layers: [...doc.layers, { ...createAdjustmentLayer({ name: 'Mask', width: 1200, height: 800, effects: [] }), hasMask: true }],
    };
    expect(straightenTipAllowedV1(maskedDoc, straighten)).toBe(false);
    const maskedKeep = buildGeometryKeepOperationV1(maskedDoc, null, straighten);
    expect(maskedKeep.tip).toBeUndefined();
    expect(maskedKeep.angle).toBeCloseTo(angle, 6);

    // Previously cropped oversized layer: -10° fits in front of the horizon, -20° crosses it and is refused.
    const baseDoc = createBlankDocument(1000, 1000, 'Cropped');
    const horizonDoc = {
      ...baseDoc,
      layers: baseDoc.layers.map(layer => layer.type === 'raster'
        ? { ...layer, size: { w: 3000, h: 3000 }, offset: { x: -1000, y: -2000 } }
        : layer),
    };
    expect(straightenTipAllowedV1(horizonDoc, { kind: 'straighten', angleMillidegrees: 0, tipMillidegrees: -10000 })).toBe(true);
    expect(straightenTipAllowedV1(horizonDoc, { kind: 'straighten', angleMillidegrees: 0, tipMillidegrees: -20000 })).toBe(false);
  });

  it('carries pure-tip straighten through the set geometry and preview frame path', () => {
    const size = { width: 120, height: 80 };
    const intent = readAskSetRequest('straighten the walls', { hasOpenDocument: false, availableSetCount: 4 })!;
    expect(intent).toMatchObject({ engineStepWords: null });
    const ops = compileSetPhotoOperations({
      intent, size, statistics: null,
      geometry: { subjectBounds: null, straighten: { confident: true, angleMillidegrees: 0, tipMillidegrees: 10000 } },
    });
    expect(ops).toEqual([{ kind: 'straighten', angleMillidegrees: 0, tipMillidegrees: 10000 }]);
    expect(setGeometryOf(ops).straighten).toEqual(ops[0]);
    expect(withoutIdleSetGeometry(ops, size)).toBe(ops);

    const frame = askSetFrame(size, ops);
    expect(frame).not.toBeNull();
    expect(frame!.tip).toBeCloseTo((10000 * Math.PI) / 180_000, 6);
    const rgba = new Uint8Array(size.width * size.height * 4);
    for (let y = 0; y < size.height; y += 1) {
      for (let x = 0; x < size.width; x += 1) {
        const p = (y * size.width + x) * 4;
        rgba[p] = x * 2;
        rgba[p + 1] = y * 3;
        rgba[p + 2] = 128;
        rgba[p + 3] = 255;
      }
    }
    const cut = cutAskSetFrame(rgba, size, frame!);
    expect(cut.width).toBe(frame!.width);
    expect(cut.height).toBe(frame!.height);
    expect(cut.data[0]).not.toBe(rgba[(frame!.y * size.width + frame!.x) * 4]);
  });
});
