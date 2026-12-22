import { createHash } from 'node:crypto';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityReviewContext, type GeneralImageQualityFinding, type GeneralImageQualityEvidence } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { validateGeneralImageQualityEvidence } from '@/lib/automation/generalImage/qualityEvidenceProtocol';
import type { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import { bindVerifiedPartialApplicationReview, type RegisteredOutputPartialApplication } from './workingInputReview';
import { nativeAdjustmentProposalAllowed } from './nativeAdjustmentPlanner';
import { isRecord } from '@/lib/guards';
import { createGeneralImageSupportSetFixture } from '@/test/generalImageSupportSetFixture';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { generalImageMethodMetadata, digestGeneralImageMethodDefinition, parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA, GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import {
  createGeneralImagePreview,
  createGeneralImagePreviewCrop,
  encodeGeneralImagePixels,
  renderGeneralImagePreviewFromBytes,
} from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GOAL_COVERAGE_HINT, PARTIAL_DECLINE_HINT, prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';
import { modelMetadata, modelMetadataText, modelText } from './modelContractTestView';
import type {
  GeneralImageLayerProgramContext,
  LayerProgramWireScene,
} from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_SCENE_OVERLAY_ASSET_ID } from '@/lib/automation/generalImage/layerProgramOverlay';
import { GENERAL_IMAGE_OPERATION_PREVIEW_EDGE } from '@/lib/automation/generalImage/operationRegistry';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { resolveAgySessionKey } from './agyCliProvider';
import { projectAgyRequest } from './agyCliProtocol';

const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner', routingPolicyId: 'policy', routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 5_000_000, planAllowed: true, goal: 'replace the old logo',
  assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }], journal: [], previews: [],
  feedback: '', shareEvidence: false, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8, imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Replace the old logo.', status: 'open' }], step: 1,
};

const experiment = { proposal: { kind: 'experiment', program: 'def edit(images, context): return {}', explanation: 'Measure.', targetRegionId: null, requirementIds: null } };

