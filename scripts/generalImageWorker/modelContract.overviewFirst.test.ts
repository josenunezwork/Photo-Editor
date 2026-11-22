import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImagePreview } from '@/lib/automation/generalImage/types';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import {
  evaluateGeneralImageFineDetailInspection,
  prepareGeneralImageModelContract,
  validateGeneralImageModelProposal,
  type GeneralImagePreparedModelPreview,
} from './modelContract';
import { bindVerifiedOverlayPlateReview } from './workingInputReview';

interface BenchTaskSpec {
  readonly id: string;
  readonly category: string;
  readonly prompt: string;
  readonly referencePhotoPaths?: readonly string[];
}

const BENCH_TASKS: readonly BenchTaskSpec[] = (JSON.parse(
  readFileSync(new URL('../engine-eval/tasks.json', import.meta.url), 'utf8'),
) as { readonly tasks: readonly BenchTaskSpec[] }).tasks;

/** Representative frame sizes matching the 13 bench photographs in scripts/engine-eval/tasks.json. */
const TASK_DIMENSIONS: Readonly<Record<string, readonly [number, number]>> = {
  'T1-glass': [1380, 698],
  'T2-composite': [1380, 698],
  'T3-mailbox-text-02': [1000, 1000],
  'T4-mailbox-text-04': [1000, 1000],
  'T5-mailbox-text-39': [1000, 1000],
  'T6-badge-55': [320, 320],
  'T7-badge-57': [320, 320],
  'T8-badge-65': [320, 320],
  'T9-upscale-01': [320, 320],
  'T10-upscale-02': [320, 320],
  'T11-recolor-92': [1000, 1000],
  'T12-recolor-95': [1000, 1000],
  'T13-glass-reference': [1380, 698],
};

/** Deterministic patterned PNG generator (high enough entropy to reflect realistic PNG compression ratios). */
const pngCache = new Map<string, string>();
function patternedPng(width: number, height: number, seed: number): string {
  const key = `${width}x${height}:${seed}`;
  const hit = pngCache.get(key);
  if (hit) return hit;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const hash = ((x * 73 + y * 137 + seed * 977) ^ ((x >> 2) * 31 + (y >> 2) * 53)) & 0xff;
      rgba[i] = (hash + ((x * 255) / Math.max(1, width))) & 0xff;
      rgba[i + 1] = ((hash >> 1) + ((y * 255) / Math.max(1, height))) & 0xff;
      rgba[i + 2] = (hash ^ seed) & 0xff;
      rgba[i + 3] = 255;
    }
  }
  const url = `data:image/png;base64,${Buffer.from(encodeRgba8Png({ width, height, data: rgba })).toString('base64')}`;
  pngCache.set(key, url);
  return url;
}

