import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import {
  generalImageLayerProgramSchema,
  type GeneralImageLayerProgramContext,
  type LayerProgramWireScene,
} from '@/lib/automation/generalImage/layerProgramContract';
import type { Doubt, LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { generalImageOperationPlanSchema, type GeneralImageOperationScene } from '@/lib/automation/generalImage/operationRegistry';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { isRecord } from '@/lib/guards';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { CAPABILITY_AUTHORING_SCHEMA } from './capabilityAuthoringProvider';
import { compactCodexOutputSchema } from './codexCliOutputSchema';
import { prepareGeneralImageCollectionRepairModelContract } from './collectionRepairModelContract';
import { prepareGeneralImageCollectionSampleModelContract } from './collectionSampleSelectionModelContract';
import { geminiResponseSchemaFor } from './geminiProvider';
import { digestImageVariantSelectionRequest, prepareImageVariantSelectionContract } from './imageVariantSelectionModelContract';
import { installedMethodAuthoringCatalog, prepareMethodAuthoringContract } from './methodAuthoring';
import { prepareGeneralImageModelContract } from './modelContract';
import { GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_LIMITS } from '@/lib/automation/generalImage/collection/collectionSampleSelectionTypes';
import { GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA } from '@/lib/automation/generalImage/imageVariantTypes';
import { renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';

interface StrictWalkStats {
  readonly violations: string[];
  readonly objectCount: number;
  readonly refCount: number;
  readonly sawAssetPatch: boolean;
  readonly sawFrameExpand: boolean;
}

/** Walks a JSON Schema and enforces every strict structured-output invariant (OpenAI / Codex / Claude / Gemini). */
function auditStrictSchema(root: unknown, label: string): StrictWalkStats {
  const violations: string[] = [];
  let objectCount = 0;
  let refCount = 0;
  let sawAssetPatch = false;
  let sawFrameExpand = false;
  const defs = typeof root === 'object' && root !== null && !Array.isArray(root)
    && typeof (root as Record<string, unknown>).$defs === 'object' && (root as Record<string, unknown>).$defs !== null
    ? (root as Record<string, unknown>).$defs as Record<string, unknown>
    : {};

  if (typeof root !== 'object' || root === null || Array.isArray(root) || (root as Record<string, unknown>).type !== 'object') {
    violations.push(`${label} root must be type:object`);
  }
  if (typeof root === 'object' && root !== null && !Array.isArray(root) && Array.isArray((root as Record<string, unknown>).anyOf)) {
    violations.push(`${label} root must not use anyOf`);
  }

  const walk = (node: unknown, path: string, activeRefs: readonly string[]): void => {
    if (Array.isArray(node)) {
      node.forEach((child, index) => walk(child, `${path}[${index}]`, activeRefs));
      return;
    }
    if (typeof node !== 'object' || node === null) return;
    const record = node as Record<string, unknown>;
    if (typeof record.$ref === 'string') {
      refCount += 1;
      const match = /^#\/\$defs\/([A-Za-z0-9_-]+)$/.exec(record.$ref);
      const name = match?.[1];
      if (!name || !(name in defs)) {
        violations.push(`${path} unresolved $ref ${record.$ref}`);
      } else if (activeRefs.includes(name)) {
        violations.push(`${path} cyclic $ref ${record.$ref}`);
      }
      return;
    }
    if (record.type === 'object' || (typeof record.properties === 'object' && record.properties !== null)) {
      objectCount += 1;
      if (record.additionalProperties !== false) {
        violations.push(`${path} missing additionalProperties:false`);
      }
      if (typeof record.properties === 'object' && record.properties !== null) {
        const props = record.properties as Record<string, unknown>;
        const required = Array.isArray(record.required) ? record.required : [];
        const keys = Object.keys(props);
        for (const key of keys) {
          if (!required.includes(key)) violations.push(`${path}.${key} missing from required`);
          if (key === 'asset' && 'fit' in props) sawAssetPatch = true;
          if (key === 'expand' && 'padding' in props && required.includes('expand') && isRecord(props.square)
            && props.square.type === 'boolean' && Array.isArray(props.square.enum)
            && props.square.enum.length === 1 && props.square.enum[0] === false) sawFrameExpand = true;
        }
        for (const reqKey of required) {
          if (typeof reqKey !== 'string' || !(reqKey in props)) {
            violations.push(`${path} required contains unknown key ${String(reqKey)}`);
          }
        }
        for (const [key, child] of Object.entries(props)) {
          walk(child, `${path}.properties.${key}`, activeRefs);
        }
      }
    }
    for (const [key, child] of Object.entries(record)) {
      if (key === 'properties' || key === 'enum' || key === 'const' || key === 'required') continue;
      if (key === '$defs' && typeof child === 'object' && child !== null) {
        for (const [defName, defSchema] of Object.entries(child as Record<string, unknown>)) {
          walk(defSchema, `${path}.$defs.${defName}`, [...activeRefs, defName]);
        }
      } else {
        walk(child, `${path}.${key}`, activeRefs);
      }
    }
  };

  walk(root, label, []);
  return { violations, objectCount, refCount, sawAssetPatch, sawFrameExpand };
}

const fullScene: LayerProgramWireScene = {
  native: { width: 4000, height: 3000 },
  working: { width: 1024, height: 768 },
  backdrop: 'plain',
  subject: { x: 100, y: 100, width: 600, height: 500 },
  tilt: 1.2,
  corners: ['top-left', 'top-right', 'bottom-left', 'bottom-right'],
  logoReference: true,
  toneReference: true,
  upscale: true,
  perspective: true,
  markRemoval: true,
  localSkills: 'qualified',
  localSkillSegmentation: true,
  inpaintDonorAvailable: true,
  inpaintLamaAvailable: true,
  generativeEditAvailable: true,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Product', box: { left: 1000, top: 1000, right: 9000, bottom: 9000 }, reliable: true },
    { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'Backdrop', box: { left: 0, top: 0, right: 10_000, bottom: 10_000 }, reliable: true },
    { pick: 3, id: 'corner_bottom_right', kind: 'mark', label: 'Badge', box: { left: 7800, top: 8000, right: 9800, bottom: 9800 }, reliable: true },
  ],
};

const sampleProgram: LayerProgram = {
  programId: 'strict-guard-prog',
  sourceSha256: 'a'.repeat(64),
  steerEpoch: 0,
  intent: [{ id: 'i-1', say: 'Replace badge.', layerId: 'l-1' }],
  queries: [],
  pre: [{ id: 'l-1', kind: 'patch', where: { pick: 3 }, source: { asset: 'logo', fit: 'contain' }, detail: 'none' }],
  reframe: null,
  post: [],
  attempts: [],
};

const geometryProgram: LayerProgram = {
  ...sampleProgram,
  reframe: { kind: 'crop', box: { left: 1000, top: 500, right: 7000, bottom: 9500 }, width: 0, height: 0, margin: 0.05, padding: 'auto' },
};

const sampleDoubt: Doubt = {
  layerId: 'l-1', primitive: 'seam', about: 'what', box: null, from: 'review', gating: true, note: 'Visible seam.',
};

function makeBaseRequest(overrides: Partial<GeneralImageModelRequest> = {}): GeneralImageModelRequest {
  return {
    version: GENERAL_IMAGE_PROTOCOL,
    taskId: 'strict-schema-guard',
    intentEpoch: 0,
    role: 'planner',
    goal: 'Replace the corner badge with the attached logo and frame square.',
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId,
    routing: { route: 'routine', reason: 'routine' },
    shareEvidence: true,
    planAllowed: true,
    imageServicesAllowed: true,
    maxImageCostMicros: 500_000,
    maxModelCostMicros: 200_000,
    previousProgram: null,
    feedback: '',
    userDirections: [],
    journal: [],
    observations: [],
    step: 1,
    requirements: [{ id: 'req-1', text: 'Replace the badge.', status: 'open' }],
    remainingInspections: 2,
    remainingExperiments: 4,
    assets: [
      { id: 'source', role: 'source', name: 'Photo', width: 1024, height: 768 },
      { id: 'ref-logo', role: 'reference', name: 'logo.png', width: 256, height: 128 },
    ],
    previews: [],
    ...overrides,
  };
}

describe('strict structured-output schema guard across all worker schemas', () => {
  it('guides the default planner to include the kept corner logo in a subject frame', () => {
    const request = makeBaseRequest({ layerProgram: { mode: 'plan', scene: fullScene, refusedRungs: [] } });
    const { instructions } = prepareGeneralImageModelContract(request);
    expect(instructions).toMatch(/square=true, margin as a fraction, width=height=0, marginPixels=null, expand=null/);
    expect(instructions).toMatch(/union of the product pick and any kept corner logo/);
    expect(instructions).toMatch(/expand only for fixed pixel padding with square=false and no subject or margin/);
  });

  it('audits every LayerProgram mode (plan, startingProgram diff, diff, repair, repair-findings, point, review, rank) plus Codex compaction and Gemini conversion', () => {
    const contexts: readonly [string, GeneralImageLayerProgramContext][] = [
      ['plan', { mode: 'plan', scene: fullScene, refusedRungs: [] }],
      ['plan-narrow', { mode: 'plan', scene: fullScene, narrowAdjustSubset: true, refusedRungs: [] }],
      ['plan-starting', { mode: 'plan', scene: fullScene, startingProgram: sampleProgram, refusedRungs: [] }],
      ['diff', { mode: 'diff', scene: fullScene, currentProgram: sampleProgram, steer: { direction: 'Add margin.', steerEpoch: 1 }, refusedRungs: [] }],
      ['repair', { mode: 'repair', scene: fullScene, currentProgram: sampleProgram, repair: { targetLayerId: 'l-1', doubt: sampleDoubt, triedRungs: [], frozenLayerIds: [], replayLayerIds: [] }, refusedRungs: [] }],
      ['repair-findings', { mode: 'repair', scene: fullScene, currentProgram: sampleProgram, repair: { targetLayerId: 'l-1', doubt: sampleDoubt, openFindings: [{ findingId: 'f-1', targetLayerId: 'l-1', doubt: sampleDoubt }], triedRungs: [], frozenLayerIds: [], replayLayerIds: [] }, refusedRungs: [] }],
      // tl3-repairscope: only a geometry-family repair (a reframe target) offers a reframe, so frame expand is audited there.
      ['repair-geometry', { mode: 'repair', scene: fullScene, currentProgram: geometryProgram, repair: { targetLayerId: 'reframe', doubt: { ...sampleDoubt, layerId: 'reframe' }, triedRungs: [], frozenLayerIds: [], replayLayerIds: [] }, refusedRungs: [] }],
      ['repair-findings-geometry', { mode: 'repair', scene: fullScene, currentProgram: geometryProgram, repair: { targetLayerId: 'reframe', doubt: { ...sampleDoubt, layerId: 'reframe' }, openFindings: [{ findingId: 'f-1', targetLayerId: 'reframe', doubt: { ...sampleDoubt, layerId: 'reframe' } }], triedRungs: [], frozenLayerIds: [], replayLayerIds: [] }, refusedRungs: [] }],
      ['point', { mode: 'point', scene: fullScene, point: { queryId: 'q-1', query: { kind: 'find', noun: 'badge', count: 'one' }, candidatePicks: [{ pick: 3, label: 'Badge', box: { left: 7800, top: 8000, right: 9800, bottom: 9800 } }] }, refusedRungs: [] }],
      ['point-empty', { mode: 'point', scene: fullScene, point: { queryId: 'q-1', query: { kind: 'find', noun: 'badge', count: 'one' }, candidatePicks: [] }, refusedRungs: [] }],
      ['review', { mode: 'review', scene: fullScene, review: { instructions: 'Review draft.', allowedLayerIds: ['l-1'] }, refusedRungs: [] }],
      ['review-delta-grounding', {
        mode: 'review', scene: fullScene, refusedRungs: [],
        review: {
          instructions: 'Review repair.', allowedLayerIds: ['l-1'],
          deltaReview: { openFindings: [{ findingId: 'f-1', layerId: 'l-1', primitive: 'seam', about: 'what', box: null, note: 'Edge.' }], changedBox: { left: 0, top: 0, right: 2000, bottom: 2000 } },
          groundingQuestions: [{ queryId: 'q-1', layerId: 'l-1', noun: 'badge', candidates: [{ pick: 3, label: 'Badge', box: { left: 7800, top: 8000, right: 9800, bottom: 9800 } }] }],
        },
      }],
      ['review-rank', { mode: 'review', scene: fullScene, review: { instructions: 'Rank A/B.', allowedLayerIds: ['l-1'], candidateLabels: ['A', 'B'], candidateRejections: true }, refusedRungs: [] }],
    ];

    let totalObjects = 0;
    let assetPatchHits = 0;
    let frameExpandHits = 0;
    let compactedMaximum = 0;
    const sizes: { name: string; bytes: number; compactedBytes: number }[] = [];
    const allViolations: string[] = [];

    for (const [name, ctx] of contexts) {
      for (const imageServicesAllowed of [false, true]) {
        const schema = generalImageLayerProgramSchema(ctx, imageServicesAllowed, false);
        const serialized = JSON.stringify(schema);
        expect(Buffer.byteLength(serialized), `${name}:${String(imageServicesAllowed)} bytes`).toBeLessThan(35 * 1024);

        const stats = auditStrictSchema(schema, `${name}:${String(imageServicesAllowed)}`);
        totalObjects += stats.objectCount;
        if (stats.sawAssetPatch) assetPatchHits += 1;
        if (stats.sawFrameExpand) frameExpandHits += 1;
        allViolations.push(...stats.violations);

        const compactedText = compactCodexOutputSchema(schema, serialized);
        const compactedBytes = Buffer.byteLength(compactedText);
        compactedMaximum = Math.max(compactedMaximum, compactedBytes);
        sizes.push({ name: `${name}:${String(imageServicesAllowed)}`, bytes: Buffer.byteLength(serialized), compactedBytes });
        const compacted = JSON.parse(compactedText) as unknown;
        allViolations.push(...auditStrictSchema(compacted, `${name}:${String(imageServicesAllowed)}:codex`).violations);

        // Verify Gemini's OpenAPI converter resolves every $ref cleanly without throwing.
        const geminiSchema = geminiResponseSchemaFor(schema, 'openapi');
        expect(geminiSchema).toBeTruthy();
        expect(JSON.stringify(geminiSchema)).not.toContain('$ref');
      }
    }

    console.info('LayerProgram schema inventory', JSON.stringify({ sizes, compactedMaximum, frameExpandHits }));
    expect(sizes).toHaveLength(26);
    expect(allViolations).toEqual([]);
    // Prove the guard actually exercised asset-patch, frame-expand, and hundreds of strict object nodes.
    expect(totalObjects).toBeGreaterThan(200);
    expect(assetPatchHits).toBeGreaterThanOrEqual(12);
    expect(frameExpandHits).toBeGreaterThanOrEqual(12);
  });

  it('audits non-LayerProgram strict schemas sent to OpenAI / Codex / Gemini (operationPlan, legacy planner/critic, collection repair/sample, variant selection, method & capability authoring)', async () => {
    const opScene: GeneralImageOperationScene = {
      native: { width: 1024, height: 768 },
      working: { width: 1024, height: 768 },
      backdrop: 'plain',
      subject: { x: 100, y: 100, width: 600, height: 500 },
      tilt: 1,
      corners: ['bottom-right'],
      logoReference: true,
      upscale: true,
      markRemoval: true,
      localSkills: 'qualified',
      localSkillSegmentation: true,
    };

    const sheetW = GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_LIMITS.cellWidth * GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_LIMITS.columns;
    const sheetH = GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_LIMITS.cellHeight;
    const samplePng = renderGeneralImagePreviewFromBytes(sheetW, sheetH, new Uint8Array(sheetW * sheetH * 4).fill(200), 'sheet', 'source', Math.max(sheetW, sheetH));
    const tinyPng = renderGeneralImagePreviewFromBytes(4, 4, new Uint8Array(64).fill(180), 'src', 'source', 4);
    const candA = renderGeneralImagePreviewFromBytes(4, 4, new Uint8Array(64).fill(180), 'cand-a', 'candidate', 4);
    const candB = renderGeneralImagePreviewFromBytes(4, 4, new Uint8Array(64).fill(180), 'cand-b', 'candidate', 4);

    const collectionRepairContract = prepareGeneralImageCollectionRepairModelContract({
      taskId: 'repair-1',
      intentEpoch: 0,
      routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId,
      model: GENERAL_IMAGE_TEST_POLICY.routine.model,
      modelCeilingMicros: 100_000,
      goal: 'Match brightness.',
      visualRequirements: [{ id: 'r1', text: 'Brighter.' }],
      method: { name: 'Tone', purpose: 'Adjust', appliesWhen: 'Always', excludes: '' },
      parameters: [{ name: 'exposure', min: -1, max: 1, current: 0 }],
      negative: { verdict: 'revise', summary: 'Too dark.', issues: ['Dark'] },
      previews: {
        source: tinyPng,
        rejectedResult: candA,
      },
    });

    const collectionSampleContract = prepareGeneralImageCollectionSampleModelContract({
      selectionId: 'sel-1',
      routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId,
      model: GENERAL_IMAGE_TEST_POLICY.routine.model,
      modelCeilingMicros: 100_000,
      goal: 'Pick representative product.',
      visualRequirements: [{ id: 'r1', text: 'Clear product.' }],
      method: { name: 'Studio', purpose: 'Clean', appliesWhen: 'Products', excludes: '', parameters: [] },
      sheet: {
        width: samplePng.width,
        height: samplePng.height,
        dataUrl: samplePng.dataUrl,
        cells: [
          { index: 0, x: 0, y: 0, width: GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_LIMITS.cellWidth, height: GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_LIMITS.cellHeight },
        ],
      },
    });

    const makeCoverage = () => ({
      individualFullView: true, nativeDetail: false, wholeNativeView: false,
      nativeDetailRects: [], sheetTriage: false, detailUnavailable: true,
    });
    const variantBase = {
      version: GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA,
      taskId: 'var-1',
      intentEpoch: 0,
      batchId: 'batch-1',
      selectionId: 'sel-var-1',
      routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId,
      goal: 'Pick best draft.',
      userDirections: [],
      requirements: [{ id: 'r1', text: 'Clean seam.' }],
      source: tinyPng,
      candidates: [
        { alias: 'cand-a', coverage: makeCoverage(), detailAvailability: 'unavailable' as const, preview: candA },
        { alias: 'cand-b', coverage: makeCoverage(), detailAvailability: 'unavailable' as const, preview: candB },
      ],
      maxModelCostMicros: 100_000,
    };
    const variantContract = prepareImageVariantSelectionContract({
      ...variantBase,
      requestDigest: digestImageVariantSelectionRequest(variantBase),
    });

    const catalog = await installedMethodAuthoringCatalog();
    const samples = [
      { id: 's1', role: 'sample' as const, width: 4, height: 4, dataUrl: tinyPng.dataUrl },
      { id: 's2', role: 'sample' as const, width: 4, height: 4, dataUrl: tinyPng.dataUrl },
      { id: 's3', role: 'sample' as const, width: 4, height: 4, dataUrl: tinyPng.dataUrl },
    ];
    const methodContract = prepareMethodAuthoringContract(
      {
        runId: 'strict-guard-method',
        recipient: 'openai',
        request: 'Square white studio product shots.',
        references: '',
        samples,
        catalog,
        capMicros: 100_000,
        expiresAt: Date.now() + 60_000,
      },
      samples,
      'generation',
    );

    const schemas: readonly [string, unknown][] = [
      ['operation-plan', generalImageOperationPlanSchema(opScene)],
      ['legacy-planner', prepareGeneralImageModelContract(makeBaseRequest()).schema],
      ['legacy-critic', prepareGeneralImageModelContract(makeBaseRequest({ role: 'critic', routing: { route: 'critic', reason: 'critic' }, planAllowed: false, imageServicesAllowed: false })).schema],
      ['collection-repair', collectionRepairContract.schema],
      ['collection-sample', collectionSampleContract.schema],
      ['image-variant-selection', variantContract.schema],
      ['method-authoring', methodContract.schema],
      ['capability-authoring', CAPABILITY_AUTHORING_SCHEMA],
    ];

    const violations: string[] = [];
    let walkedObjects = 0;
    for (const [name, schema] of schemas) {
      const serialized = JSON.stringify(schema);
      expect(Buffer.byteLength(serialized), `${name} bytes`).toBeLessThan(65_536);
      const stats = auditStrictSchema(schema, name);
      walkedObjects += stats.objectCount;
      violations.push(...stats.violations);
    }
    expect(violations).toEqual([]);
    expect(walkedObjects).toBeGreaterThan(25);
  });
});