describe('provider-neutral admitted model contract', () => {
  it('offers the editable reference look without receiving reference bytes', () => {
    const reference = { id: 'reference-1', name: 'Studio reference', role: 'reference' as const, width: 1, height: 1 };
    const attached: GeneralImageModelRequest = {
      ...request, routingPolicyId: 'a'.repeat(64), goal: 'Match the attached studio lighting.',
      assets: [...request.assets, reference],
      layerProgram: { mode: 'plan', refusedRungs: [], scene: {
        native: { width: 1, height: 1 }, working: { width: 1, height: 1 }, backdrop: 'plain', subject: null,
        tilt: null, corners: [], logoReference: true, toneReference: true, upscale: false,
        parts: [{ id: 'whole-photo', kind: 'backdrop', label: 'Whole photo', reliable: true,
          box: { left: 0, top: 0, right: 10000, bottom: 10000 } }],
      } },
    };
    expect(parseGeneralImageModelRequest(attached)).not.toBeNull();
    expect(parseGeneralImageModelRequest({ ...attached, assets: request.assets })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...attached, assets: [...attached.assets, { ...reference, id: 'reference-2' }] })).toBeNull();
    const prepared = prepareGeneralImageModelContract(attached, true);
    expect(prepared.previews).toEqual([]);
    const match = prepareGeneralImageModelContract({ ...attached, goal: 'Make this look like the attached photo.' }, true);
    const logo = prepareGeneralImageModelContract({ ...attached, goal: 'Replace the old logo with the attached artwork.' }, true);
    const protectGuidance = ` ${COPY.protectNounGuidance}`;
    expect(logo.instructions.endsWith(protectGuidance)).toBe(true);
    // tl5-vocabtraps: the logo copy pairs box:null with contain only, since corner-inset takes no box.
    // tl4-surfacestats cut "in one turn" and "(no GoalSpec or checklists)" from the plan copy to pay for the surface-facts hint.
    // q4-reframepad: the crop hint pads with the backdrop when the whole subject must stay, instead of refusing by default.
    // ag-partialdecline added PARTIAL_DECLINE_HINT to the plan copy; without it the copy is unchanged.
    // cx-mb-eng-dropped added GOAL_COVERAGE_HINT right after it, the same way.
    // cx-mb-textoverlay: the local-removal hint names the overlay-strokes query for lettering printed over a product.
    expect(logo.instructions).toContain(PARTIAL_DECLINE_HINT);
    expect(createHash('sha256').update(logo.instructions.slice(0, -protectGuidance.length).replace(PARTIAL_DECLINE_HINT + GOAL_COVERAGE_HINT, '')).digest('hex'))
      .toBe('60d6e57c35d665c66c3c482ae537b9e6f47c384ad692512884ed3939294fc041');
    // tl10-defshoist: plan turns share part refs, rects and rgb under $defs; the schema accepts the same values.
    // tl10-offertrim: blend left the patch layer schema.
    // tl11-personselgate: this scene has no hasUserMask, so the person-selection query left the query menu.
    // ag-partialdecline: the plan's optional `declined` list is pinned in layerProgramDeclined.test.ts; without it the schema is unchanged.
    const declinedSchema = JSON.stringify({ declined: (match.schema as { properties: { proposal: { anyOf: { properties: Record<string, unknown> }[] } } })
      .properties.proposal.anyOf[0]!.properties.declined });
    // cx-mb-eng-dropped: the optional `coverage` list sits beside it, +217 B.
    const coverageSchema = JSON.stringify({ coverage: (match.schema as { properties: { proposal: { anyOf: { properties: Record<string, unknown> }[] } } })
      .properties.proposal.anyOf[0]!.properties.coverage });
    const withoutDeclined = JSON.stringify(match.schema).replace(`,${declinedSchema.slice(1, -1)}`, '').replace(`,${coverageSchema.slice(1, -1)}`, '');
    expect(withoutDeclined.length).toBe(JSON.stringify(match.schema).length - declinedSchema.length - coverageSchema.length + 2);
    // ag-mirrorplan: both frame reframes gained the optional mirror and keepReadable keys, pinned in
    // layerProgramContract.mirrorPlan.test.ts; without them the schema is unchanged.
    // cx-mb-textoverlay: the plan schema gained the overlay-strokes query variant.
    let mirrorFrames = 0;
    const withoutMirror = JSON.stringify(JSON.parse(withoutDeclined, (_key, value: unknown) => {
      if (!value || typeof value !== 'object' || !('mirror' in value) || !('keepReadable' in value)) return value;
      mirrorFrames += 1;
      const { mirror: _mirror, keepReadable: _keepReadable, ...frame } = value;
      return frame;
    }));
    expect(mirrorFrames).toBe(2);
    expect(createHash('sha256').update(withoutMirror).digest('hex')).toBe('94ef1ec82327721fd4c77d4a543a90f056ecdc63888deb4148be867b24a617b8');
    // repair-compression and repair-glare left the schema (no compression or glare wording), as they had already left the menu.
    // tl2-harmonizewire: adjust-tone-colour left the patch menu (adjust nodes keep it editable), -582 B.
    // tl5-vocabtraps: capability-mask left the query menu (-182 B) and corner-inset became its own logo variant (+148 B).
    // tl10-defshoist: shared part refs, rects and rgb, -2847 B.
    // tl10-offertrim (2026-12-08): blend left the patch layer schema, -347 B.
    // tl11-personselgate (2026-12-08): person-selection left the unmarked query menu, -177 B.
    // ag-partialdecline (2026-12-11): the plan's optional declined list, +332 B.
    // ag-mirrorplan (2026-12-11): mirror and keepReadable on the two frame reframes, +392 B each.
    // cx-mb-textoverlay (2026-12-18): the overlay-strokes query variant, +172 B.
    expect(Buffer.byteLength(JSON.stringify(match.schema))).toBe(8654 + 332 + 2 * 392 + 172 + 217);
    expect(match.instructions).toContain('artwork to place or a look or framing to match');
    expect(match.instructions).not.toContain('Place it with a patch whose source is {asset:"logo"}');
    const preserve = prepareGeneralImageModelContract({ ...attached, goal: 'Match the attached photo. Do not replace the old logo.' }, true);
    expect(preserve.instructions).toBe(match.instructions);
    expect(logo.instructions).toContain('The person attached the artwork to place (scene.logoReference)');
    expect(logo.instructions).toContain('Place it with a patch whose source is {asset:"logo"}');
    expect(JSON.stringify(match.schema)).toBe(JSON.stringify(logo.schema));
    expect(JSON.parse(prepared.metadata)).toHaveProperty(['operations', 'match-reference-look']);
    const reply = { kind: 'layer-program-plan', queries: [], pre: [
      { id: 'tone', kind: 'patch', where: { part: 'whole-photo' }, source: { op: 'match-reference-look', params: {} }, detail: 'none' },
    ], reframe: null, post: [], intent: [{ id: 'i', layerId: 'tone', say: 'Match the studio lighting.' }], summary: 'Match the lighting.' };
    expect(validateGeneralImageModelProposal({ proposal: reply }, attached)).toMatchObject({ kind: 'layer-program-plan' });
    const backdropOnly = (value: unknown) => ({ ...reply, pre: [{ ...reply.pre[0],
      source: { op: 'match-reference-look', params: { backdropOnly: value } } }] });
    expect(validateGeneralImageModelProposal({ proposal: backdropOnly(true) }, attached)).toMatchObject({
      pre: [{ source: { op: 'match-reference-look', params: { backdropOnly: true } } }],
    });
    expect(() => validateGeneralImageModelProposal({ proposal: backdropOnly('true') }, attached))
      .toThrow(expect.objectContaining({ reason: 'invalid-proposal' }));
  });

  it('admits branch confidence only with paired native crops and a clean individual verdict', async () => {
    const pixels = encodeGeneralImagePixels(2, 1, Uint8Array.from([20, 40, 80, 255, 30, 40, 90, 255]))!;
    const rect = { x: 0, y: 0, width: 1, height: 1 };
    const previews = await Promise.all([
      createGeneralImagePreview(pixels, 'source', 'source'),
      createGeneralImagePreview(pixels, 'candidate-1', 'candidate'),
      createGeneralImagePreviewCrop(pixels, 'source', 'source', rect),
      createGeneralImagePreviewCrop(pixels, 'candidate-1', 'candidate', rect),
    ]);
    const branch: GeneralImageModelRequest = {
      ...request, role: 'critic', routing: { route: 'critic', reason: 'critic' }, routingPolicyId: 'd'.repeat(64), planAllowed: false,
      shareEvidence: true, remainingInspections: 0, branchInspectionPairs: 1,
      assets: [{ id: 'source', role: 'source', name: 'Source', width: 2, height: 1 }], previews,
      requirements: [{ id: 'req-1', text: 'Replace the old logo.' }],
    };
    const check = { confidence: 'high', cropObservations: ['The old lettering is gone and the face remains smooth.'] };
    const comparison = {
      revision: 'source-comparison-v2', reviewScope: 'individual-item', edgeEvidence: 'sufficient',
      requirements: [{ requirementId: 'req-1', sourceObservation: 'Old text.', candidateObservation: 'Smooth panel.', result: 'met' }],
      preservation: { sourceLandmarks: ['Panel frame'], candidateDifferences: ['Only the lettering changed'], result: 'preserved' },
    };
    const proposal = { kind: 'critique', verdict: 'accept', summary: 'Ready.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [], sourceComparison: comparison, branchCheck: check };
    expect(parseGeneralImageModelRequest(branch)).toMatchObject({ branchInspectionPairs: 1 });
    expect(parseGeneralImageModelRequest({ ...branch, previews: previews.slice(0, 3) })).toBeNull();
    expect(validateGeneralImageModelProposal({ proposal }, branch)).toMatchObject({ kind: 'critique', verdict: 'accept', branchCheck: check });
    expect(validateGeneralImageModelProposal({ proposal: { ...proposal, sourceComparison: { ...comparison, reviewScope: 'sheet-triage' } } }, branch)).toMatchObject({ branchCheck: { confidence: 'low' } });
    expect(() => validateGeneralImageModelProposal({ proposal }, { ...branch, branchInspectionPairs: undefined })).toThrow();
  });

  it('admits V5 creation only with exact capability, source-only sharing and fresh worst-case capacity', async () => {
    const { version, capability } = await createGeneralImageSupportSetFixture();
    const ready = { ...request, shareEvidence: true, methodSupportSet: capability, remainingRegionOperations: 8, routing: { route: 'repair' as const, reason: 'method-development' as const } };
    const create = { proposal: { kind: 'method-create', definition: version.definition, invocation: { parameters: [], referenceBindings: [] }, parentDigest: null, requirementIds: ['req-1'] } };
    expect(validateGeneralImageModelProposal(create, ready).kind).toBe('method-create');
    expect(JSON.stringify(prepareGeneralImageModelContract(ready).schema)).toContain('general-image-method-v5');
    expect(modelMetadata(prepareGeneralImageModelContract(ready)).methodSupportSet).toEqual(capability);
    for (const changes of [{ methodSupportSet: undefined }, { remainingRegionOperations: 0 }, { remainingRegionOperations: 1 }, { shareEvidence: false }, { assets: [...request.assets, { id: 'reference', name: 'reference', role: 'reference' as const, width: 1, height: 1 }] }]) expect(() => validateGeneralImageModelProposal(create, { ...ready, ...changes })).toThrow();
    const critic = prepareGeneralImageModelContract({ ...ready, role: 'critic' });
    expect(modelMetadata(critic)).not.toHaveProperty('methodSupportSet');
    expect(JSON.stringify(critic.schema)).not.toContain('general-image-method-v5');
  });
  it('keeps an existing V5 method-use grammatical at zero operations for a private memo check', async () => {
    const { version, capability } = await createGeneralImageSupportSetFixture();
    const ready = { ...request, shareEvidence: true, methodSupportSet: capability, remainingRegionOperations: 0, methods: [generalImageMethodMetadata(version)] };
    const use = { proposal: { kind: 'method-use', methodId: version.methodId, contentDigest: version.contentDigest, invocation: { parameters: [], referenceBindings: [] }, requirementIds: ['req-1'] } };
    expect(validateGeneralImageModelProposal(use, ready).kind).toBe('method-use');
    expect(() => validateGeneralImageModelProposal({ proposal: { ...use.proposal, invocation: { ...use.proposal.invocation, targetRegionId: 'old-handle' } } }, ready)).toThrow();
    expect(() => validateGeneralImageModelProposal(use, { ...ready, methodSupportSet: undefined })).toThrow();
  });

  it('offers only the closed CURRENT meaning when working input is admitted and keeps local review provenance private', () => {
    const working = { ...request, shareEvidence: true, imageServicesAllowed: true, imageService: { provider: 'service', model: 'image', maxCostMicrosPerCall: 10, executionRevision: 'fixed' }, workingInput: { version: 'general-image-working-input-v1' as const, ready: true } };
    const contract = prepareGeneralImageModelContract(working);
    expect(modelMetadata(contract).imageEditInput).toEqual({ sourceAssetId: 'CURRENT', meaning: 'host-resolved accepted working result', usesOriginalTaskMask: true });
    expect(modelText(contract)).toContain('The trusted host chooses the actual current accepted pixels');
    const proposal = { proposal: { kind: 'image-edit', prompt: 'Add the second edit while keeping the first', sourceAssetId: 'CURRENT', maskAssetId: null, explanation: 'Continue the accepted result', targetRegionId: null, requirementIds: null } };
    expect(validateGeneralImageModelProposal(proposal, working)).toMatchObject({ kind: 'image-edit', sourceAssetId: 'CURRENT' });
    for (const changed of [{ ...working, workingInput: undefined }, { ...working, shareEvidence: false }, { ...working, assets: [...working.assets, { id: 'ref', name: 'ref', role: 'reference' as const, width: 1, height: 1 }] }]) expect(() => validateGeneralImageModelProposal(proposal, changed)).toThrow();
    expect(() => validateGeneralImageModelProposal({ proposal: { ...proposal.proposal, sourceAssetId: 'candidate-123' } }, working)).toThrow();
    expect(() => validateGeneralImageModelProposal({ proposal: { ...proposal.proposal, targetRegionId: 'original-sam' } }, working)).toThrow();
    const critic = prepareGeneralImageModelContract({ ...working, role: 'critic', workingReview: { outputId: 'private-output', scopeDigest: 'a'.repeat(64), candidate: { width: 1, height: 1, rgbaBase64: 'cHJpdmF0ZQ==' } } });
    expect(modelMetadataText(critic)).not.toContain('private-output'); expect(modelMetadataText(critic)).not.toContain('cHJpdmF0ZQ==');
    expect(modelMetadata(critic)).not.toHaveProperty('imageEditInput');
  });

  it('keeps preview bytes separate and omits them entirely without sharing', () => {
    const previews = [{ assetId: 'source', role: 'source' as const, dataUrl: 'data:image/png;base64,cHJldmlldw==', width: 1, height: 1 }];
    const hidden = prepareGeneralImageModelContract({ ...request, previews });
    expect(hidden.previews).toEqual([]);
    expect(JSON.stringify(hidden)).not.toContain(previews[0]!.dataUrl);
    const shared = prepareGeneralImageModelContract({ ...request, shareEvidence: true, previews });
    expect(shared.previews[0]?.dataUrl).toBe(previews[0]!.dataUrl);
    expect(modelMetadataText(shared)).not.toContain(previews[0]!.dataUrl);
    expect(shared).not.toHaveProperty('input');
    expect(shared).not.toHaveProperty('text');
  });

  it('projects only selected structural learning and withholds learning entirely from critics', () => {
    const method = { methodId: 'method-1', contentDigest: 'a'.repeat(64), version: 1, name: 'Tone', purpose: 'Adjust tone', appliesWhen: 'Tone requested', excludes: '', parameters: [], referenceSlots: [], artifactKind: 'python' as const };
    const observation = { methodId: method.methodId, contentDigest: method.contentDigest, outcome: 'failed-here' as const, reason: 'critic-rejected' as const, conditions: { artifactKind: 'python' as const, referenceCount: 0, targetMode: 'whole-image' as const, protectedArea: true }, reviewBasis: 'expert' as const };
    const planner = prepareGeneralImageModelContract({ ...request, methods: [method], methodLearning: [observation] });
    expect(modelMetadata(planner).methodLearning).toEqual([observation]);
    expect(modelText(planner)).toContain('advisory host-derived structural observations');
    const critic = prepareGeneralImageModelContract({ ...request, role: 'critic', methods: [method], methodLearning: [observation] });
    expect(modelMetadata(critic)).not.toHaveProperty('methodLearning');
    const poisoned = prepareGeneralImageModelContract({ ...request, methods: [method], methodLearning: [{ ...observation, summary: 'private summary', sourceDigest: 'private pixel digest' } as typeof observation] });
    expect(modelMetadata(poisoned).methodLearning).toEqual([]);
    expect(modelMetadataText(poisoned)).not.toContain('private');
  });

  it('projects critic context without planner history or programs', () => {
    const contract = prepareGeneralImageModelContract({ ...request, role: 'critic', shareEvidence: true, feedback: 'private feedback', previousProgram: 'private program' });
    const metadata = modelMetadata(contract);
    expect(metadata.journal).toEqual([]);
    expect(metadata.observations).toEqual([]);
    expect(metadata.previousProgram).toBeNull();
    expect(modelMetadataText(contract)).not.toContain('private');
    expect(metadata).not.toHaveProperty('methods');
    expect(metadata.requirements).toEqual([{ id: 'req-1', text: 'Replace the old logo.' }]);
  });

  it('normalizes nullable target regions and preserves role admission', () => {
    expect(validateGeneralImageModelProposal(experiment, request)).not.toHaveProperty('targetRegionId');
    expect(() => validateGeneralImageModelProposal(experiment, { ...request, role: 'critic' })).toThrow(expect.objectContaining({ reason: 'wrong-role' }));
  });

  it('enforces required-plan and closed inspection admission after parsing', () => {
    expect(() => validateGeneralImageModelProposal(experiment, { ...request, planRequired: true })).toThrow(expect.objectContaining({ reason: 'invalid-proposal' }));
    expect(() => validateGeneralImageModelProposal({ proposal: { kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 1, height: 1 } }] } }, request)).toThrow(expect.objectContaining({ reason: 'invalid-proposal' }));
  });

  it('shares only planner preparation capability metadata and preserves independent critic privacy', () => {
    const methodRegionPreparation = { version: GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA, ready: true, executionRevision: GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION, models: [{ modelId: 'sam3', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam3-native-v1' }] };
    const planner = prepareGeneralImageModelContract({ ...request, methodRegionPreparation });
    expect(modelMetadata(planner).methodRegionPreparation).toEqual(methodRegionPreparation);
    const critic = prepareGeneralImageModelContract({ ...request, role: 'critic', methodRegionPreparation });
    expect(modelMetadata(critic)).not.toHaveProperty('methodRegionPreparation');
    expect(modelText(critic)).not.toContain('general-image-method-v3');
    expect(modelText(planner)).toContain('The host performs fresh preparation');
    expect(modelText(planner)).toContain('never permission to use the whole image');
    expect(modelText(planner)).toContain('ordinary one-off edits retain their existing fast path');
  });

  it('omits detailed V3 guidance without a valid ready capability while retaining generic method choices', () => {
    const baseline = prepareGeneralImageModelContract(request);
    for (const methodRegionPreparation of [undefined, { version: GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA, ready: false, executionRevision: GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION, models: [] }, { version: GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA, ready: true, executionRevision: GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION, models: [] }]) {
      const contract = prepareGeneralImageModelContract({ ...request, methodRegionPreparation });
      expect(modelText(contract)).not.toContain('For repeatable object selection,');
      expect(modelText(contract)).toContain('Use method-request to ask for new method development');
      expect(contract.schema).toEqual(baseline.schema);
    }
  });

  it('retains ready V3 reuse guidance when creating another method version is unavailable', async () => {
    const model = { modelId: 'sam3', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam3-native-v1' };
    const capability = { version: GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA, ready: true, executionRevision: GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION, models: [model] };
    const definition = { schema: 'general-image-method-v3', name: 'Object tone', purpose: 'Adjust a localized object', appliesWhen: 'One object can be located', excludes: '', guidance: 'Retain source details', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' }, regionPreparation: { kind: 'sam-text', model, queryParts: [{ kind: 'literal', text: 'object' }], matches: 'exactly-one', target: 'inside' } } satisfies GeneralImageMethodDefinition;
    const version = parseStoredGeneralImageMethodVersion({ methodId: 'object-tone', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'test', route: 'repair' } });
    expect(version).not.toBeNull();
    const reuse = { ...request, shareEvidence: true, methodRegionPreparation: capability, methods: [generalImageMethodMetadata(version!)], loadedMethod: version!, remainingMethodCreations: 0 };
    const contract = prepareGeneralImageModelContract(reuse);
    expect(modelText(contract)).toContain('For repeatable object selection,');
    expect(modelText(contract)).toContain('The host performs fresh preparation');
    expect(JSON.stringify(contract.schema)).not.toContain('method-create');
    expect(validateGeneralImageModelProposal({ proposal: { kind: 'method-use', methodId: version!.methodId, contentDigest: version!.contentDigest, invocation: { parameters: [], referenceBindings: [] }, requirementIds: ['req-1'] } }, reuse)).toMatchObject({ kind: 'method-use' });
    expect(modelText(prepareGeneralImageModelContract({ ...reuse, role: 'critic' }))).not.toContain('For repeatable object selection,');
  });

  it('offers V3 authoring only for an advertised valid ready preparation capability', () => {
    const capability = { version: GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA, ready: true, executionRevision: GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION, models: [{ modelId: 'sam3', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam3-native-v1' }] };
    const repair = { ...request, routing: { route: 'repair' as const, reason: 'execution-failure' as const } };
    const schema = (changes: Partial<GeneralImageModelRequest>) => JSON.stringify(prepareGeneralImageModelContract({ ...repair, ...changes }).schema);
    expect(schema({ methodRegionPreparation: capability })).toContain('general-image-method-v3');
    for (const changes of [
      {}, { methodRegionPreparation: { ...capability, ready: false } },
      { methodRegionPreparation: { ...capability, models: [] } },
      { methodRegionPreparation: capability, remainingRegionOperations: 0 },
      { methodRegionPreparation: capability, role: 'critic' as const },
    ]) expect(schema(changes)).not.toContain('general-image-method-v3');
  });

  it('retains mask-completeness guidance independently of transport', () => {
    expect(modelText(prepareGeneralImageModelContract(request))).toContain('Semantic-class membership does not establish edit support');
    expect(modelText(prepareGeneralImageModelContract({ ...request, role: 'critic' }))).toContain('Exact outside-mask preservation also does not establish mask completeness');
  });
  it('offers bounded editable color balance for neutral recoloring without promising a target match', () => {
    const planner = prepareGeneralImageModelContract(request);
    const tuple = { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number', minimum: -1, maximum: 1 } };
    const colorBalance = expect.objectContaining({
      additionalProperties: false,
      properties: expect.objectContaining({
        kind: { type: 'string', enum: ['masked-adjustment'] }, adjustment: { type: 'string', enum: ['color-balance'] },
        values: { type: 'object', additionalProperties: false, properties: { cyanRed: expect.objectContaining(tuple), magentaGreen: expect.objectContaining(tuple), yellowBlue: expect.objectContaining(tuple), preserveLuminosity: { type: 'boolean', enum: [true] } }, required: ['cyanRed', 'magentaGreen', 'yellowBlue', 'preserveLuminosity'] },
      }),
    });
    expect(planner.schema).toMatchObject({ properties: { proposal: { anyOf: expect.arrayContaining([
      expect.objectContaining({ properties: expect.objectContaining({ kind: { type: 'string', enum: ['compose'] }, plan: { anyOf: expect.arrayContaining([colorBalance]) } }) }),
    ]) } } });
    expect(modelText(planner)).toContain('neutral or gray object that hue rotation cannot color well');
    expect(modelText(planner)).toContain('rather than matching a target color');
    expect(modelText(planner)).toContain('inspect the actual result');
    expect(modelText(prepareGeneralImageModelContract({ ...request, role: 'critic' }))).not.toContain('Saved native color-balance methods');
    const plan = { kind: 'masked-adjustment', regionId: 'region-1', adjustment: 'color-balance', values: { cyanRed: [0.5, 0.5, 0.5], magentaGreen: [0, 0, 0], yellowBlue: [0, 0, 0], preserveLuminosity: true }, name: 'Tint' };
    expect(validateGeneralImageModelProposal({ proposal: { kind: 'compose', plan, explanation: 'Tint the neutral object.', requirementIds: null } }, request)).toMatchObject({ kind: 'compose', plan });
    expect(() => validateGeneralImageModelProposal({ proposal: { kind: 'compose', plan: { ...plan, values: { ...plan.values, preserveLuminosity: false } }, explanation: 'Tint.', requirementIds: null } }, request)).toThrow();
    const repair = prepareGeneralImageModelContract({ ...request, routing: { route: 'repair', reason: 'execution-failure' } });
    expect(repair.schema).toMatchObject({ properties: { proposal: { anyOf: expect.arrayContaining([
      expect.objectContaining({ properties: expect.objectContaining({ kind: { type: 'string', enum: ['method-create'] }, definition: { anyOf: expect.arrayContaining([
        expect.objectContaining({ properties: expect.objectContaining({ schema: { type: 'string', enum: ['general-image-method-v1'] }, artifact: { anyOf: expect.arrayContaining([
          expect.objectContaining({ properties: expect.objectContaining({ kind: { type: 'string', enum: ['composition'] }, plan: { anyOf: [colorBalance] }, bindings: { type: 'array', maxItems: 1, items: { type: 'object', additionalProperties: false, properties: { field: { type: 'string', enum: ['name'] }, parameter: expect.any(Object) }, required: ['field', 'parameter'] } } }) }),
        ]) } }) }),
      ]) } }) }),
    ]) } } });
  });

});


describe('prepared-reference method provider admission', () => {
  const capability = { version: 'general-image-method-prepared-reference-v1' as const, executionRevision: 'sam-source-reference-preparation-v1' as const, ready: true, models: [{ modelId: 'sam3', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam3-native-v1' }] };
  const reference = { id: 'logo', name: 'Reference', role: 'reference' as const, width: 1, height: 1 };
  const ready = { ...request, shareEvidence: true, assets: [...request.assets, reference], routing: { route: 'repair' as const, reason: 'method-development' as const }, methodPreparedReference: capability };
  const prepared = (changes: Partial<GeneralImageModelRequest> = {}) => prepareGeneralImageModelContract({ ...ready, ...changes });
  it('offers one required reference slot and Python only with source SAM', () => {
    const schema = prepared().schema;
    const variants: Record<string, unknown>[] = [];
    const visit = (value: unknown): void => { if (!value || typeof value !== 'object') return; if (JSON.stringify((value as { properties?: { schema?: unknown } }).properties?.schema) === JSON.stringify({ type: 'string', enum: ['general-image-method-v4'] })) variants.push(value as Record<string, unknown>); for (const child of Object.values(value)) visit(child); };
    visit(schema);
    expect(variants).toHaveLength(1);
    const properties = variants[0]!.properties as Record<string, unknown>;
    expect(properties.referenceSlots).toMatchObject({ minItems: 1, maxItems: 1, items: { properties: { required: { enum: [true] } } } });
    expect(properties.artifact).toMatchObject({ properties: { kind: { enum: ['python'] } } });
    expect(modelText(prepared())).toContain('SAM segments only the source, never the reference');
    expect(modelText(prepared())).toContain('not prequalified');
  });
  it('requires sharing, one admitted reference, operations and ready capability', () => {
    for (const changes of [{ shareEvidence: false }, { assets: request.assets }, { assets: [...ready.assets, { ...reference, id: 'other' }] }, { remainingRegionOperations: 0 }, { methodPreparedReference: { ...capability, ready: false } }, { methodPreparedReference: { ...capability, models: [] } }, { role: 'critic' as const }]) {
      const contract = prepared(changes);
      expect(JSON.stringify(contract.schema)).not.toContain('general-image-method-v4');
      expect(modelText(contract)).not.toContain('general-image-method-v4');
    }
  });
  it('refuses V4 use without current sharing, capability or exact reference binding', () => {
    const method = { methodId: 'prepared', version: 1, contentDigest: 'b'.repeat(64), schema: 'general-image-method-v4' as const, name: 'Logo', purpose: 'Replace logo', appliesWhen: 'A visible logo', excludes: '', parameters: [], referenceSlots: [{ name: 'logo', required: true }], artifactKind: 'python' as const };
    const use = { proposal: { kind: 'method-use', methodId: method.methodId, contentDigest: method.contentDigest, invocation: { parameters: [], referenceBindings: [{ name: 'logo', assetId: reference.id }] }, requirementIds: ['req-1'] } };
    const input = { ...ready, methods: [method] };
    expect(validateGeneralImageModelProposal(use, input).kind).toBe('method-use');
    for (const changes of [{ shareEvidence: false }, { remainingRegionOperations: 0 }, { methodPreparedReference: undefined }, { assets: request.assets }]) expect(() => validateGeneralImageModelProposal(use, { ...input, ...changes })).toThrow();
    expect(() => validateGeneralImageModelProposal({ proposal: { ...use.proposal, invocation: { ...use.proposal.invocation, referenceBindings: [{ name: 'logo', assetId: 'invented' }] } } }, input)).toThrow();
  });
  it('keeps legacy output byte-identical when the new capability is absent', () => {
    const baseline = prepareGeneralImageModelContract(request);
    expect(prepareGeneralImageModelContract({ ...request, methodPreparedReference: undefined })).toEqual(baseline);
    expect(modelMetadata(baseline)).not.toHaveProperty('methodPreparedReference');
    const critic = prepared({ role: 'critic' });
    expect(modelMetadata(critic)).not.toHaveProperty('methodPreparedReference');
  });
});


describe('reference restoration correspondence guidance', () => {
  it('distinguishes aligned structure from identical dimensions and input identity', () => {
    const planner = modelText(prepareGeneralImageModelContract(request));
    expect(planner).toContain('verify that the current source and reference object boundaries correspond');
    expect(planner).toContain('equal dimensions and valid input identities alone do not establish spatial correspondence');
    expect(planner).toContain('structure-preserving appearance adjustment on the current candidate');
    expect(planner).toContain('Inspect boundary seams and preserved texture, trim and material details');
  });
  it('keeps exact protection distinct from semantic alignment and edge quality', () => {
    const critic = modelText(prepareGeneralImageModelContract({ ...request, role: 'critic' }));
    expect(critic).toContain('selected-byte reference equality do not establish semantic alignment or edge quality');
    expect(critic).toContain('Inspect boundary seams and preserved material details');
  });
});


describe('provider-private source comparison', () => {
  const critic = { ...request, role: 'critic' as const };
  const row = { requirementId: 'req-1', sourceObservation: 'Original edges and surface detail are visible.', candidateObservation: 'Requested change is visible with matching detail.', result: 'met' };
  const comparison = { revision: 'source-comparison-v2', reviewScope: 'individual-item', edgeEvidence: 'sufficient', requirements: [row], preservation: { sourceLandmarks: ['Visible contour and material detail'], candidateDifferences: ['Appearance changed; contour retained'], result: 'preserved' } };
  const critique = { kind: 'critique', verdict: 'accept', summary: 'Compared.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [], sourceComparison: comparison };
  const review = (proposal = critique) => validateGeneralImageModelProposal({ proposal }, critic);
  it('requires request-bound bounded rows and strips private observations', () => {
    expect(review()).toMatchObject({ kind: 'critique', verdict: 'accept' });
    expect(review()).not.toHaveProperty('sourceComparison');
    for (const requirements of [[], [row, row], [{ ...row, requirementId: 'invented' }], [{ ...row, sourceObservation: '' }]]) expect(() => review({ ...critique, sourceComparison: { ...comparison, requirements } })).toThrow();
    expect(() => review({ ...critique, sourceComparison: { ...comparison, revision: 'unknown' } })).toThrow();
    expect(() => validateGeneralImageModelProposal({ proposal: { ...critique, sourceComparison: undefined } }, critic)).toThrow();
  });
  it('downgrades contradictions and unclear evidence without an extra call', () => {
    expect(review({ ...critique, sourceComparison: { ...comparison, requirements: [{ ...row, result: 'unmet' }] } })).toMatchObject({ verdict: 'uncertain', uncertainReason: 'insufficient-evidence' });
    expect(review({ ...critique, sourceComparison: { ...comparison, preservation: { ...comparison.preservation, result: 'unclear' } } })).toMatchObject({ verdict: 'uncertain', metRequirementIds: [] });
  });
  it('treats null canonical attribution conflicting with structured satisfaction as uncertain', () => {
    expect(validateGeneralImageModelProposal({ proposal: { ...critique, metRequirementIds: null, unmetRequirementIds: null } }, critic)).toMatchObject({ verdict: 'uncertain', uncertainReason: 'insufficient-evidence', metRequirementIds: ['req-1'], unmetRequirementIds: [] });
  });
  it('keeps group and unresolved edge judgments at triage without met claims', () => {
    for (const change of [{ reviewScope: 'sheet-triage' }, { reviewScope: 'unclear' }, { edgeEvidence: 'insufficient' }]) {
      expect(review({ ...critique, sourceComparison: { ...comparison, ...change } })).toMatchObject({ verdict: 'uncertain', uncertainReason: 'insufficient-evidence', metRequirementIds: [] });
    }
  });
  it('keeps reported regressions at triage when individual evidence is limited', () => {
    for (const change of [{ reviewScope: 'sheet-triage' }, { reviewScope: 'unclear' }, { edgeEvidence: 'insufficient' }]) {
      expect(review({ ...critique, sourceComparison: { ...comparison, ...change, preservation: { ...comparison.preservation, result: 'regressed', candidateDifferences: ['A possible source contour change needs individual inspection.'] } } })).toMatchObject({ verdict: 'uncertain', uncertainReason: 'insufficient-evidence', metRequirementIds: [] });
    }
  });
  it('rejects old private revisions and invalid scope or edge declarations', () => {
    for (const change of [{ revision: 'source-comparison-v1' }, { reviewScope: 'whole-job' }, { edgeEvidence: 'exact-bytes' }]) expect(() => review({ ...critique, sourceComparison: { ...comparison, ...change } })).toThrow();
  });
  it('requires source-first goal-relative inventory and applicable edge inspection guidance', () => {
    const contract = prepareGeneralImageModelContract(critic);
    expect(modelText(contract)).toContain('First inventory concrete source-visible elements relevant to the goal');
    expect(modelText(contract)).toContain('intentional removal, replacement or relocation is not itself a preservation failure');
    expect(modelText(contract)).toContain('Group/contact-sheet review is triage only');
    expect(modelText(contract)).toContain('not-applicable cannot excuse actual compositing edges');
    expect(JSON.stringify(contract.schema)).toContain('source-comparison-v2');
    expect(JSON.stringify(prepareGeneralImageModelContract(request).schema)).not.toContain('source-comparison-v2');
  });
  it('retains consistent partial-progress acceptance with preservation', () => {
    const partial = { ...critique, metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'], sourceComparison: { ...comparison, requirements: [row, { ...row, requirementId: 'req-2', candidateObservation: 'Second requested change is not yet visible.', result: 'unmet' }] } };
    expect(validateGeneralImageModelProposal({ proposal: partial }, { ...critic, requirements: [...critic.requirements, { id: 'req-2', text: 'Preserve another visible detail.' }] })).toMatchObject({ verdict: 'accept', metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] });
  });
  it('forces preservation regressions to revise without promoting unclassified observations', () => {
    expect(review({ ...critique, sourceComparison: { ...comparison, preservation: { ...comparison.preservation, result: 'regressed', candidateDifferences: ['A source contour is displaced.'] } } })).toMatchObject({ verdict: 'revise', issues: ['Source comparison reports a preservation regression.'], metRequirementIds: ['req-1'], unmetRequirementIds: [] });
  });
  it('keeps inspection unchanged and allows explained intentional geometry changes', () => {
    const inspect = { proposal: { kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 1, height: 1 } }] } };
    expect(validateGeneralImageModelProposal(inspect, { ...critic, shareEvidence: true }).kind).toBe('inspect');
    expect(review({ ...critique, sourceComparison: { ...comparison, edgeEvidence: 'not-applicable', preservation: { sourceLandmarks: ['Original position before requested relocation'], candidateDifferences: ['Requested relocation changes position intentionally'], result: 'not-applicable' } } })).toMatchObject({ verdict: 'accept' });
  });
});



const nativeRegion = { id: 'original-region', taskId: request.taskId, intentEpoch: request.intentEpoch, sourceAssetId: 'source', sourceSha256: 'a'.repeat(64), maskSha256: 'b'.repeat(64), width: 1, height: 1, version: 1,
  bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, parentIds: [], overlayPreviewId: null, provenance: 'model' as const, modelId: 'sam3', checkpointSha256: 'c'.repeat(64), score: 1, scoreKind: 'detector-confidence' as const };
const nativeContext = { version: 'general-image-native-adjustment-step-v1' as const, bases: ['ORIGINAL', 'CURRENT'] as const, remainingOperations: 4 };
const nativeRequest = { ...request, shareEvidence: true, nativeAdjustmentStep: nativeContext, regions: [nativeRegion], remainingExperiments: 4, remainingRegionOperations: 0 };
const originalTone = { kind: 'masked-adjustment' as const, regionId: nativeRegion.id, adjustment: 'brightness-contrast' as const, values: { brightness: 0.1, contrast: 0 }, name: 'Tone' };
const currentTone = { adjustment: 'brightness-contrast' as const, values: { brightness: 0.1, contrast: 0 }, name: 'Tone' };
function nativeProposal(base: 'ORIGINAL' | 'CURRENT', operations: readonly unknown[]) { return { proposal: { kind: 'native-adjustment-step', base, operations, explanation: 'Stage editable tonal adjustments', requirementIds: ['req-1'] } }; }
function proposalSchemas(value: Record<string, unknown>): readonly unknown[] {
  if (!isRecord(value.properties) || !isRecord(value.properties.proposal) || !Array.isArray(value.properties.proposal.anyOf)) throw new Error('A proposal schema is required.');
  return value.properties.proposal.anyOf;
}
function isNativeSchema(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value.properties) || !isRecord(value.properties.kind)) return false;
  return Array.isArray(value.properties.kind.enum) && value.properties.kind.enum[0] === 'native-adjustment-step';
}

describe('native adjustment continuation planner boundary', () => {
  it('emits no schema keyword the provider’s strict format refuses, with or without native steps and regions', () => {
    // A live run found `uniqueItems` in the native-adjustment branch: the provider answered HTTP 400 to every turn
    // that carried it, which is every app-side turn once a region exists.
    const refused = new Set(['uniqueItems']);
    const offenders: string[] = [];
    const walk = (value: unknown, path: string): void => {
      if (Array.isArray(value)) value.forEach((item, index) => walk(item, `${path}[${String(index)}]`));
      else if (isRecord(value)) for (const [key, child] of Object.entries(value)) { if (refused.has(key)) offenders.push(`${path}.${key}`); walk(child, `${path}.${key}`); }
    };
    for (const candidate of [request, nativeRequest]) walk(prepareGeneralImageModelContract(candidate as never).schema, 'schema');
    expect(offenders).toEqual([]);
  });

  it('holds unique requirement ids on the host now that the schema cannot', () => {
    const duplicate = { ...nativeProposal('CURRENT', [currentTone]).proposal, requirementIds: ['req-1', 'req-1'] };
    expect(nativeAdjustmentProposalAllowed(nativeRequest, duplicate as never)).toBe(false);
  });

  it('shares one strict pure admission guard with service responses from abstract backends', () => {
    const proposal = nativeProposal('CURRENT', [currentTone]).proposal;
    expect(nativeAdjustmentProposalAllowed(nativeRequest, proposal)).toBe(true);
    expect(nativeAdjustmentProposalAllowed(nativeRequest, { ...proposal, attestationId: 'invented-private-token' })).toBe(false);
    expect(nativeAdjustmentProposalAllowed(nativeRequest, { ...proposal, operations: [{ ...currentTone, regionId: nativeRegion.id }] })).toBe(false);
    expect(nativeAdjustmentProposalAllowed({ ...nativeRequest, remainingExperiments: 0 }, proposal)).toBe(false);
  });

  it('offers a local CURRENT step for an accepted-base hint independently of image-service activation', () => {
    const contract = prepareGeneralImageModelContract({ ...nativeRequest, nativeAdjustmentStep: { ...nativeContext, bases: ['CURRENT'] } });
    const metadata = modelMetadata(contract);
    expect(metadata.nativeAdjustmentStep).toMatchObject({ bases: ['CURRENT'], compute: 'local browser native renderer', remainingOperations: 4,
      cost: { unit: 'local adjustment operation', slotsPerAdjustment: 1 }, additionalCalls: { sam: 0, imageService: 0 },
      output: { kind: 'staged editable adjustment layers', finalIndependentReview: true, publication: 'explicit Keep', subsequentCurrentImageInput: false } });
    expect(metadata).not.toHaveProperty('imageEditInput');
    expect(metadata.milestonePlanning).toMatchObject({ goal: 'visible outcome', inputs: 'admitted existing inputs', result: 'checked candidate then explicit Keep', recipes: 'optional guidance' });
    expect(validateGeneralImageModelProposal(nativeProposal('CURRENT', [currentTone]), nativeRequest)).toMatchObject({ kind: 'native-adjustment-step', base: 'CURRENT', operations: [currentTone] });
    expect(modelText(contract)).toContain('Recipes are optional guidance');
    expect(modelText(contract)).toContain('not SAM localization on CURRENT');
    expect(modelText(contract)).toContain('not worker-issued CURRENT input');
  });

  it('uses only actual listed ORIGINAL regions and preserves one-to-four adjustment order', () => {
    const region2 = { ...nativeRegion, id: 'other-original-region' };
    const operations = [originalTone, { ...originalTone, regionId: region2.id, name: 'Second' }, { ...originalTone, name: 'Third' }, { ...originalTone, name: 'Fourth' }];
    const parsed = validateGeneralImageModelProposal(nativeProposal('ORIGINAL', operations), { ...nativeRequest, regions: [nativeRegion, region2] });
    expect(parsed).toMatchObject({ kind: 'native-adjustment-step', base: 'ORIGINAL', operations });
    for (const region of [{ ...nativeRegion, taskId: 'stale-task' }, { ...nativeRegion, intentEpoch: 1 }, { ...nativeRegion, sourceAssetId: 'other-source' }, { ...nativeRegion, width: 2 }]) {
      expect(() => validateGeneralImageModelProposal(nativeProposal('ORIGINAL', [originalTone]), { ...nativeRequest, regions: [region] })).toThrow();
    }
    expect(() => validateGeneralImageModelProposal(nativeProposal('ORIGINAL', [{ ...originalTone, regionId: 'invented' }]), nativeRequest)).toThrow();
    expect(() => validateGeneralImageModelProposal(nativeProposal('ORIGINAL', [originalTone]), { ...nativeRequest, nativeAdjustmentStep: { ...nativeContext, bases: ['CURRENT'] } })).toThrow();
  });

  it('limits a proposal by both its host-projected remaining slots and the existing local allowance', () => {
    const two = [currentTone, { ...currentTone, name: 'Second' }];
    expect(() => validateGeneralImageModelProposal(nativeProposal('CURRENT', two), { ...nativeRequest, nativeAdjustmentStep: { ...nativeContext, remainingOperations: 1 } })).toThrow();
    expect(() => validateGeneralImageModelProposal(nativeProposal('CURRENT', two), { ...nativeRequest, remainingExperiments: 1 })).toThrow();
    for (const unavailable of [{ ...nativeRequest, remainingExperiments: 0 }, { ...nativeRequest, nativeAdjustmentStep: { ...nativeContext, remainingOperations: 0 } }, { ...nativeRequest, nativeAdjustmentStep: undefined }, { ...nativeRequest, shareEvidence: false }]) {
      expect(proposalSchemas(prepareGeneralImageModelContract(unavailable).schema).some(isNativeSchema)).toBe(false);
      expect(() => validateGeneralImageModelProposal(nativeProposal('CURRENT', [currentTone]), unavailable)).toThrow();
    }
    expect(() => validateGeneralImageModelProposal(nativeProposal('CURRENT', []), nativeRequest)).toThrow();
    expect(() => validateGeneralImageModelProposal(nativeProposal('CURRENT', Array.from({ length: 5 }, () => ({ ...currentTone }))), nativeRequest)).toThrow();
  });

  it('forbids CURRENT region handles and new effect/graph authority while preserving existing adjustment parsers', () => {
    for (const operation of [{ ...currentTone, regionId: nativeRegion.id }, { ...currentTone, kind: 'masked-adjustment' }, { ...currentTone, adjustment: 'exposure' }, { ...currentTone, command: 'flatten' },
      { adjustment: 'color-balance', name: 'Color', values: { cyanRed: [0, 0, 0], magentaGreen: [0, 0, 0], yellowBlue: [0, 0, 0], preserveLuminosity: false } }]) {
      expect(() => validateGeneralImageModelProposal(nativeProposal('CURRENT', [operation]), nativeRequest)).toThrow();
    }
    expect(() => validateGeneralImageModelProposal(nativeProposal('ORIGINAL', [{ kind: 'source-cutout', regionId: nativeRegion.id, name: 'Cutout' }]), nativeRequest)).toThrow();
    const color = { adjustment: 'color-balance', name: 'Color', values: { cyanRed: [0.1, 0, 0], magentaGreen: [0, 0, 0], yellowBlue: [0, 0, 0], preserveLuminosity: true } };
    expect(validateGeneralImageModelProposal(nativeProposal('CURRENT', [color]), nativeRequest)).toMatchObject({ operations: [color] });
    expect(() => validateGeneralImageModelProposal({ proposal: { ...nativeProposal('CURRENT', [currentTone]).proposal, requirementIds: ['invented'] } }, nativeRequest)).toThrow();
  });

  it('keeps the new grammar closed and leaves existing composition/method variants unchanged', () => {
    const enabled = proposalSchemas(prepareGeneralImageModelContract(nativeRequest).schema);
    const previous = proposalSchemas(prepareGeneralImageModelContract({ ...nativeRequest, nativeAdjustmentStep: undefined }).schema);
    expect(enabled.filter(value => !isNativeSchema(value))).toEqual(previous);
    const variants = enabled.filter(isNativeSchema);
    expect(variants).toHaveLength(2);
    for (const variant of variants) {
      if (!isRecord(variant) || !isRecord(variant.properties) || !isRecord(variant.properties.base) || !Array.isArray(variant.properties.base.enum) || !isRecord(variant.properties.operations)
        || !isRecord(variant.properties.operations.items) || !Array.isArray(variant.properties.operations.items.anyOf)) throw new Error('A closed native schema is required.');
      expect(variant.additionalProperties).toBe(false); expect(variant.properties.operations.maxItems).toBe(4);
      expect(variant.properties.operations.items.anyOf).toHaveLength(4);
      for (const operation of variant.properties.operations.items.anyOf) {
        if (!isRecord(operation) || !isRecord(operation.properties)) throw new Error('An existing adjustment schema is required.');
        expect(operation.additionalProperties).toBe(false);
        if (variant.properties.base.enum[0] === 'CURRENT') {
          expect(operation.properties).not.toHaveProperty('kind'); expect(operation.properties).not.toHaveProperty('regionId');
        } else expect(operation.properties.regionId).toEqual({ type: 'string', enum: [nativeRegion.id] });
      }
    }
  });

  it('does not infer eligibility from previews or leak native attestations and footprint metadata to a critic', () => {
    const poisoned = { ...nativeRequest, nativeAdjustmentStep: { ...nativeContext, attestationId: 'private-attestation', footprintDigest: 'private-footprint' } };
    const metadata = modelMetadataText(prepareGeneralImageModelContract(poisoned));
    expect(metadata).not.toContain('private-attestation'); expect(metadata).not.toContain('private-footprint');
    expect(modelMetadata(prepareGeneralImageModelContract(poisoned))).not.toHaveProperty('nativeAdjustmentStep');
    const critic = prepareGeneralImageModelContract({ ...nativeRequest, role: 'critic' });
    expect(modelMetadata(critic)).not.toHaveProperty('nativeAdjustmentStep'); expect(modelMetadata(critic)).not.toHaveProperty('milestonePlanning');
    expect(proposalSchemas(critic.schema).some(isNativeSchema)).toBe(false);
    expect(() => validateGeneralImageModelProposal(nativeProposal('CURRENT', [currentTone]), { ...nativeRequest, role: 'critic' })).toThrow();
    const previews = [{ assetId: 'accepted-looking', role: 'candidate' as const, width: 1, height: 1, dataUrl: 'data:image/png;base64,cHJldmlldw==' }];
    expect(proposalSchemas(prepareGeneralImageModelContract({ ...nativeRequest, nativeAdjustmentStep: undefined, previews }).schema).some(isNativeSchema)).toBe(false);
  });
});

const repairHint = { version: 'general-image-repair-input-v1' as const, sourceAssetId: 'REPAIR' as const, verdict: 'revise' as const, summary: 'The old logo remains in the dark recess.', issues: ['Remove the visible old lettering without changing the trim.'] };
const repairPreview = { assetId: 'REPAIR', role: 'candidate' as const, width: 1, height: 1, dataUrl: 'data:image/png;base64,cmVwYWly' };
const repairRequest: GeneralImageModelRequest = { ...request, repairInput: repairHint, shareEvidence: true, imageServicesAllowed: true, imageService: { provider: 'service', model: 'image', maxCostMicrosPerCall: 10, executionRevision: 'fixed' }, maxImageCostMicros: 10, previews: [repairPreview] };
const repairProposal = { proposal: { kind: 'image-edit', prompt: 'Correct the old lettering while preserving the trim.', sourceAssetId: 'REPAIR', maskAssetId: null, explanation: 'Address the actual review issue.', targetRegionId: null, requirementIds: ['req-1'] } };
function isRepairSchema(value: unknown): boolean {
  return isRecord(value) && isRecord(value.properties) && isRecord(value.properties.sourceAssetId) && Array.isArray(value.properties.sourceAssetId.enum) && value.properties.sourceAssetId.enum[0] === 'REPAIR';
}

describe('reviewed REPAIR planner input', () => {
  it('projects exact reviewed failure context without claiming acceptance or widening the original objective', () => {
    const contract = prepareGeneralImageModelContract(repairRequest);
    const metadata = modelMetadata(contract);
    expect(metadata.repairInput).toEqual({ ...repairHint, meaning: 'host-selected reviewed unsuccessful candidate', accepted: false, incumbent: false, usesOriginalTaskMask: true, footprint: 'actual parent support intersected with original task permission', originalAlphaPreserved: true });
    expect(metadata.goal).toBe(request.goal); expect(metadata.requirements).toEqual(request.requirements); expect(metadata.userDirections).toEqual(request.userDirections);
    expect(contract.previews).toHaveLength(1); expect(JSON.parse(contract.previews[0]!.metadata)).toMatchObject({ assetId: 'REPAIR', role: 'candidate' });
    expect(modelText(contract)).toContain('not an accepted result, CURRENT or the incumbent');
    expect(modelText(contract)).toContain('null does not widen that footprint');
    expect(modelText(contract)).toContain('Each result needs fresh independent review and explicit Keep');
    expect(validateGeneralImageModelProposal(repairProposal, repairRequest)).toMatchObject({ kind: 'image-edit', sourceAssetId: 'REPAIR', requirementIds: ['req-1'] });
    const variants = proposalSchemas(contract.schema).filter(isRepairSchema);
    expect(variants).toHaveLength(1);
    const variant = variants[0];
    if (!isRecord(variant) || !isRecord(variant.properties)) throw new Error('A closed REPAIR schema is required.');
    expect(variant.additionalProperties).toBe(false); expect(variant.properties.targetRegionId).toEqual({ type: 'null' });
  });

  it('leaves original-source and accepted CURRENT choices and a factual finish available', () => {
    const both = { ...repairRequest, workingInput: { version: 'general-image-working-input-v1' as const, ready: true } };
    for (const sourceAssetId of ['source', 'CURRENT', 'REPAIR']) expect(validateGeneralImageModelProposal({ proposal: { ...repairProposal.proposal, sourceAssetId } }, both)).toMatchObject({ kind: 'image-edit', sourceAssetId });
    for (const outcome of ['partial', 'unsupported']) expect(validateGeneralImageModelProposal({ proposal: { kind: 'finish', outcome, summary: 'No safe further progress is available.', unmet: ['The lettering remains.'] } }, both)).toMatchObject({ kind: 'finish', outcome });
    const enabled = proposalSchemas(prepareGeneralImageModelContract(both).schema);
    const previous = proposalSchemas(prepareGeneralImageModelContract({ ...both, repairInput: undefined, previews: [] }).schema);
    const isInspect = (value: unknown) => isRecord(value) && isRecord(value.properties) && isRecord(value.properties.kind) && Array.isArray(value.properties.kind.enum) && value.properties.kind.enum[0] === 'inspect';
    expect(enabled.filter(value => !isRepairSchema(value) && !isInspect(value))).toEqual(previous.filter(value => !isInspect(value)));
  });

  it('requires actual context, full matching preview, consent, remaining image allowance and ordinary one-off scope', () => {
    const changes: readonly Partial<GeneralImageModelRequest>[] = [
      { repairInput: undefined }, { repairInput: { ...repairHint, summary: '' } }, { repairInput: { ...repairHint, issues: ['x'.repeat(2001)] } },
      { previews: [] }, { previews: [{ ...repairPreview, role: 'source' }] }, { previews: [repairPreview, { ...repairPreview }] },
      { previews: [{ ...repairPreview, crop: { x: 0, y: 0, width: 1, height: 1, sourceWidth: 1, sourceHeight: 1 } }] },
      { previews: [{ ...repairPreview, width: 2 }] }, { previews: [{ ...repairPreview, dataUrl: 'https://unreviewed.invalid/image.png' }] },
      { shareEvidence: false }, { imageServicesAllowed: false }, { imageService: undefined }, { maxImageCostMicros: 9 },
      { assets: [...request.assets, { id: 'reference', name: 'reference', role: 'reference', width: 1, height: 1 }] },
    ];
    for (const change of changes) {
      const unavailable = { ...repairRequest, ...change };
      const contract = prepareGeneralImageModelContract(unavailable);
      expect(proposalSchemas(contract.schema).some(isRepairSchema)).toBe(false);
      expect(modelMetadata(contract)).not.toHaveProperty('repairInput');
      expect(modelMetadata(contract).inspectionAssetIds).not.toContain('REPAIR');
      expect(contract.previews).toEqual([]);
      expect(() => validateGeneralImageModelProposal(repairProposal, unavailable)).toThrow();
    }
  });

  it('does not treat a loaded method or collection receipt as repair authority', async () => {
    const { version } = await createGeneralImageSupportSetFixture();
    const loaded = { ...repairRequest, loadedMethod: version };
    expect(() => validateGeneralImageModelProposal(repairProposal, loaded)).toThrow();
    expect(modelMetadata(prepareGeneralImageModelContract(loaded))).not.toHaveProperty('repairInput');
    const collectionBinding = { collectionId: 'collection', manifestDigest: 'a'.repeat(64), admissionId: 'admission', executionEpoch: 1, memberId: 'member', attemptId: 'attempt', candidatePixelDigest: 'b'.repeat(64) };
    const collection = { ...repairRequest, collectionBinding };
    expect(() => validateGeneralImageModelProposal(repairProposal, collection)).toThrow();
    expect(proposalSchemas(prepareGeneralImageModelContract(collection).schema).some(isRepairSchema)).toBe(false);
  });

  it('uses only the original task mask and forbids original-source region and model-created proof fields', () => {
    const masked = { ...repairRequest, assets: [...request.assets, { id: 'original-mask', name: 'mask', role: 'mask' as const, width: 1, height: 1 }] };
    expect(validateGeneralImageModelProposal({ proposal: { ...repairProposal.proposal, maskAssetId: 'original-mask' } }, masked)).toMatchObject({ maskAssetId: 'original-mask' });
    for (const maskAssetId of [null, 'invented-mask']) expect(() => validateGeneralImageModelProposal({ proposal: { ...repairProposal.proposal, maskAssetId } }, masked)).toThrow();
    for (const change of [{ targetRegionId: 'original-sam' }, { candidateId: 'invented-candidate' }, { activationId: 'invented-proof' }]) expect(() => validateGeneralImageModelProposal({ proposal: { ...repairProposal.proposal, ...change } }, repairRequest)).toThrow();
    const poisoned = { ...repairRequest, repairInput: { ...repairHint, outputId: 'private-output', reviewId: 'private-review', scopeDigest: 'private-scope' } };
    const hidden = prepareGeneralImageModelContract(poisoned);
    expect(modelMetadataText(hidden)).not.toContain('private-'); expect(modelMetadata(hidden)).not.toHaveProperty('repairInput'); expect(hidden.previews).toEqual([]);
    expect(() => validateGeneralImageModelProposal(repairProposal, poisoned)).toThrow();
  });

  it('keeps the reviewed candidate inspector inside the same eligible alias and existing inspection allowance', () => {
    const inspect = { proposal: { kind: 'inspect', views: [{ assetId: 'REPAIR', rect: { x: 0, y: 0, width: 1, height: 1 } }] } };
    expect(modelMetadata(prepareGeneralImageModelContract(repairRequest)).inspectionAssetIds).toContain('REPAIR');
    expect(validateGeneralImageModelProposal(inspect, repairRequest)).toMatchObject({ kind: 'inspect' });
    for (const unavailable of [{ ...repairRequest, repairInput: undefined }, { ...repairRequest, remainingInspections: 0 }]) expect(() => validateGeneralImageModelProposal(inspect, unavailable)).toThrow();
    expect(() => validateGeneralImageModelProposal({ proposal: { kind: 'inspect', views: [{ assetId: 'invented-candidate', rect: { x: 0, y: 0, width: 1, height: 1 } }] } }, repairRequest)).toThrow();
  });

  it('accepts the real bounded full-frame preview dimensions for large sources', () => {
    const large = { ...repairRequest, assets: [{ ...request.assets[0]!, width: 2000, height: 1000 }], previews: [{ ...repairPreview, width: 512, height: 256 }] };
    expect(validateGeneralImageModelProposal(repairProposal, large)).toMatchObject({ sourceAssetId: 'REPAIR' });
  });

  it('withholds prior failed preview, hint and review protocol from independent critic requests', () => {
    const contract = prepareGeneralImageModelContract({ ...repairRequest, role: 'critic', repairReviewVersion: 'general-image-repair-input-v1' });
    const metadata = modelMetadata(contract);
    expect(metadata).not.toHaveProperty('repairInput'); expect(metadata).not.toHaveProperty('repairReviewVersion');
    expect(metadata.requirements).toEqual([{ id: 'req-1', text: 'Replace the old logo.' }]);
    expect(modelMetadataText(contract)).not.toContain(repairHint.summary); expect(modelMetadataText(contract)).not.toContain(repairHint.issues[0]);
    expect(contract.previews).toEqual([]); expect(metadata.inspectionAssetIds).not.toContain('REPAIR');
    expect(proposalSchemas(contract.schema).some(isRepairSchema)).toBe(false);
    expect(() => validateGeneralImageModelProposal(repairProposal, { ...repairRequest, role: 'critic' })).toThrow();
  });
});

const qualityPreviews = ['source', 'candidate'].map((assetId, index) => ({ assetId, role: index === 0 ? 'source' as const : 'candidate' as const, width: 100, height: 100, dataUrl: 'data:image/png;base64,cHJldmlldw==' }));
const qualityContext: GeneralImageQualityReviewContext = { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, taskId: request.taskId, intentEpoch: 0, reviewUnitId: 'review-unit', sourceSha256: 'a'.repeat(64), candidateSha256: 'b'.repeat(64), sourceWidth: 100, sourceHeight: 100, detailAvailability: 'available', viewSetDigest: 'c'.repeat(64), views: qualityPreviews.map((preview, previewIndex) => ({ viewId: `view-${previewIndex}`, previewIndex, assetId: preview.assetId, role: preview.role, kind: 'individual-full', width: preview.width, height: preview.height, sourceRect: { x: 0, y: 0, width: 100, height: 100 }, scale: 'native', previewSha256: 'd'.repeat(64) })) };
const qualityRequest: GeneralImageModelRequest = { ...request, role: 'critic', shareEvidence: true, assets: [{ ...request.assets[0]!, width: 100, height: 100 }], previews: qualityPreviews, qualityEvidence: qualityContext };
const seam: GeneralImageQualityFinding = { requirementId: 'req-1', viewIds: ['view-0', 'view-1'], bbox: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 }, category: 'matte-edge', sourceObservation: 'The source trim meets the backing without a pale fringe.', candidateObservation: 'A pale fringe separates the changed logo from the trim.', origin: 'introduced', disposition: 'defect', severity: 'major', confidence: 'high', suggestedIntervention: 'local-compositing' };
function qualityProposal(findings: readonly GeneralImageQualityFinding[], context = qualityContext) {
  return { proposal: { kind: 'critique', verdict: 'accept', uncertainReason: null, summary: 'Compared source and result.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [], sourceComparison: { revision: 'source-comparison-v2', reviewScope: 'individual-item', edgeEvidence: 'sufficient', requirements: [{ requirementId: 'req-1', sourceObservation: 'Source trim is visible.', candidateObservation: 'Candidate trim is visible.', result: 'met' }], preservation: { sourceLandmarks: ['Trim and hardware'], candidateDifferences: ['Logo changed'], result: 'preserved' }, localizedEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: context.viewSetDigest, findings } } } };
}

function qualityUnmetProposal(findings: readonly GeneralImageQualityFinding[]) {
  const raw = qualityProposal(findings);
  return { proposal: { ...raw.proposal, verdict: 'revise', issues: ['The requested lettering cleanup is incomplete.'], metRequirementIds: [], unmetRequirementIds: ['req-1'], sourceComparison: { ...raw.proposal.sourceComparison, requirements: raw.proposal.sourceComparison.requirements.map(row => ({ ...row, result: 'unmet' })) } } };
}

describe('negotiated localized critic evidence', () => {
  it('retains a real goal-linked seam with evidence coordinates and an unmet requirement', () => {
    const result = validateGeneralImageModelProposal(qualityUnmetProposal([seam]), qualityRequest);
    expect(result).toMatchObject({ kind: 'critique', verdict: 'revise', unmetRequirementIds: ['req-1'], metRequirementIds: [], qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: qualityContext.viewSetDigest, findings: [seam] } });
    expect(result).not.toHaveProperty('sourceComparison');
    expect(result).not.toHaveProperty('targetRegionId');
    const minor = { ...seam, severity: 'minor' as const, suggestedIntervention: 'none' as const };
    expect(validateGeneralImageModelProposal(qualityProposal([minor]), qualityRequest)).toMatchObject({ verdict: 'accept', metRequirementIds: ['req-1'], unmetRequirementIds: [], qualityEvidence: { findings: [minor] } });
    for (const verdict of ['revise', 'reject']) {
      const raw = qualityProposal([minor]);
      expect(validateGeneralImageModelProposal({ proposal: { ...raw.proposal, verdict } }, qualityRequest)).toMatchObject({ verdict, qualityEvidence: { findings: [minor] } });
    }
    expect(result).not.toHaveProperty('prompt');
    const contract = prepareGeneralImageModelContract(qualityRequest);
    expect(modelMetadata(contract).qualityEvidence.coverage).toEqual({ individualFullView: true, nativeDetail: true, wholeNativeView: true, nativeDetailRects: [{ x: 0, y: 0, width: 100, height: 100 }], sheetTriage: false, detailUnavailable: false });
    expect(modelMetadata(contract).qualityEvidence).not.toHaveProperty('reviewUnitId');
    expect(modelText(contract)).toContain('not a calibrated probability');
    expect(modelText(contract)).toContain('never a region, mask or permission');
    expect(JSON.stringify(contract.schema)).toContain('localizedEvidence');
  });

  it('preserves valid hardware and intentional requested changes as nonissues without forcing acceptance', () => {
    const nonissue: GeneralImageQualityFinding = { ...seam, category: 'assembly', sourceObservation: 'The original has two visible fasteners and a cropped edge.', candidateObservation: 'The same fasteners and crop remain after the requested recolor.', origin: 'intentional-or-valid', disposition: 'nonissue', severity: 'none', suggestedIntervention: 'none' };
    expect(validateGeneralImageModelProposal(qualityProposal([nonissue]), qualityRequest)).toMatchObject({ verdict: 'accept', qualityEvidence: { findings: [nonissue] } });
    const unclear = qualityProposal([nonissue]);
    expect(validateGeneralImageModelProposal({ proposal: { ...unclear.proposal, sourceComparison: { ...unclear.proposal.sourceComparison, preservation: { ...unclear.proposal.sourceComparison.preservation, result: 'unclear' } } } }, qualityRequest)).toMatchObject({ verdict: 'uncertain', qualityEvidence: { findings: [nonissue] } });
    expect(validateGeneralImageModelProposal({ proposal: { ...unclear.proposal, verdict: 'reject' } }, qualityRequest)).toMatchObject({ verdict: 'reject', qualityEvidence: { findings: [nonissue] } });
    const guidance = modelText(prepareGeneralImageModelContract(qualityRequest));
    expect(guidance).toContain('authentic edges, hardware, reflections and shadows can remain valid');
    expect(guidance).toContain('Intentional requested changes are not preservation failures');
    expect(guidance).toContain('do not invent engineering rules');
  });

  it('keeps origin separate from goal-linked disposition for inherited and context-conflict defects', () => {
    for (const origin of ['inherited', 'context-conflict'] as const) {
      const finding = { ...seam, origin, sourceObservation: 'The old lettering already overlaps the trim.', candidateObservation: 'The requested lettering cleanup remains incomplete.' };
      expect(validateGeneralImageModelProposal(qualityUnmetProposal([finding]), qualityRequest)).toMatchObject({ verdict: 'revise', qualityEvidence: { findings: [finding] } });
    }
    const unknown = { ...seam, origin: 'uncertain' as const, disposition: 'uncertain' as const, confidence: 'low' as const, suggestedIntervention: 'none' as const };
    expect(validateGeneralImageModelProposal(qualityProposal([unknown]), qualityRequest)).toMatchObject({ verdict: 'accept', metRequirementIds: ['req-1'], unmetRequirementIds: [], qualityEvidence: { findings: [unknown] } });
  });

  it('keeps tiny explicitly targeted and major unmet defects blocking without a severity threshold', () => {
    for (const severity of ['minor', 'major'] as const) {
      const finding = { ...seam, severity, bbox: severity === 'minor' ? { x: 0.1, y: 0.1, width: 0.001, height: 0.001 } : seam.bbox };
      expect(validateGeneralImageModelProposal(qualityUnmetProposal([finding]), qualityRequest)).toMatchObject({ verdict: 'revise', metRequirementIds: [], unmetRequirementIds: ['req-1'], qualityEvidence: { findings: [finding] } });
    }
    const guidance = modelText(prepareGeneralImageModelContract(qualityRequest));
    expect(guidance).toContain('Cosmetic or nonblocking uncertainty does not automatically fail the task');
    expect(guidance).toContain('A tiny explicitly requested defect can remain unmet regardless of severity');
    expect(guidance).toContain('Every cited view must cover the whole finding box');
    expect(guidance).toContain('cite a covering matched source/candidate pair or split it');
  });

  it('keeps uncertainty about a required condition and preservation blocking while retaining incidental diagnostics', () => {
    const finding = { ...seam, origin: 'uncertain' as const, disposition: 'uncertain' as const, confidence: 'low' as const, suggestedIntervention: 'request-evidence' as const };
    const raw = qualityProposal([finding]);
    const requiredUnclear = { proposal: { ...raw.proposal, verdict: 'uncertain', uncertainReason: 'insufficient-evidence', metRequirementIds: [], unmetRequirementIds: [], sourceComparison: { ...raw.proposal.sourceComparison, requirements: raw.proposal.sourceComparison.requirements.map(row => ({ ...row, result: 'unclear' })) } } };
    expect(validateGeneralImageModelProposal(requiredUnclear, qualityRequest)).toMatchObject({ verdict: 'uncertain', qualityEvidence: { findings: [finding] } });
    const regressed = { proposal: { ...raw.proposal, sourceComparison: { ...raw.proposal.sourceComparison, preservation: { ...raw.proposal.sourceComparison.preservation, result: 'regressed' } } } };
    expect(validateGeneralImageModelProposal(regressed, qualityRequest)).toMatchObject({ verdict: 'revise', qualityEvidence: { findings: [finding] } });
  });

  it('derives the coverage floor from actual descriptors rather than model scope claims', () => {
    const down = { ...qualityContext, detailAvailability: 'unavailable' as const, views: qualityContext.views.map(view => ({ ...view, width: 50, height: 50, scale: 'downsampled' as const })) };
    const downRequest = { ...qualityRequest, qualityEvidence: down, previews: qualityPreviews.map(preview => ({ ...preview, width: 50, height: 50 })) };
    expect(validateGeneralImageModelProposal(qualityProposal([], down), downRequest)).toMatchObject({ verdict: 'accept' });
    expect(modelMetadata(prepareGeneralImageModelContract(downRequest)).qualityEvidence.coverage).toMatchObject({ individualFullView: true, nativeDetail: false, wholeNativeView: false });
    const detailRect = { x: 0, y: 0, width: 10, height: 10 };
    const mixed = { ...down, detailAvailability: 'available' as const, views: [...down.views, ...qualityContext.views.map((view, index) => ({ ...view, viewId: `detail-${index}`, previewIndex: index + 2, kind: 'native-detail' as const, width: 10, height: 10, sourceRect: detailRect }))] };
    const mixedPreviews = [...downRequest.previews, ...qualityPreviews.map(preview => ({ ...preview, width: 10, height: 10, crop: { ...detailRect, sourceWidth: 100, sourceHeight: 100 } }))];
    const mixedRequest = { ...qualityRequest, qualityEvidence: mixed, previews: mixedPreviews };
    expect(validateGeneralImageModelProposal(qualityProposal([], mixed), mixedRequest)).toMatchObject({ verdict: 'accept' });
    expect(modelMetadata(prepareGeneralImageModelContract(mixedRequest)).qualityEvidence.coverage).toMatchObject({ nativeDetail: true, wholeNativeView: false, nativeDetailRects: [detailRect] });
    const insufficient = qualityProposal([], mixed);
    expect(validateGeneralImageModelProposal({ proposal: { ...insufficient.proposal, sourceComparison: { ...insufficient.proposal.sourceComparison, edgeEvidence: 'insufficient' } } }, mixedRequest)).toMatchObject({ verdict: 'uncertain' });
    const global = qualityProposal([], down);
    expect(validateGeneralImageModelProposal({ proposal: { ...global.proposal, sourceComparison: { ...global.proposal.sourceComparison, edgeEvidence: 'not-applicable' } } }, downRequest)).toMatchObject({ verdict: 'accept' });
    const sheet = { ...down, views: down.views.map(view => ({ ...view, kind: 'sheet-triage' as const, sourceRect: null })) };
    const withSheet = { ...qualityContext, views: [...qualityContext.views, ...sheet.views.map((view, index) => ({ ...view, viewId: `sheet-${index}`, previewIndex: index + 2 }))] };
    expect(validateGeneralImageModelProposal(qualityProposal([], withSheet), { ...qualityRequest, qualityEvidence: withSheet, previews: [...qualityPreviews, ...downRequest.previews] })).toMatchObject({ verdict: 'accept' });
    const sheetFinding = { ...seam, disposition: 'uncertain' as const, suggestedIntervention: 'request-evidence' as const };
    expect(validateGeneralImageModelProposal(qualityProposal([sheetFinding], sheet), { ...downRequest, qualityEvidence: sheet })).toMatchObject({ verdict: 'uncertain', qualityEvidence: { findings: [sheetFinding] } });
    const incidentalSheetFinding = { ...sheetFinding, viewIds: ['sheet-0', 'sheet-1'], confidence: 'low' as const };
    expect(validateGeneralImageModelProposal(qualityProposal([incidentalSheetFinding], withSheet), { ...qualityRequest, qualityEvidence: withSheet, previews: [...qualityPreviews, ...downRequest.previews] })).toMatchObject({ verdict: 'accept', metRequirementIds: ['req-1'], qualityEvidence: { findings: [incidentalSheetFinding] } });
    // An advisory finding that overstates sheet-triage evidence is dropped; the review itself survives.
    expect(validateGeneralImageModelProposal(qualityProposal([seam], sheet), { ...downRequest, qualityEvidence: sheet })).toMatchObject({ qualityEvidence: { findings: [] } });
  });

  it('keeps a billed critic verdict when a finding box slightly overshoots its cited native crops (wave5 s02/s03)', () => {
    const side = 958, fullPreview = { width: 512, height: 512 };
    const crops = [{ x: 20, y: 380, width: 220, height: 300 }, { x: 244, y: 205, width: 468, height: 440 }];
    const previews = [...['source', 'candidate'].map(assetId => ({ assetId, role: assetId as 'source' | 'candidate', ...fullPreview, dataUrl: 'data:image/png;base64,cHJldmlldw==' })),
      ...crops.flatMap(crop => ['source', 'candidate'].map(assetId => ({ assetId, role: assetId as 'source' | 'candidate', width: crop.width, height: crop.height, crop: { ...crop, sourceWidth: side, sourceHeight: side }, dataUrl: 'data:image/png;base64,cHJldmlldw==' })))];
    const context: GeneralImageQualityReviewContext = { ...qualityContext, sourceWidth: side, sourceHeight: side, views: previews.map((preview, previewIndex) => ({ viewId: `view-${previewIndex}`, previewIndex, assetId: preview.assetId, role: preview.role, kind: previewIndex < 2 ? 'individual-full' : 'native-detail', width: preview.width, height: preview.height, sourceRect: previewIndex < 2 ? { x: 0, y: 0, width: side, height: side } : crops[(previewIndex - 2) >> 1]!, scale: previewIndex < 2 ? 'downsampled' : 'native', previewSha256: 'd'.repeat(64) })) };
    const sideRequest: GeneralImageModelRequest = { ...qualityRequest, assets: [{ ...qualityRequest.assets[0]!, width: side, height: side }], previews, qualityEvidence: context };
    // s03: three-decimal edges end 0.18 px below the crop, inside the 0.25 px cap but outside the four-decimal slack.
    const roundedEdge = { ...seam, viewIds: ['view-2', 'view-3'], bbox: { x: 0.021, y: 0.397, width: 0.229, height: 0.313 }, origin: 'intentional-or-valid' as const, disposition: 'nonissue' as const, severity: 'none' as const, suggestedIntervention: 'none' as const };
    // s02: the box starts 7 px above the cited crop.
    const overshoot = { ...roundedEdge, viewIds: ['view-4', 'view-5'], bbox: { x: 0.4625, y: 0.2066, width: 0.2642, height: 0.4385 } };
    const disjoint = { ...roundedEdge, viewIds: ['view-2', 'view-3'], bbox: { x: 0.8, y: 0.05, width: 0.1, height: 0.1 } };
    const result = validateGeneralImageModelProposal(qualityProposal([roundedEdge, overshoot, disjoint], context), sideRequest);
    expect(result).toMatchObject({ verdict: 'accept', metRequirementIds: ['req-1'] });
    const evidence = (result as unknown as { qualityEvidence: GeneralImageQualityEvidence }).qualityEvidence, findings = evidence.findings;
    expect(findings).toHaveLength(2);
    expect(findings[0]!.bbox.y + findings[0]!.bbox.height).toBeCloseTo(680 / side, 9);
    expect(findings[1]!.bbox).toMatchObject({ y: 205 / side, x: overshoot.bbox.x });
    expect(validateGeneralImageQualityEvidence(evidence, context, sideRequest.requirements)).toBe(true);
  });

  it('names the failed structural check on a rejected critique without echoing provider text', () => {
    const wrong = qualityProposal([seam]);
    const reject = (value: unknown) => { try { validateGeneralImageModelProposal(value, qualityRequest); } catch (error) { return error as GeneralImageModelTurnError; } throw new Error('expected rejection'); };
    expect(reject({ proposal: { ...wrong.proposal, sourceComparison: { ...wrong.proposal.sourceComparison, localizedEvidence: { ...wrong.proposal.sourceComparison.localizedEvidence, viewSetDigest: 'e'.repeat(64) } } } }).detail).toContain('localizedEvidence envelope');
    expect(reject({ proposal: { ...wrong.proposal, sourceComparison: { ...wrong.proposal.sourceComparison, preservation: { ...wrong.proposal.sourceComparison.preservation, result: 'maybe' } } } }).detail).toContain('preservation');
    expect(reject({ proposal: { ...wrong.proposal, summary: '' } }).detail).toContain('canonical critique');
    expect(reject({ proposal: { ...wrong.proposal, summary: '' } }).detail).not.toContain(seam.candidateObservation);
  });

  it('rejects substituted digests and sanitizes unknown IDs and boxes outside admitted view coverage', () => {
    for (const change of [{ viewIds: ['view-0', 'unknown'] }, { viewIds: ['view-0', 'view-0'] }, { requirementId: 'unknown' }, { bbox: { x: 0.9, y: 0, width: 0.2, height: 0.1 } }, { bbox: { x: NaN, y: 0, width: 0.1, height: 0.1 } }]) {
      const valid = { ...seam, requirementId: 'req-1', bbox: { x: 0.5, y: 0.5, width: 0.1, height: 0.1 } };
      expect(validateGeneralImageModelProposal(qualityProposal([{ ...seam, ...change }, valid]), qualityRequest)).toMatchObject({ verdict: 'accept', qualityEvidence: { findings: [valid] } });
    }
    const wrong = qualityProposal([seam]);
    expect(() => validateGeneralImageModelProposal({ proposal: { ...wrong.proposal, sourceComparison: { ...wrong.proposal.sourceComparison, localizedEvidence: { ...wrong.proposal.sourceComparison.localizedEvidence, viewSetDigest: 'e'.repeat(64) } } } }, qualityRequest)).toThrow();
    const crop = { ...qualityContext, views: qualityContext.views.map(view => ({ ...view, kind: 'native-detail' as const, width: 10, height: 10, sourceRect: { x: 10, y: 10, width: 10, height: 10 } })) };
    const crops = qualityPreviews.map(preview => ({ ...preview, width: 10, height: 10, crop: { x: 10, y: 10, width: 10, height: 10, sourceWidth: 100, sourceHeight: 100 } }));
    // A box overlapping the cited crop is clamped to it; a disjoint box is dropped. Neither discards the review (crop-only coverage stays uncertain).
    expect(validateGeneralImageModelProposal(qualityProposal([seam], crop), { ...qualityRequest, qualityEvidence: crop, previews: crops })).toMatchObject({ kind: 'critique', verdict: 'uncertain', qualityEvidence: { findings: [{ ...seam, bbox: { x: 0.1, y: 0.1, width: 0.1, height: 0.1 } }] } });
    expect(validateGeneralImageModelProposal(qualityProposal([{ ...seam, bbox: { x: 0.5, y: 0.5, width: 0.2, height: 0.2 } }], crop), { ...qualityRequest, qualityEvidence: crop, previews: crops })).toMatchObject({ kind: 'critique', verdict: 'uncertain', qualityEvidence: { findings: [] } });
    expect(() => prepareGeneralImageModelContract({ ...qualityRequest, qualityEvidence: { ...qualityContext, taskId: 'other-task' } })).toThrow();
  });

  it('negotiates exactly once inside sourceComparison and rejects top-level injections', () => {
    const raw = qualityProposal([]);
    expect(() => validateGeneralImageModelProposal({ proposal: { ...raw.proposal, qualityEvidence: raw.proposal.sourceComparison.localizedEvidence } }, qualityRequest)).toThrow();
    expect(() => validateGeneralImageModelProposal(raw, { ...qualityRequest, qualityEvidence: undefined })).toThrow();
    const { localizedEvidence: _localized, ...legacyComparison } = raw.proposal.sourceComparison;
    const legacy = { proposal: { ...raw.proposal, sourceComparison: legacyComparison } };
    expect(() => validateGeneralImageModelProposal(legacy, qualityRequest)).toThrow();
    expect(validateGeneralImageModelProposal(legacy, { ...qualityRequest, qualityEvidence: undefined })).not.toHaveProperty('qualityEvidence');
    const oldContract = prepareGeneralImageModelContract({ ...qualityRequest, qualityEvidence: undefined });
    expect(JSON.stringify(oldContract.schema)).not.toContain('localizedEvidence'); expect(modelMetadata(oldContract)).not.toHaveProperty('qualityEvidence');
    expect(() => prepareGeneralImageModelContract({ ...qualityRequest, role: 'planner' })).toThrow();
  });

  it('surfaces partialApplicationReview evidence and requires addressing each surfaced finding while keeping disposition advisory', () => {
    const partialRequest: GeneralImageModelRequest = { ...qualityRequest };
    const islandComponent = {
      id: 'partial-island-1',
      kind: 'enclosed-unchanged-island' as const,
      pixelCount: 42,
      bbox: { x: 12, y: 14, width: 10, height: 10 },
      normalizedBbox: { x: 0.12, y: 0.14, width: 0.1, height: 0.1 },
      cropRect: { x: 0, y: 0, width: 100, height: 100 },
      meanCandidateDelta: 1.2,
      meanSourceToRefDelta: 4.5,
      meanCandidateToChangedDelta: 48.3,
      maxDistanceFromChanged: 4,
      insideEffectiveMaskPixels: 0,
    };
    const fringeComponent = {
      id: 'partial-fringe-1',
      kind: 'boundary-fringe' as const,
      pixelCount: 55,
      bbox: { x: 60, y: 10, width: 20, height: 4 },
      normalizedBbox: { x: 0.6, y: 0.1, width: 0.2, height: 0.04 },
      cropRect: { x: 0, y: 0, width: 100, height: 100 },
      meanCandidateDelta: 2.1,
      meanSourceToRefDelta: 5.2,
      meanCandidateToChangedDelta: 44.0,
      maxDistanceFromChanged: 2,
      insideEffectiveMaskPixels: 11,
    };
    const registered: RegisteredOutputPartialApplication = {
      taskId: qualityRequest.taskId,
      intentEpoch: qualityRequest.intentEpoch,
      outputId: 'output-1',
      sourceSha256: qualityContext.sourceSha256,
      candidatePixelDigest: qualityContext.candidateSha256,
      protectionMaskSha256: null,
      scopeDigest: 'e'.repeat(64),
      effectiveMaskSha256: null,
      diagnostics: {
        schema: 'partial-application-diagnostics-v1',
        advisoryOnly: true,
        width: 100,
        height: 100,
        changedThreshold: 14,
        unchangedThreshold: 6,
        changedPixelCount: 1200,
        filledHullPixelCount: 1242,
        effectiveMaskActivePixels: 1200,
        enclosedIslandCount: 1,
        enclosedIslandPixels: 42,
        boundaryFringeCount: 1,
        boundaryFringePixels: 55,
        enclosedIslands: [islandComponent],
        boundaryFringes: [fringeComponent],
        surfacedFindings: [islandComponent, fringeComponent],
        recommendedCropRects: [{ x: 0, y: 0, width: 100, height: 100 }],
      },
    };
    expect(bindVerifiedPartialApplicationReview(partialRequest, registered, () => true)).toBe(true);

    const contract = prepareGeneralImageModelContract(partialRequest);
    const metadata = modelMetadata(contract);
    expect(metadata.partialApplicationReview).toMatchObject({
      schema: 'partial-application-review-v1',
      advisoryOnly: true,
      enclosedIslandCount: 1,
      boundaryFringeCount: 1,
      surfacedFindings: [
        expect.objectContaining({ findingId: 'partial-island-1', kind: 'enclosed-unchanged-island', recommendedViewIds: ['view-0', 'view-1'] }),
        expect.objectContaining({ findingId: 'partial-fringe-1', kind: 'boundary-fringe', recommendedViewIds: ['view-0', 'view-1'] }),
      ],
    });
    expect(modelText(contract)).toContain('partialApplicationReview contains advisory worker-measured enclosed unchanged islands');
    // The count is a validator rule, not a per-capture schema value, so the critic schema stays cache-stable.
    expect(JSON.stringify(contract.schema)).not.toContain('"minItems":2,"maxItems":12');

    // Fewer findings than surfaced locations is a repairable invalid proposal; one finding that misses a surfaced box is not established
    expect(() => validateGeneralImageModelProposal(qualityProposal([]), partialRequest)).toThrow(expect.objectContaining({ reason: 'invalid-proposal', detail: expect.stringContaining('2 surfaced partial-application findings') }));
    expect(() => validateGeneralImageModelProposal(qualityProposal([seam]), partialRequest)).toThrow(expect.objectContaining({ reason: 'invalid-proposal' }));
    expect(validateGeneralImageModelProposal(qualityProposal([seam, seam]), partialRequest)).toMatchObject({ verdict: 'uncertain', uncertainReason: 'insufficient-evidence', metRequirementIds: [] });

    // Addressing both surfaced locations as defects with revise is accepted
    const islandFinding: GeneralImageQualityFinding = {
      ...seam,
      bbox: { x: 0.12, y: 0.14, width: 0.1, height: 0.1 },
      category: 'other',
      sourceObservation: 'White paint surrounds the door handle recess.',
      candidateObservation: 'The recess ring remains original white inside the teal door panel.',
    };
    const fringeFinding: GeneralImageQualityFinding = {
      ...seam,
      bbox: { x: 0.6, y: 0.1, width: 0.2, height: 0.04 },
      category: 'matte-edge',
      sourceObservation: 'The hood top edge is white paint against dark foliage.',
      candidateObservation: 'A thin white fringe remains along the top edge of the hood.',
    };
    expect(validateGeneralImageModelProposal(qualityUnmetProposal([islandFinding, fringeFinding]), partialRequest)).toMatchObject({
      verdict: 'revise',
      qualityEvidence: { findings: [islandFinding, fringeFinding] },
    });

    // Advisory: addressing surfaced locations as nonissues when they are valid source features is also permitted
    const validIsland: GeneralImageQualityFinding = {
      ...islandFinding,
      origin: 'intentional-or-valid',
      disposition: 'nonissue',
      severity: 'none',
      suggestedIntervention: 'none',
    };
    const validFringe: GeneralImageQualityFinding = {
      ...fringeFinding,
      origin: 'intentional-or-valid',
      disposition: 'nonissue',
      severity: 'none',
      suggestedIntervention: 'none',
    };
    expect(validateGeneralImageModelProposal(qualityProposal([validIsland, validFringe]), partialRequest)).toMatchObject({
      verdict: 'accept',
      qualityEvidence: { findings: [validIsland, validFringe] },
    });
  });
});

describe('REPAIR continuity and finding-scope guidance', () => {
  const continuity = 'When REPAIR has fewer and less severe open findings than the other reviewed candidates, continue from REPAIR instead of restarting from ORIGINAL or SOURCE; address one defect class per image-edit; restart only when REPAIR has a major or critical introduced finding.';
  const scope = 'A REPAIR image-edit changes only its open finding boxes (padded 12 px) plus a thin band (6-20 px) just outside the subject edge; a box outside that reach is refused before dispatch, so use CURRENT or SOURCE with a targetRegionId whose mask covers it.';
  it('appears only with an admitted REPAIR input and carries the same reach numbers as the repair restrictions copy', () => {
    const offered = modelText(prepareGeneralImageModelContract(repairRequest));
    expect(offered).toContain(continuity);
    expect(offered).toContain(scope);
    expect(offered).toMatch(/padded 12 px\) plus a thin band \(6-20 px\)/);
    for (const text of [prepareGeneralImageModelContract({ ...repairRequest, repairInput: undefined, previews: [] }).instructions, modelText(prepareGeneralImageModelContract(request))]) {
      expect(text).not.toContain(continuity);
      expect(text).not.toContain(scope);
    }
  });
  it('softens the planner role from a complete attempt to a focused step that keeps reviewed progress', () => {
    const text = modelText(prepareGeneralImageModelContract(request));
    expect(text).toContain('so make each candidate a focused step on the open findings that keeps progress already reviewed.');
    expect(text).not.toContain('a complete attempt at the open findings');
  });
});


it('asks for honest person-facing summaries in existing fields for both roles', () => {
  for (const role of ['planner', 'critic'] as const) {
    const instructions = prepareGeneralImageModelContract({ ...request, role }).instructions;
    expect(instructions).toContain('one short person-facing sentence');
    expect(instructions).toContain('past tense and second person where natural');
    expect(instructions).toContain('uncertainty');
    expect(instructions).toContain('existing');
    expect(instructions).toContain('kept');
    expect(instructions).not.toContain('Always claim the edit succeeded');
  }
});

describe('modelContract.layerProgram', () => {
  const scene: LayerProgramWireScene = {
    native: { width: 1000, height: 800 },
    working: { width: 1000, height: 800 },
    backdrop: 'plain',
    subject: { x: 150, y: 100, width: 500, height: 600 },
    tilt: 0.8,
    corners: ['bottom-right'],
    logoReference: false,
    upscale: true,
    markRemoval: true,
    localSkills: 'qualified',
    localSkillSegmentation: true,
    inpaintDonorAvailable: true,
    inpaintLamaAvailable: true,
    generativeEditAvailable: true,
    parts: [
      { pick: 1, id: 'subject', kind: 'product', label: 'Tan locker', box: { left: 1500, top: 1250, right: 6500, bottom: 8750 }, reliable: true },
      { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'White studio backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true },
      { pick: 3, id: 'corner_bottom_right', kind: 'mark', label: 'Corner badge', box: { left: 7800, top: 8200, right: 9800, bottom: 9800 }, reliable: true },
    ],
  };

  function makeRequest(
    layerProgram: GeneralImageLayerProgramContext,
    overrides: Partial<GeneralImageModelRequest> = {},
  ): GeneralImageModelRequest {
    return {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'lp-contract-task',
      intentEpoch: 0,
      role: 'planner',
      goal: 'Remove the corner badge and brighten the locker.',
      routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId,
      routing: { route: 'routine', reason: 'routine' },
      shareEvidence: true,
      planAllowed: false,
      imageServicesAllowed: false,
      maxImageCostMicros: 0,
      maxModelCostMicros: 200_000,
      previousProgram: null,
      feedback: '',
      userDirections: [],
      journal: [],
      observations: [],
      step: 1,
      requirements: [{ id: 'req-1', text: 'Remove the corner badge and brighten the locker.', status: 'open' }],
      remainingInspections: 0,
      remainingExperiments: 6,
      assets: [{ id: 'source', role: 'source', name: 'Locker', width: 1000, height: 800 }],
      previews: [
        renderGeneralImagePreviewFromBytes(
          1000,
          800,
          new Uint8Array(1000 * 800 * 4).fill(240),
          'source',
          'source',
          GENERAL_IMAGE_OPERATION_PREVIEW_EDGE,
        ),
      ],
      layerProgram,
      ...overrides,
    };
  }

  describe('modelContract LayerProgram integration', () => {
    it('names a rejected frame field without retaining the proposed value', () => {
      const request = makeRequest({ mode: 'plan', scene, refusedRungs: [] });
      const answer = { proposal: {
        kind: 'layer-program-plan', queries: [], pre: [], post: [], summary: 'Frame the product.',
        intent: [{ id: 'frame', layerId: 'reframe', say: 'Frame the product.' }],
        reframe: { kind: 'frame', width: 0, height: 0, square: true,
          margin: 'data:image/png;base64,PRIVATE', marginPixels: null, padding: 'auto' },
      } };
      expect(() => validateGeneralImageModelProposal(answer, request)).toThrow(expect.objectContaining({
        reason: 'invalid-proposal', diagnostic: { path: 'proposal.reframe.margin', reason: 'invalid-value' },
      }));
    });

    it('advertises and admits a deterministic studio shadow without an image service', () => {
      const request = makeRequest({ mode: 'plan', scene, refusedRungs: [] }, {
        goal: 'Give the product a soft studio shadow.', previews: [],
      });
      const prepared = prepareGeneralImageModelContract(request, true);
      expect(prepared.metadata).toContain('"studio-shadow"');
      const projected = projectAgyRequest(request);
      expect(projected.schemaText).toContain('"studio-shadow"');
      expect(Buffer.byteLength(projected.schemaText)).toBeLessThan(48_000);
      const answer = { proposal: {
        kind: 'layer-program-plan', queries: [], reframe: null, post: [], summary: request.goal,
        intent: [{ id: 'contact', layerId: 'shadow', say: request.goal }],
        pre: [{ id: 'shadow', kind: 'patch', where: { part: 'backdrop' }, detail: 'none',
          source: { op: 'studio-shadow', params: { light: 'top-front', strength: 0.5 } } }],
      } };
      expect(() => validateGeneralImageModelProposal(answer, request)).not.toThrow();
    });

    it('advertises and admits a selective marketplace crop without an image service', () => {
      const req = makeRequest({ mode: 'plan', scene: { ...scene, subject: null }, refusedRungs: [] },
        { goal: 'Crop tightly around the lock and window for a 4:5 detail photo.' });
      const prepared = prepareGeneralImageModelContract(req);
      expect(prepared.instructions).toContain('reframe.kind=crop');
      expect(JSON.stringify(prepared.schema)).toContain('"enum":["crop"]');
      const compact = projectAgyRequest(req);
      expect(compact.schemaText).toContain('"enum":["crop"]');
      expect(compact.schemaText.length).toBeLessThan(55 * 1024);
      const reframe = {
        kind: 'crop', width: 4, height: 5, native: true, margin: 0.04, padding: 'refuse',
        box: { left: 3500, top: 2000, right: 6000, bottom: 7800 },
      };
      expect(validateGeneralImageModelProposal({ proposal: {
        kind: 'layer-program-plan', queries: [], pre: [], post: [], reframe,
        intent: [{ id: 'crop', layerId: 'reframe', say: 'Crop around the lock and window.' }],
        summary: 'Crop to the selected detail.',
      } }, req)).toMatchObject({ reframe });
    });

    it('shares a compact ACP schema and tool prefix across photos and planner repairs', () => {
      const req = makeRequest({ mode: 'plan', scene, refusedRungs: [] });
      const plan = projectAgyRequest(req);
      const otherPlan = projectAgyRequest({ ...req, goal: 'Frame the cabinet.', previews: [] });
      expect(otherPlan.promptBlocks.slice(0, 2)).toEqual(plan.promptBlocks.slice(0, 2));
      expect(plan.schemaText.length).toBeLessThan(JSON.stringify(prepareGeneralImageModelContract(req).schema).length);
      expect(Buffer.byteLength(JSON.stringify(prepareGeneralImageModelContract(req).schema))).toBeLessThan(35 * 1024);
      expect(JSON.parse(plan.schemaText).$defs.layer.anyOf[0].properties.where).toEqual({ $ref: '#/$defs/matte' });
      const repair = projectAgyRequest(makeRequest({ mode: 'repair', scene, refusedRungs: [] }, { previews: [] }));
      expect(repair.systemAppend).toBe(plan.systemAppend);
      expect(repair.promptBlocks[0]).toEqual(plan.promptBlocks[0]);
      // A repair keeps the plan's layer and part-ref definitions; both mattes name part refs from $defs, and the repair's
      // offers the inner ring.
      const repairDefs = JSON.parse(repair.schemaText).$defs, planDefs = JSON.parse(plan.schemaText).$defs;
      expect(repairDefs.layer).toEqual(planDefs.layer);
      expect(repairDefs.ref).toEqual(planDefs.ref);
      expect(planDefs.matte.anyOf[0]).toEqual({ $ref: '#/$defs/ref' });
      expect(JSON.stringify(repairDefs.matte)).toContain('"px":{"anyOf":[{"type":"integer","minimum":-64,"maximum":-1}');
      // Instructions go before the per-task metadata so the shared prefix runs through them (es-planprompt).
      expect(repair.promptBlocks[3]).toMatchObject({ text: repair.stableMetadata });
      expect(repair.promptBlocks[2]).toMatchObject({ text: expect.stringContaining('Copy targetLayerId from repair.targetLayerId.') });
    });

    it.each(['plan', 'repair', 'diff'] as const)('gives %s turns positive, concrete protect-noun guidance', mode => {
      const request = projectAgyRequest(makeRequest({ mode, scene, refusedRungs: [] }));
      expect(request.promptBlocks[2]).toMatchObject({
        text: expect.stringContaining(COPY.protectNounGuidance),
      });
    });

    it('keeps the ACP visual review schema fixed while binding each request to its own layer IDs', () => {
      const makeReview = (id: string) => makeRequest({
        mode: 'review', scene, refusedRungs: [], review: { instructions: `Review ${id}.`, allowedLayerIds: [id] },
      }, { role: 'critic', routing: { route: 'critic', reason: 'critic' }, previews: [] });
      const first = projectAgyRequest(makeReview('first'));
      const second = projectAgyRequest(makeReview('second'));
      expect(second.systemAppend).toBe(first.systemAppend);
      expect(second.promptBlocks[0]).toEqual(first.promptBlocks[0]);
      expect(first.schemaText).not.toContain('first');
      expect(first.stableMetadata).toContain('"allowedLayerIds":["first"]');
      const text = first.promptBlocks.flatMap(block => block.type === 'text' ? [block.text] : []);
      expect(text[2]).toBe(first.stableMetadata);
      expect(text[1]).toContain('Copy findings[].l verbatim from allowedLayerIds');
      expect(text[1]).toContain('Review first.');
      expect(second.promptBlocks[1]).not.toEqual(first.promptBlocks[1]);
    });

    it('projects a focused review with bounded finding IDs and rejects invented resolutions', () => {
      const box = { left: 1000, top: 2000, right: 4000, bottom: 6000 };
      const req = makeRequest({
        mode: 'review', scene, refusedRungs: [],
        review: {
          instructions: 'Check only the repaired edge.', allowedLayerIds: ['patch'],
          deltaReview: {
            changedBox: box,
            openFindings: [{ findingId: 'f1', layerId: 'patch', primitive: 'seam', about: 'where', box, note: 'Halo.' }],
          },
        },
      }, {
        role: 'critic', routing: { route: 'critic', reason: 'critic' },
        requirements: [{ id: 'req-1', text: 'Remove the corner badge.' }],
        remainingExperiments: 0,
      });
      const parsed = parseGeneralImageModelRequest(req)!;
      expect(parsed).not.toBeNull();
      const projected = projectAgyRequest(parsed);
      expect(projected.stableMetadata).toContain('"findingId":"f1"');
      expect(projected.schemaText).toContain('"resolutions"');
      expect(Buffer.byteLength(projected.schemaText)).toBeLessThan(8_000);
      const answer = (findingId: string) => ({ proposal: {
        kind: 'layer-program-review', findings: [], summary: 'Repaired.', resolutions: [{ findingId, status: 'resolved' }],
      } });
      expect(() => validateGeneralImageModelProposal(answer('f1'), parsed)).not.toThrow();
      expect(() => validateGeneralImageModelProposal(answer('f2'), parsed)).toThrow();
    });

    it('isolates photo-specific planner guidance from the fixed ACP declarations', () => {
      const a = projectAgyRequest(makeRequest({ mode: 'plan', scene, refusedRungs: [] }));
      const b = projectAgyRequest(makeRequest({
        mode: 'plan', scene: { ...scene, corners: [], logoReference: false, inpaintLamaAvailable: true, hasUserMask: true },
        refusedRungs: ['source:fill'],
      }));
      expect(a.promptBlocks[0]).toEqual(b.promptBlocks[0]);
      expect(a.promptBlocks[0]).toMatchObject({ text: expect.stringContaining('Adjustment parameter declarations') });
      expect(a.schemaText).not.toBe(b.schemaText);
      expect(b.promptBlocks[3]).toMatchObject({ text: expect.stringContaining('"refusedRungs":["source:fill"]') });
      expect(b.promptBlocks[2]).toMatchObject({ text: expect.stringContaining('only when the person explicitly asks to edit the entire selection') });
    });

    it('prepares a stateless agy-compatible contract under 65 KiB schema limit and disables warm session reuse', () => {
      const req = makeRequest({ mode: 'plan', scene, refusedRungs: [] });
      const prepared = prepareGeneralImageModelContract(req);
      expect(prepared.instructions).toContain('LayerProgram');
      expect(prepared.previews).toHaveLength(1);
      // Must project cleanly through agyCliProtocol (enforces <= 65,536 byte schema limit).
      const projected = projectAgyRequest(req);
      expect(projected.imageCount).toBe(1);
      expect(Buffer.byteLength(projected.schemaText)).toBeLessThan(48_000);
      // Stateless enforcement: never reuse a warm append-only ACP session for LayerProgram turns.
      expect(resolveAgySessionKey(req, 'gemini-4-neon-low', 'low', projected.systemAppend)).toBeNull();
    });

    it('attempts a single removal over detail when reconstruction is unavailable', () => {
      const context = { mode: 'plan', scene, refusedRungs: [] } as const;
      const request = makeRequest(context, { goal: 'Remove the text over the textured surface.' });
      const local = prepareGeneralImageModelContract(request);
      expect(local.instructions).toContain('return layer-program-cannot-meet only if no available capability can satisfy the request');
      expect(local.instructions).not.toContain('Preserve the source in any region that would require unavailable reconstruction');
      const offered = prepareGeneralImageModelContract({ ...request, imageServicesAllowed: true });
      expect(offered.instructions).toContain('return layer-program-cannot-meet only if no available capability can satisfy the request');
    });

    it('tells the planner an attached artwork is already on the device and how to place it', () => {
      const context = { mode: 'plan', scene: { ...scene, logoReference: true }, refusedRungs: [] } as const;
      const attached = prepareGeneralImageModelContract(makeRequest(context, { goal: 'Replace the corner badge with the attached artwork.' }));
      expect(attached.instructions).toContain('{asset:"logo"}');
      expect(attached.instructions).toContain('do not ask for the artwork');
      expect(prepareGeneralImageModelContract(makeRequest(context)).instructions).not.toContain('do not ask for the artwork');
      expect(prepareGeneralImageModelContract(makeRequest({ mode: 'plan', scene, refusedRungs: [] })).instructions).not.toContain('{asset:"logo"}');
      expect(prepareGeneralImageModelContract(makeRequest({ mode: 'plan', scene: { ...scene, logoReference: true }, refusedRungs: ['source:asset'] })).instructions)
        .not.toContain('{asset:"logo"}');
    });

    it('offers generation for missing pixels only when the service is available and preserves local advice', () => {
      const request = makeRequest({ mode: 'plan', scene, refusedRungs: [] }, { imageServicesAllowed: true });
      const offered = prepareGeneralImageModelContract(request);
      expect(offered.instructions).toContain('photographic pixels that the input does not contain');
      expect(offered.instructions).toContain('use the deterministic on-device operation first');
      expect(offered.instructions).toContain('frame-extension');
      expect(prepareGeneralImageModelContract({ ...request, imageServicesAllowed: false }).instructions)
        .not.toContain('Choose a generative Source');
      expect(prepareGeneralImageModelContract({ ...request, layerProgram: { mode: 'plan', scene, refusedRungs: ['source:generative'] } }).instructions)
        .not.toContain('Choose a generative Source');
    });

    it('admits the planner’s batched grounding review only with shared overlay evidence and bounded picks', () => {
      const context: GeneralImageLayerProgramContext = {
        mode: 'review', scene, refusedRungs: [],
        review: {
          instructions: 'Identify the badges in the source.',
          allowedLayerIds: ['badge-a', 'badge-b'],
          groundingQuestions: [
            { queryId: 'question-a', layerId: 'badge-a', noun: 'old badge', candidates: [
              { pick: 2, label: 'Left badge', box: scene.parts[0]!.box },
              { pick: 3, label: 'Right badge', box: scene.parts[2]!.box },
            ] },
            { queryId: 'question-b', layerId: 'badge-b', noun: 'badge with blue lettering', candidates: [
              { pick: 3, label: 'Right badge', box: scene.parts[2]!.box },
              { pick: 4, label: 'Upper badge', box: scene.parts[0]!.box },
            ] },
          ],
        },
      };
      const base = makeRequest(context);
      const overlay = { ...base.previews[0]!, assetId: GENERAL_IMAGE_SCENE_OVERLAY_ASSET_ID };
      const request = { ...base, previews: [overlay] };
      expect(parseGeneralImageModelRequest(request)).not.toBeNull();
      expect(parseGeneralImageModelRequest({ ...request, shareEvidence: false })).toBeNull();
      expect(parseGeneralImageModelRequest({ ...request, previews: [] })).toBeNull();
      const prepared = prepareGeneralImageModelContract(request);
      expect(prepared.instructions).toContain('selectedPick');
      expect(projectAgyRequest(request).imageCount).toBe(1);
      const answer = (selectedPick: number | null) => ({
        proposal: {
          kind: 'layer-program-review', findings: [], summary: 'Grounding reviewed.',
          groundingPicks: [{ queryId: 'question-a', selectedPick }, { queryId: 'question-b', selectedPick: null }],
        },
      });
      expect(validateGeneralImageModelProposal(answer(2), request)).toMatchObject({
        groundingPicks: [{ queryId: 'question-a', selectedPick: 2 }, { queryId: 'question-b', selectedPick: null }],
      });
      expect(() => validateGeneralImageModelProposal(answer(4), request)).toThrow();
    });

    it('omits previews when shareEvidence is false', () => {
      const req = makeRequest({ mode: 'plan', scene, refusedRungs: [] }, { shareEvidence: false });
      const prepared = prepareGeneralImageModelContract(req);
      expect(prepared.previews).toHaveLength(0);
    });

    it('admits valid LayerProgram plan/repair/point/diff proposals and refuses disallowed generative sources', () => {
      const req = makeRequest({ mode: 'plan', scene, refusedRungs: [] }, { imageServicesAllowed: false });
      const validPlan = {
        proposal: {
          kind: 'layer-program-plan',
          intent: [{ id: 'int-1', say: 'Remove the corner badge.', layerId: 'l-badge' }],
          queries: [],
          pre: [{ id: 'l-badge', kind: 'patch', where: { pick: 3 }, protect: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' }],
          reframe: null,
          post: [],
          summary: 'Remove the corner badge cleanly.',
        },
      };
      const admitted = validateGeneralImageModelProposal(validPlan, req);
      expect(admitted.kind).toBe('layer-program-plan');

      const disallowedGen = {
        proposal: {
          kind: 'layer-program-plan',
          intent: [{ id: 'int-1', say: 'Replace badge generatively.', layerId: 'l-gen' }],
          queries: [],
          pre: [{ id: 'l-gen', kind: 'patch', where: { pick: 3 }, source: { generative: { prompt: 'Clean white corner', refs: [] } }, detail: 'none' }],
          reframe: null,
          post: [],
          summary: 'Generative fill.',
        },
      };
      expect(() => validateGeneralImageModelProposal(disallowedGen, req)).toThrow();
      expect(validateGeneralImageModelProposal(disallowedGen, { ...req, imageServicesAllowed: true }).kind).toBe('layer-program-plan');
    });

    it('includes scene-numbered-parts guidance and admits layer-program-diff under the 48 KiB schema budget when startingProgram is provided', () => {
      const startingProgram = {
        programId: 'lp-starting',
        sourceSha256: 'a'.repeat(64),
        intent: [{ id: 'int-1', say: 'Remove the corner badge.', layerId: 'l-badge' }],
        queries: [],
        pre: [{ id: 'l-badge', kind: 'patch' as const, where: { pick: 3 }, protect: { pick: 1 }, source: { fill: 'match-ring' as const }, detail: 'none' as const }],
        reframe: null,
        post: [],
        attempts: [],
        steerEpoch: 0,
      };
      const req = makeRequest({
        mode: 'plan',
        scene,
        refusedRungs: [],
        startingProgram,
        startingProgramInfo: {
          templateId: 'mem-badge-cleanup',
          name: 'Badge Cleanup',
          summary: 'Remove corner badge cleanly.',
          matchScore: 0.72,
          matchedRoles: ['subject', 'backdrop', 'corner-marks'],
        },
      }, {
        previews: [
          renderGeneralImagePreviewFromBytes(
            1000,
            800,
            new Uint8Array(1000 * 800 * 4).fill(240),
            'source',
            'source',
            GENERAL_IMAGE_OPERATION_PREVIEW_EDGE,
          ),
          renderGeneralImagePreviewFromBytes(
            1000,
            800,
            new Uint8Array(1000 * 800 * 4).fill(230),
            'scene-numbered-parts',
            'source',
            GENERAL_IMAGE_OPERATION_PREVIEW_EDGE,
          ),
        ],
      });
      const prepared = prepareGeneralImageModelContract(req);
      expect(prepared.instructions).toContain('scene-numbered-parts');
      expect(prepared.instructions).toContain('startingProgram');
      expect(prepared.instructions).toContain('use the diff to remove its layers and supply replacements');
      const projected = projectAgyRequest(req);
      expect(Buffer.byteLength(projected.schemaText)).toBeLessThan(48_000);

      const diffProposal = {
        proposal: {
          kind: 'layer-program-diff',
          intent: [{ id: 'int-2', say: 'Brighten the locker.', layerId: 'l-exp' }],
          queries: [],
          removeLayerIds: [],
          upsertPre: [
            { id: 'l-exp', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.25 }, opacity: 1 } },
          ],
          reframe: null,
          keepReframe: true,
          upsertPost: [],
          summary: 'Keep badge cleanup from memory and brighten the locker.',
        },
      };
      const admitted = validateGeneralImageModelProposal(diffProposal, req);
      expect(admitted.kind).toBe('layer-program-diff');
    });

    it('instructs diff-mode follow-up turns to ground structural-line protection queries', () => {
      const req = makeRequest({
        mode: 'diff',
        scene,
        refusedRungs: [],
        currentProgram: {
          programId: 'lp-diff-lines',
          sourceSha256: 'a'.repeat(64),
          steerEpoch: 0,
          intent: [{ id: 'i1', say: 'Fix the scratch.', layerId: 'fix-scratch' }],
          queries: [{ id: 'scratch-mark', query: { kind: 'mark-stroke', near: { left: 4960, top: 420, right: 5720, bottom: 640 } } }],
          pre: [{ id: 'fix-scratch', kind: 'patch', where: { part: 'scratch-mark' }, source: { inpaint: 'donor' }, detail: 'none' }],
          reframe: null,
          post: [],
          attempts: [],
        },
        steer: { direction: 'Too far, back off. Keep the door frame lines.', steerEpoch: 1 },
      });
      const prepared = prepareGeneralImageModelContract(req);
      expect(prepared.instructions).toContain('door frame lines');
      expect(prepared.instructions).toContain('protect');
    });

    it('guides the planner to use fit:mark and box when placing an attached mark on a larger surface', () => {
      const req = makeRequest({
        mode: 'plan',
        scene: { ...scene, logoReference: true },
        refusedRungs: [],
      }, { goal: 'Add the attached badge above the vents.' });
      const prepared = prepareGeneralImageModelContract(req);
      expect(prepared.instructions).toContain('fit:"mark"');
      expect(prepared.instructions).toContain('box');
      expect(prepared.instructions).toContain('fit:"contain"');
    });

    it('names the failing field when a layer-program-repair proposal fails parsing', () => {
      const req = makeRequest({
        mode: 'repair',
        scene,
        refusedRungs: [],
        currentProgram: {
          programId: 'lp-repair-diag',
          sourceSha256: 'a'.repeat(64),
          steerEpoch: 0,
          intent: [{ id: 'i1', say: 'Brighten.', layerId: 'l-1' }],
          queries: [],
          pre: [{ id: 'l-1', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.2 } } }],
          reframe: null,
          post: [],
          attempts: [],
        },
        repair: {
          targetLayerId: 'l-1',
          doubt: { layerId: 'l-1', primitive: 'edit-effect', about: 'what', box: null, from: 'review', gating: true, note: 'Too bright.' },
          triedRungs: [],
          frozenLayerIds: [],
          replayLayerIds: [],
        },
      });
      const outOfRange = {
        proposal: {
          kind: 'layer-program-repair',
          targetLayerId: 'l-1',
          queries: [],
          replacementLayers: [
            { id: 'l-1', kind: 'adjust', where: { pick: 1 }, protect: null, node: { type: 'exposure', params: { exposure: 12, blackLevel: null }, opacity: null } },
          ],
          reframe: null,
          summary: 'Reduce exposure.',
        },
      };
      let caught: unknown = null;
      try { validateGeneralImageModelProposal(outOfRange, req); } catch (error) { caught = error; }
      expect(caught).toMatchObject({
        reason: 'invalid-proposal',
        detail: 'layer-program-repair proposal does not parse (replacementLayers[0].node.params.exposure out of range -8..8)',
      });
    });

    it('does not tell the planner the person attached artwork when only machine-made references are present', () => {
      for (const machineId of ['collection-reference', 'edit_result', 'REPAIR', 'REPAIR_PARENT']) {
        const req = makeRequest({ mode: 'plan', scene: { ...scene, logoReference: true }, refusedRungs: [] }, {
          assets: [
            { id: 'source', role: 'source', name: 'Locker', width: 1000, height: 800 },
            { id: machineId, role: 'reference', name: 'Reference', width: 1000, height: 800 },
          ],
        });
        const prepared = prepareGeneralImageModelContract(req);
        expect(prepared.instructions).not.toContain('The person attached the artwork');
      }
    });
  });
});