function fitPreviewDimensions(width: number, height: number, maxEdge = 512): readonly [number, number] {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

/** Provider image token estimators matching OpenAI high/low, Anthropic Claude, and Gemini tiling rules. */
function estimateOpenAiImageTokens(width: number, height: number, detail: 'low' | 'high' = 'high'): number {
  if (detail === 'low') return 85;
  const tiles = Math.ceil(width / 512) * Math.ceil(height / 512);
  return 85 + 170 * tiles;
}
function estimateClaudeImageTokens(width: number, height: number): number {
  return Math.ceil((width * height) / 750);
}
function estimateGeminiImageTokens(width: number, height: number): number {
  if (width <= 384 && height <= 384) return 258;
  return 258 * Math.ceil(width / 768) * Math.ceil(height / 768);
}

interface RequestMetrics {
  readonly imageCount: number;
  readonly imageBase64Bytes: number;
  readonly openAiImageTokens: number;
  readonly claudeImageTokens: number;
  readonly geminiImageTokens: number;
  readonly textTokens: number;
}

interface ParsedPreviewMeta {
  readonly width: number;
  readonly height: number;
  readonly kind?: string;
  readonly layout?: string;
  readonly role?: string;
  readonly assetId?: string;
  readonly aliases?: readonly string[];
}

function parsePreviewMeta(preview: GeneralImagePreparedModelPreview): ParsedPreviewMeta {
  return JSON.parse(preview.metadata) as ParsedPreviewMeta;
}

function measurePreparedPreviews(
  previews: readonly GeneralImagePreparedModelPreview[],
  textChars: number,
): RequestMetrics {
  let imageBase64Bytes = 0;
  let openAiImageTokens = 0;
  let claudeImageTokens = 0;
  let geminiImageTokens = 0;
  for (const preview of previews) {
    const meta = parsePreviewMeta(preview);
    imageBase64Bytes += preview.dataUrl.length;
    openAiImageTokens += estimateOpenAiImageTokens(meta.width, meta.height, preview.detail ?? 'high');
    claudeImageTokens += estimateClaudeImageTokens(meta.width, meta.height);
    geminiImageTokens += estimateGeminiImageTokens(meta.width, meta.height);
  }
  return {
    imageCount: previews.length,
    imageBase64Bytes,
    openAiImageTokens,
    claudeImageTokens,
    geminiImageTokens,
    textTokens: Math.ceil(textChars / 4),
  };
}

function measureRawPreviews(
  previews: readonly Pick<GeneralImagePreview, 'width' | 'height' | 'dataUrl'>[],
  textChars: number,
): RequestMetrics {
  let imageBase64Bytes = 0;
  let openAiImageTokens = 0;
  let claudeImageTokens = 0;
  let geminiImageTokens = 0;
  for (const preview of previews) {
    imageBase64Bytes += preview.dataUrl.length;
    openAiImageTokens += estimateOpenAiImageTokens(preview.width, preview.height, 'high');
    claudeImageTokens += estimateClaudeImageTokens(preview.width, preview.height);
    geminiImageTokens += estimateGeminiImageTokens(preview.width, preview.height);
  }
  return {
    imageCount: previews.length,
    imageBase64Bytes,
    openAiImageTokens,
    claudeImageTokens,
    geminiImageTokens,
    textTokens: Math.ceil(textChars / 4),
  };
}

function baseRequest(task: BenchTaskSpec, role: 'planner' | 'critic', overrides: Partial<GeneralImageModelRequest> = {}): GeneralImageModelRequest {
  const [width, height] = TASK_DIMENSIONS[task.id]!;
  const hasRef = (task.referencePhotoPaths?.length ?? 0) > 0;
  const [pw, ph] = fitPreviewDimensions(width, height, 512);
  const sourcePreview: GeneralImagePreview = { assetId: 'source', role: 'source', width: pw, height: ph, dataUrl: patternedPng(pw, ph, 11) };
  const refPreview: GeneralImagePreview | null = hasRef
    ? { assetId: 'ref-1', role: 'reference', width: 512, height: 512, dataUrl: patternedPng(512, 512, 29) }
    : null;
  const candidatePreview: GeneralImagePreview = { assetId: 'candidate-1', role: 'candidate', width: pw, height: ph, dataUrl: patternedPng(pw, ph, 17) };
  return {
    version: GENERAL_IMAGE_PROTOCOL,
    taskId: `task-${task.id}`,
    intentEpoch: 0,
    role,
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId,
    routing: role === 'critic' ? { route: 'expert-critic', reason: 'generative-review' } : { route: 'routine', reason: 'routine' },
    maxModelCostMicros: 1_000_000,
    planAllowed: false,
    goal: task.prompt,
    assets: [
      { id: 'source', name: 'source.png', role: 'source', width, height },
      ...(hasRef ? [{ id: 'ref-1', name: 'reference.png', role: 'reference' as const, width: 1000, height: 1000 }] : []),
    ],
    journal: [],
    previews: role === 'critic'
      ? [sourcePreview, candidatePreview, ...(refPreview ? [refPreview] : [])]
      : [sourcePreview, ...(refPreview ? [refPreview] : [])],
    feedback: '',
    previousProgram: null,
    remainingExperiments: 8,
    imageServicesAllowed: role === 'planner',
    maxImageCostMicros: 500_000,
    shareEvidence: true,
    remainingInspections: 2,
    observations: [],
    userDirections: [],
    requirements: [{ id: 'req-1', text: task.prompt, status: 'open' }],
    step: 1,
    ...overrides,
  };
}

function validAcceptCritique(requirementIds: readonly string[] = ['req-1']): { proposal: Record<string, unknown> } {
  return {
    proposal: {
      kind: 'critique',
      verdict: 'accept',
      uncertainReason: undefined,
      summary: 'Completed the requested edit cleanly.',
      issues: [],
      metRequirementIds: [...requirementIds],
      unmetRequirementIds: [],
      sourceComparison: {
        revision: 'source-comparison-v2',
        reviewScope: 'individual-item',
        edgeEvidence: 'sufficient',
        requirements: requirementIds.map(requirementId => ({
          requirementId,
          sourceObservation: 'Observed original target region.',
          candidateObservation: 'Observed updated target region.',
          result: 'met',
        })),
        preservation: {
          sourceLandmarks: ['Original product structure and surrounding background'],
          candidateDifferences: ['Only the requested target area changed cleanly'],
          result: 'preserved',
        },
      },
    },
  };
}

function validReviseCritique(requirementIds: readonly string[] = ['req-1']): { proposal: Record<string, unknown> } {
  return {
    proposal: {
      kind: 'critique',
      verdict: 'revise',
      uncertainReason: undefined,
      summary: 'Visible defect remains on the target area.',
      issues: ['Residual artifact visible on the target area.'],
      metRequirementIds: [],
      unmetRequirementIds: [...requirementIds],
      sourceComparison: {
        revision: 'source-comparison-v2',
        reviewScope: 'individual-item',
        edgeEvidence: 'sufficient',
        requirements: requirementIds.map(requirementId => ({
          requirementId,
          sourceObservation: 'Observed original target region.',
          candidateObservation: 'Target still shows a visible defect.',
          result: 'unmet',
        })),
        preservation: {
          sourceLandmarks: ['Original product structure'],
          candidateDifferences: ['Defect remains visible in overview'],
          result: 'preserved',
        },
      },
    },
  };
}

it('passes judge-sized whole images and native crop pairs through request admission and worker preparation', () => {
  const task = BENCH_TASKS.find(item => item.id === 'T1-glass')!;
  const request = baseRequest(task, 'critic', { requirements: [{ id: 'req-1', text: 'Add depth behind the glass' }] });
  const [width, height] = fitPreviewDimensions(1380, 698, 1024);
  const whole = request.previews.map((preview, index) => ({ ...preview, width, height, dataUrl: patternedPng(width, height, index) }));
  const crop = { x: 25, y: 60, width: 128, height: 128, sourceWidth: 1380, sourceHeight: 698 };
  const detail = whole.map((preview, index) => ({ ...preview, width: crop.width, height: crop.height, dataUrl: patternedPng(crop.width, crop.height, index), crop }));
  const admitted = parseGeneralImageModelRequest({ ...request, previews: [...whole, ...detail] });
  expect(admitted).not.toBeNull();
  const prepared = prepareGeneralImageModelContract(admitted!);
  expect(prepared.previews.map(preview => preview.dataUrl)).toEqual([...whole, ...detail].map(preview => preview.dataUrl));
  expect(prepared.previews.map(preview => parsePreviewMeta(preview).width)).toEqual([1024, 1024, 128, 128]);
  expect(parseGeneralImageModelRequest({ ...baseRequest(task, 'planner'), previews: whole.slice(0, 1) })).toBeNull();
});

describe('overview-first request size across all 13 bench tasks', () => {
  it('reduces critic Turn 1 and repair planner bytes and estimated image tokens on every downsampled bench task', () => {
    expect(BENCH_TASKS).toHaveLength(13);

    for (const task of BENCH_TASKS) {
      const [width, height] = TASK_DIMENSIONS[task.id]!;
      const downsampled = Math.max(width, height) > 512;
      const [pw, ph] = fitPreviewDimensions(width, height, 512);
      const hasRef = (task.referencePhotoPaths?.length ?? 0) > 0;
      const sourcePreview: GeneralImagePreview = { assetId: 'source', role: 'source', width: pw, height: ph, dataUrl: patternedPng(pw, ph, 11) };
      const candidatePreview: GeneralImagePreview = { assetId: 'candidate-1', role: 'candidate', width: pw, height: ph, dataUrl: patternedPng(pw, ph, 17) };
      const refPreview: GeneralImagePreview | null = hasRef
        ? { assetId: 'ref-1', role: 'reference', width: 512, height: 512, dataUrl: patternedPng(512, 512, 29) }
        : null;

      // BEFORE Critic Turn 1: separate 512 px source + candidate + 3 auto target crop pairs (for downsampled) + 4 region overlays when reference/non-workingReview.
      const autoCropPairs: GeneralImagePreview[] = downsampled
        ? [0, 1, 2].flatMap(index => {
            const cw = Math.min(512, width), ch = Math.min(512, height);
            const crop = { x: Math.min(width - cw, index * 200), y: 0, width: cw, height: ch, sourceWidth: width, sourceHeight: height };
            return [
              { assetId: 'source', role: 'source' as const, width: cw, height: ch, dataUrl: patternedPng(cw, ch, 40 + index), crop },
              { assetId: 'candidate-1', role: 'candidate' as const, width: cw, height: ch, dataUrl: patternedPng(cw, ch, 50 + index), crop },
            ];
          })
        : [];
      const regionOverlays: GeneralImagePreview[] = [1, 2, 3, 4].map(index => ({
        assetId: `region-${index}`, role: 'region' as const, width: pw, height: ph, dataUrl: patternedPng(pw, ph, 70 + index),
      }));
      const beforeCriticPreviews = [sourcePreview, candidatePreview, ...autoCropPairs, ...(hasRef ? [...regionOverlays, refPreview!] : [])];

      // AFTER Critic Turn 1: overview-first request (no auto target crops, no region overlays) prepared through modelContract.
      const afterCriticReq = baseRequest(task, 'critic');
      const afterCriticContract = prepareGeneralImageModelContract(afterCriticReq);
      const criticTextChars = afterCriticContract.instructions.length + JSON.stringify(afterCriticContract.schema).length + afterCriticContract.metadata.length;

      const beforeCritic = measureRawPreviews(beforeCriticPreviews, criticTextChars);
      const afterCritic = measurePreparedPreviews(afterCriticContract.previews, criticTextChars);

      // AFTER Planner Turn 1: overview-first single low-detail source (plus low-detail reference for T13).
      const afterPlannerT1 = prepareGeneralImageModelContract(baseRequest(task, 'planner'));
      const plannerTextChars = afterPlannerT1.instructions.length + JSON.stringify(afterPlannerT1.schema).length + afterPlannerT1.metadata.length;
      const beforePlannerT1 = measureRawPreviews([sourcePreview, ...(refPreview ? [refPreview] : [])], plannerTextChars);
      const afterPlannerT1Metrics = measurePreparedPreviews(afterPlannerT1.previews, plannerTextChars);

      // BEFORE Planner Repair: source + previous-candidate + duplicate REPAIR + 4 region overlays + 4 host region close-ups + 4 finding crops (+ ref).
      const duplicateRepairPreview: GeneralImagePreview = { ...candidatePreview, assetId: 'REPAIR' };
      const hostCloseUps: GeneralImagePreview[] = downsampled
        ? [0, 1].flatMap(index => {
            const crop = { x: index * 100, y: 0, width: 400, height: 300, sourceWidth: width, sourceHeight: height };
            return [
              { assetId: 'source', role: 'source' as const, width: 400, height: 300, dataUrl: patternedPng(400, 300, 80 + index), crop },
              { assetId: `region-${index + 1}`, role: 'region' as const, width: 400, height: 300, dataUrl: patternedPng(400, 300, 90 + index), crop },
            ];
          })
        : [];
      const beforeRepairPreviews = [
        sourcePreview,
        { ...candidatePreview, assetId: 'previous-candidate' },
        duplicateRepairPreview,
        ...regionOverlays,
        ...hostCloseUps,
        ...(refPreview ? [refPreview] : []),
      ];
      const afterRepairContract = prepareGeneralImageModelContract(baseRequest(task, 'planner', {
        routing: { route: 'repair', reason: 'candidate-revision' },
        previews: [
          sourcePreview,
          { ...candidatePreview, assetId: 'previous-candidate' },
          duplicateRepairPreview,
          ...regionOverlays,
          ...(refPreview ? [refPreview] : []),
        ],
      }));
      const beforeRepair = measureRawPreviews(beforeRepairPreviews, plannerTextChars);
      const afterRepair = measurePreparedPreviews(afterRepairContract.previews, plannerTextChars);

      if (downsampled) {
        // Critic Turn 1 collapses downsampled source+candidate into ONE side-by-side BEFORE | AFTER overview sheet (plus reference on T13).
        const criticSheetMeta = parsePreviewMeta(afterCriticContract.previews[0]!);
        expect(afterCritic.imageCount).toBe(hasRef ? 2 : 1);
        expect(criticSheetMeta.layout).toBe('side-by-side');
        expect(afterCriticContract.previews[0]?.detail).toBe('low');
        expect(criticSheetMeta.width).toBeLessThanOrEqual(512);
        expect(afterCritic.imageBase64Bytes).toBeLessThan(beforeCritic.imageBase64Bytes * 0.35);
        expect(afterCritic.openAiImageTokens).toBeLessThan(beforeCritic.openAiImageTokens * 0.2);
        expect(afterCritic.claudeImageTokens).toBeLessThan(beforeCritic.claudeImageTokens * 0.25);

        // Planner Turn 1 downsamples source to <=384 px at detail: 'low'.
        const plannerSourceMeta = parsePreviewMeta(afterPlannerT1.previews[0]!);
        expect(afterPlannerT1.previews[0]?.detail).toBe('low');
        expect(Math.max(plannerSourceMeta.width, plannerSourceMeta.height)).toBeLessThanOrEqual(384);
        expect(afterPlannerT1Metrics.openAiImageTokens).toBeLessThan(beforePlannerT1.openAiImageTokens * 0.4);
        expect(afterPlannerT1Metrics.claudeImageTokens).toBeLessThan(beforePlannerT1.claudeImageTokens * 0.65);

        // Repair planner deduplicates REPAIR/previous-candidate, packs 4 region overlays into 1 sheet, and drops unrequested close-ups.
        expect(afterRepair.imageCount).toBe(hasRef ? 4 : 3);
        expect(afterRepair.imageCount).toBeLessThan(beforeRepair.imageCount);
        expect(afterRepair.imageBase64Bytes).toBeLessThan(beforeRepair.imageBase64Bytes * 0.35);
        expect(afterRepair.openAiImageTokens).toBeLessThan(beforeRepair.openAiImageTokens * 0.2);
      } else {
        // Small native photos (320x320) stay native (un-sheeted on critic) while repair planner still deduplicates REPAIR & packs region overlays.
        expect(afterCritic.imageCount).toBe(2);
        expect(afterCriticContract.previews.every(preview => {
          const meta = parsePreviewMeta(preview);
          return meta.width === 320 && meta.height === 320;
        })).toBe(true);
        expect(afterRepair.imageCount).toBe(3);
        expect(afterRepair.imageCount).toBeLessThan(beforeRepair.imageCount);
        expect(afterRepair.openAiImageTokens).toBeLessThan(beforeRepair.openAiImageTokens);
      }
    }
  });
});

describe('prompt-cache prefix stability with overview sheets and on-demand inspection', () => {
  it('keeps planner schema, instructions, stable metadata, and source overview byte-identical across turns', () => {
    const task = BENCH_TASKS.find(item => item.id === 'T1-glass')!;
    const turn1 = prepareGeneralImageModelContract(baseRequest(task, 'planner'));
    const [pw, ph] = fitPreviewDimensions(1380, 698, 512);
    const turn2 = prepareGeneralImageModelContract(baseRequest(task, 'planner', {
      step: 2,
      feedback: 'Region segmented.',
      previews: [
        { assetId: 'source', role: 'source', width: pw, height: ph, dataUrl: patternedPng(pw, ph, 11) },
        { assetId: 'region-1', role: 'region', width: pw, height: ph, dataUrl: patternedPng(pw, ph, 71) },
        { assetId: 'region-2', role: 'region', width: pw, height: ph, dataUrl: patternedPng(pw, ph, 72) },
      ],
    }));

    expect(JSON.stringify(turn2.schema)).toBe(JSON.stringify(turn1.schema));
    expect(turn2.instructions).toBe(turn1.instructions);
    expect(turn2.metadata).toBe(turn1.metadata);
    expect(turn2.previews[0]).toEqual(turn1.previews[0]);
    expect(turn2.previews[0]?.detail).toBe('low');
    expect(parsePreviewMeta(turn2.previews[1]!).kind).toBe('region-overview-sheet');
  });

  it('keeps critic schema, instructions, stable metadata, and BEFORE|AFTER overview sheet byte-identical before and after inspect', () => {
    const task = BENCH_TASKS.find(item => item.id === 'T1-glass')!;
    const turn1Req = baseRequest(task, 'critic');
    const turn1 = prepareGeneralImageModelContract(turn1Req);
    const cropRect = { x: 10, y: 145, width: 200, height: 180, sourceWidth: 1380, sourceHeight: 698, zoom: 2 as const };
    const turn2Req = baseRequest(task, 'critic', {
      remainingInspections: 1,
      previews: [
        ...turn1Req.previews,
        { assetId: 'source', role: 'source', width: 400, height: 360, dataUrl: patternedPng(400, 360, 101), crop: cropRect },
        { assetId: 'candidate-1', role: 'candidate', width: 400, height: 360, dataUrl: patternedPng(400, 360, 102), crop: cropRect },
      ],
    });
    const turn2 = prepareGeneralImageModelContract(turn2Req);

    expect(JSON.stringify(turn2.schema)).toBe(JSON.stringify(turn1.schema));
    expect(turn2.instructions).toBe(turn1.instructions);
    expect(turn2.metadata).toBe(turn1.metadata);
    expect(turn2.previews[0]).toEqual(turn1.previews[0]);
    expect(turn2.previews).toHaveLength(3);
    expect(turn2.previews[1]?.detail).toBeUndefined();
    expect(turn2.previews[2]?.detail).toBeUndefined();
  });
});

describe('fine-detail acceptance rules require 100% or 200% paired views', () => {
  it.each([
    ['T1-glass', 'glass'],
    ['T13-glass-reference', 'glass'],
    ['T2-composite', 'edges'],
    ['T3-mailbox-text-02', 'overlay-text'],
    ['T4-mailbox-text-04', 'overlay-text'],
    ['T5-mailbox-text-39', 'overlay-text'],
    ['T11-recolor-92', 'edges'],
    ['T12-recolor-95', 'edges'],
  ] as const)('%s (%s): blocks Turn 1 overview-only accept, allows Turn 1 revise, and admits accept after 100% or 200% paired crop', (taskId, expectedCategory) => {
    const task = BENCH_TASKS.find(item => item.id === taskId)!;
    const [width, height] = TASK_DIMENSIONS[taskId]!;
    const turn1 = baseRequest(task, 'critic');

    const status = evaluateGeneralImageFineDetailInspection(turn1);
    expect(status).toEqual({
      category: expectedCategory,
      fullIsNative: false,
      missingNativeView: true,
      pairedNativeCropCount: 0,
    });

    // Turn 1 accept is refused when inspections remain so the critic must inspect at 100% or 200%.
    expect(() => validateGeneralImageModelProposal(validAcceptCritique(), turn1)).toThrow(expect.objectContaining({ reason: 'invalid-proposal' }));

    // When no inspections remain, overview-only accept fails closed to uncertain/insufficient-evidence instead of accepting unverified fine detail.
    const exhausted = validateGeneralImageModelProposal(validAcceptCritique(), { ...turn1, remainingInspections: 0 });
    expect(exhausted).toMatchObject({ kind: 'critique', verdict: 'uncertain', uncertainReason: 'insufficient-evidence' });

    // Turn 1 revise succeeds directly from the overview sheet (no wasted inspect on obvious failures).
    expect(validateGeneralImageModelProposal(validReviseCritique(), turn1)).toMatchObject({ kind: 'critique', verdict: 'revise' });

    // Turn 2 with a 100% paired crop satisfies the fine-detail gate and admits accept.
    const rect100 = { x: 40, y: 40, width: 256, height: 256, sourceWidth: width, sourceHeight: height };
    const with100Crop: GeneralImageModelRequest = {
      ...turn1,
      remainingInspections: 1,
      previews: [
        ...turn1.previews,
        { assetId: 'source', role: 'source', width: 256, height: 256, dataUrl: patternedPng(256, 256, 201), crop: rect100 },
        { assetId: 'candidate-1', role: 'candidate', width: 256, height: 256, dataUrl: patternedPng(256, 256, 202), crop: rect100 },
      ],
    };
    expect(validateGeneralImageModelProposal(validAcceptCritique(), with100Crop)).toMatchObject({ kind: 'critique', verdict: 'accept' });

    // Turn 2 with a 200% zoomed paired crop also satisfies the fine-detail gate and admits accept.
    const rect200 = { x: 40, y: 40, width: 200, height: 200, sourceWidth: width, sourceHeight: height, zoom: 2 as const };
    const with200Crop: GeneralImageModelRequest = {
      ...turn1,
      remainingInspections: 1,
      previews: [
        ...turn1.previews,
        { assetId: 'source', role: 'source', width: 400, height: 400, dataUrl: patternedPng(400, 400, 203), crop: rect200 },
        { assetId: 'candidate-1', role: 'candidate', width: 400, height: 400, dataUrl: patternedPng(400, 400, 204), crop: rect200 },
      ],
    };
    expect(validateGeneralImageModelProposal(validAcceptCritique(), with200Crop)).toMatchObject({ kind: 'critique', verdict: 'accept' });
  });

  it('keeps the verified overlay-text plate and 2x flat-panel zoom gate enforced on T3-mailbox-text-02', () => {
    const task = BENCH_TASKS.find(item => item.id === 'T3-mailbox-text-02')!;
    const plateBox = { x: 350, y: 260, width: 140, height: 80 };
    const flatPanelBox = { x: 400, y: 420, width: 120, height: 120 };
    const base = baseRequest(task, 'critic');

    // A 100% crop covering the plate (512x512) satisfies the plate check, but NOT the 2x flat-panel zoom check.
    const wideCrop = { x: 250, y: 200, width: 512, height: 512, sourceWidth: 1000, sourceHeight: 1000 };
    const withWideOnly: GeneralImageModelRequest = {
      ...base,
      previews: [
        ...base.previews,
        { assetId: 'source', role: 'source', width: 512, height: 512, dataUrl: patternedPng(512, 512, 301), crop: wideCrop },
        { assetId: 'candidate-1', role: 'candidate', width: 512, height: 512, dataUrl: patternedPng(512, 512, 302), crop: wideCrop },
      ],
    };
    expect(bindVerifiedOverlayPlateReview(withWideOnly, {
      taskId: withWideOnly.taskId,
      intentEpoch: withWideOnly.intentEpoch,
      outputId: 'output-1',
      sourceSha256: 'a'.repeat(64),
      candidatePixelDigest: 'b'.repeat(64),
      width: 1000,
      height: 1000,
      evidence: {
        platesRecovered: 1,
        restoreApplied: true,
        hasDropShadow: true,
        plateRects: [plateBox],
        flatPanelRects: [flatPanelBox],
      },
    }, () => true)).toBe(true);

    expect(() => validateGeneralImageModelProposal(validAcceptCritique(), withWideOnly)).toThrow(expect.objectContaining({ reason: 'invalid-proposal' }));

    // Adding an explicit zoom: 2 crop over the flat panel satisfies the 2x flat-panel zoom gate.
    const zoom2Crop = { x: 380, y: 400, width: 160, height: 160, sourceWidth: 1000, sourceHeight: 1000, zoom: 2 as const };
    const withZoom2: GeneralImageModelRequest = {
      ...withWideOnly,
      previews: [
        ...withWideOnly.previews,
        { assetId: 'source', role: 'source', width: 320, height: 320, dataUrl: patternedPng(320, 320, 303), crop: zoom2Crop },
        { assetId: 'candidate-1', role: 'candidate', width: 320, height: 320, dataUrl: patternedPng(320, 320, 304), crop: zoom2Crop },
      ],
    };
    expect(bindVerifiedOverlayPlateReview(withZoom2, {
      taskId: withZoom2.taskId,
      intentEpoch: withZoom2.intentEpoch,
      outputId: 'output-1',
      sourceSha256: 'a'.repeat(64),
      candidatePixelDigest: 'b'.repeat(64),
      width: 1000,
      height: 1000,
      evidence: {
        platesRecovered: 1,
        restoreApplied: true,
        hasDropShadow: true,
        plateRects: [plateBox],
        flatPanelRects: [flatPanelBox],
      },
    }, () => true)).toBe(true);

    expect(validateGeneralImageModelProposal(validAcceptCritique(), withZoom2)).toMatchObject({ kind: 'critique', verdict: 'accept' });
  });

  it('allows direct Turn 1 accept on small native photos (320x320) and non-fine-detail tonal edits', () => {
    const badgeTask = BENCH_TASKS.find(item => item.id === 'T6-badge-55')!;
    const badgeReq = baseRequest(badgeTask, 'critic');
    expect(evaluateGeneralImageFineDetailInspection(badgeReq)).toMatchObject({ fullIsNative: true, missingNativeView: false });
    expect(validateGeneralImageModelProposal(validAcceptCritique(), badgeReq)).toMatchObject({ kind: 'critique', verdict: 'accept' });

    const tonalReq = baseRequest({ id: 'T1-glass', category: 'general', prompt: 'Warm the afternoon sunlight slightly.' }, 'critic');
    expect(evaluateGeneralImageFineDetailInspection(tonalReq)).toBeNull();
    expect(validateGeneralImageModelProposal(validAcceptCritique(), tonalReq)).toMatchObject({ kind: 'critique', verdict: 'accept' });
  });
});
