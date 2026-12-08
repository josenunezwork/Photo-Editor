/**
 * The three outside boundaries of the synthetic whole-engine suite, as options for `createGeneralImageWorkerService`:
 *
 * - a scripted `propose` that picks a reply for the mode it is asked (plan, review, rank, repair, diff) and sends it
 *   through the real model contract (`prepareGeneralImageModelContract`, the compact projection the agy planner
 *   uses) and the real provider-side admission (`validateGeneralImageModelProposal`), so prompt, schema and crop
 *   encoding breaks surface here; the service then runs its own admission over the same reply;
 * - a `sam31` that answers from the scene's truth masks (optionally eroded), resized to the asked source grid;
 * - an `imageEdit` that throws and counts: paid calls stay off.
 */
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import type { GeneralImageLayerProgramPlanReply } from '@/lib/automation/generalImage/layerProgramContract';
import type { GeneralImageModelRequest, GeneralImageModelTurnResult, GeneralImageProposal } from '@/lib/automation/generalImage/types';
import {
  SAM31_CHECKPOINT_SHA256,
  SAM31_MODEL_ID,
  SAM31_VERSION,
  type Sam31Request,
  type Sam31Response,
  type Sam31Status,
} from '@/lib/segmentation/sam31Protocol';
import { generalImageModelInputParts, prepareGeneralImageModelContract, validateGeneralImageModelProposal } from '../generalImageWorker/modelContract';
import type { GeneralImageWorkerBackend, Sam31WorkerRunner } from '../generalImageWorker/service';
import { erodeMask, type SynthScene } from './synthEngineScenes';

export const SYNTH_MODEL_MODES = ['plan', 'diff', 'review', 'rank', 'repair', 'other'] as const;
export type SynthModelMode = typeof SYNTH_MODEL_MODES[number];

/** The source the scripted planner asks for on every removal layer; the engine's competition may replace it. */
export const SYNTH_PLANNED_REMOVAL_SOURCE = Object.freeze({ fill: 'match-ring' as const });

/** The header line `verificationDossier.ts` puts in front of the dossier lines in a review turn. */
const DOSSIER_HEADER = 'Verification dossier (device evidence';

export interface SynthModelTurnRecord {
  readonly mode: SynthModelMode;
  readonly role: GeneralImageModelRequest['role'];
  /** UTF-8 bytes of every text part the model would read: instructions, declarations, schema, metadata, guidance. */
  readonly promptTextBytes: number;
  readonly previewCount: number;
  readonly dossierPresent: boolean;
  /** `accepted`, or the contract's refusal reason for the scripted reply. */
  readonly admission: string;
  readonly replyKind: string;
}

export interface SynthAdapterLog {
  readonly turns: SynthModelTurnRecord[];
  imageEditCalls: number;
  samCalls: number;
  readonly samNouns: string[];
}

export function modelTurnMode(request: GeneralImageModelRequest): SynthModelMode {
  const program = request.layerProgram;
  if (!program) return 'other';
  if (program.mode === 'review') return program.review?.candidateLabels ? 'rank' : 'review';
  if (program.mode === 'repair') return 'repair';
  return program.startingProgram ? 'diff' : 'plan';
}

function promptText(request: GeneralImageModelRequest): { bytes: number; text: string; previews: number } {
  const contract = prepareGeneralImageModelContract(request, true);
  const texts = [contract.instructions, ...(contract.declarations ? [contract.declarations] : []), JSON.stringify(contract.schema)];
  let previews = 0;
  for (const part of generalImageModelInputParts(contract)) {
    if ('text' in part) texts.push(part.text);
    else previews += 1;
  }
  return { bytes: texts.reduce((sum, text) => sum + Buffer.byteLength(text), 0), text: texts.join('\n'), previews };
}

/** The scripted planner: one honest plan per scene, built only from the scene's hints. */
function planReply(scene: SynthScene): GeneralImageLayerProgramPlanReply {
  const { remove, protect, exposure, crop } = scene.plan;
  const queries: GeneralImageLayerProgramPlanReply['queries'][number][] = [];
  const pre: GeneralImageLayerProgramPlanReply['pre'][number][] = [];
  const intent: GeneralImageLayerProgramPlanReply['intent'][number][] = [];
  if (remove) {
    queries.push({ id: 'q-mark', query: { kind: 'find', noun: remove.noun, count: 'one', near: remove.near } });
    if (protect) queries.push({ id: 'q-keep', query: { kind: 'find', noun: protect.noun, count: 'one', near: protect.near } });
    intent.push({ id: 'i-remove', layerId: 'l-remove', say: `Remove the ${remove.noun}.` });
    pre.push({
      id: 'l-remove', kind: 'patch', where: { part: 'q-mark' },
      ...(protect ? { protect: { part: 'q-keep' } } : {}),
      source: SYNTH_PLANNED_REMOVAL_SOURCE, detail: 'match-grain',
    });
  }
  if (exposure !== undefined) {
    intent.push({ id: 'i-tone', layerId: 'l-tone', say: 'Brighten the whole photo by one stop.' });
    pre.push({ id: 'l-tone', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure } } });
  }
  if (crop) intent.push({ id: 'i-crop', layerId: 'reframe', say: 'Crop to the left part of the table.' });
  return {
    kind: 'layer-program-plan',
    intent,
    queries,
    pre,
    reframe: crop ? { kind: 'crop', box: crop.box, width: crop.width, height: crop.height, margin: 0, padding: 'refuse' } : null,
    post: [],
    summary: 'Scripted synthetic plan.',
  };
}

export interface SynthScriptOptions {
  /** Review turns per task that report a seam on the first edited layer; default: the scene's own `reviewFlags`. */
  readonly reviewFlags?: number;
}

/** How far the current task has got, as the script sees it: admitted review and repair turns so far. */
export interface SynthTaskTurns { readonly reviews: number; readonly repairs: number }

/** Picks the reply for the asked mode. Rank always prefers the first label the host offered. */
export function scriptedReply(scene: SynthScene, request: GeneralImageModelRequest, turns: SynthTaskTurns, options: SynthScriptOptions): GeneralImageProposal {
  const mode = modelTurnMode(request);
  const program = request.layerProgram;
  if (mode === 'rank') {
    const labels = [...(program?.review?.candidateLabels ?? [])];
    return {
      kind: 'layer-program-rank',
      decision: { winner: labels[0] ?? 'A', ranking: labels, reason: 'The first draft blends best.', defectBox: null },
    } as GeneralImageProposal;
  }
  if (mode === 'review') {
    const delta = program?.review?.deltaReview;
    if (delta) {
      // A delta review: the flagged seam persists after the engine's own local fix (so the planner's repair turn
      // runs) and is resolved once the planner's repair has run.
      const status = turns.repairs > 0 ? 'resolved' : 'persists';
      return {
        kind: 'layer-program-review', findings: [],
        resolutions: (delta.openFindings ?? []).map(finding => ({ findingId: finding.findingId, status })),
        summary: status === 'resolved' ? 'The seam is gone.' : 'The seam persists.',
      } as GeneralImageProposal;
    }
    const layerId = program?.review?.allowedLayerIds[0];
    const flag = layerId !== undefined && turns.reviews < (options.reviewFlags ?? scene.plan.reviewFlags ?? 0);
    return {
      kind: 'layer-program-review',
      findings: flag ? [{
        layerId, primitive: 'seam', about: 'what', result: 'fail', box: null,
        preExisting: false, matchesControl: false, note: 'A faint seam remains around the removed mark.',
      }] : [],
      summary: flag ? 'One seam to fix.' : 'Clean.',
    } as GeneralImageProposal;
  }
  if (mode === 'repair') {
    const target = program?.repair?.targetLayerId;
    const layer = program?.currentProgram?.pre.find(item => item.id === target);
    if (!target || !layer || layer.kind !== 'patch') {
      return {
        kind: 'layer-program-cannot-meet', layerId: target ?? null, reason: 'Nothing the script can repair.',
        deliverBestDraft: true, summary: 'Deliver the best draft for inspection.',
      } as GeneralImageProposal;
    }
    // One constructive repair on the same matte: a same-photo donor fill with matched grain (the contract refuses a
    // replacement identical to the current layer).
    const replacement = 'inpaint' in layer.source && layer.detail === 'match-grain'
      ? { ...layer, source: { fill: 'match-ring' as const }, detail: 'match-grain' as const }
      : { ...layer, source: { inpaint: 'donor' as const }, detail: 'match-grain' as const };
    return {
      kind: 'layer-program-repair', targetLayerId: target, queries: [],
      replacementLayers: [replacement],
      reframe: null, summary: 'Refill the seam from intact texture nearby.',
    } as GeneralImageProposal;
  }
  return planReply(scene) as GeneralImageProposal;
}

function turnResult(request: GeneralImageModelRequest, proposal: GeneralImageProposal): GeneralImageModelTurnResult {
  return {
    proposal,
    receipt: {
      taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: request.routingPolicyId,
      route: request.routing.route, model: GENERAL_IMAGE_TEST_POLICY[request.routing.route].model, reservedMicros: 1000,
      usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 },
    },
  };
}

/** The scripted backend. `scene` is read at call time so one service can run every scene in turn. */
export function createSynthBackend(current: () => SynthScene, log: SynthAdapterLog, options: SynthScriptOptions = {}): GeneralImageWorkerBackend {
  let task = '';
  let reviews = 0;
  let repairs = 0;
  return {
    status: async () => candidateFixtureStatus,
    propose: async request => {
      const mode = modelTurnMode(request);
      if (task !== request.taskId) { task = request.taskId; reviews = 0; repairs = 0; }
      const reply = scriptedReply(current(), request, { reviews, repairs }, options);
      const prompt = promptText(request);
      const result = turnResult(request, reply);
      let admission = 'accepted';
      let admitted: GeneralImageProposal | null = null;
      try {
        admitted = validateGeneralImageModelProposal({ proposal: reply }, request);
      } catch (error) {
        if (!(error instanceof GeneralImageModelTurnError)) throw error;
        admission = error.detail ? `${error.reason}: ${error.detail}` : error.reason;
      }
      log.turns.push({
        mode, role: request.role, promptTextBytes: prompt.bytes, previewCount: prompt.previews,
        dossierPresent: prompt.text.includes(DOSSIER_HEADER), admission, replyKind: reply.kind,
      });
      if (!admitted) throw new GeneralImageModelTurnError('invalid-proposal', result.receipt, admission);
      if (mode === 'review') reviews += 1;
      if (mode === 'repair') repairs += 1;
      return { ...result, proposal: admitted };
    },
    imageEdit: async () => {
      log.imageEditCalls += 1;
      throw new Error('Paid image edits are off in the synthetic suite.');
    },
  };
}

/** Nearest-neighbour resample of a 0/255 mask to the grid the segmenter was asked on. */
function resampleMask(mask: Uint8Array, width: number, height: number, toWidth: number, toHeight: number): Uint8Array {
  if (width === toWidth && height === toHeight) return mask;
  const out = new Uint8Array(toWidth * toHeight);
  for (let y = 0; y < toHeight; y += 1) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / toHeight));
    for (let x = 0; x < toWidth; x += 1) {
      out[y * toWidth + x] = mask[sy * width + Math.min(width - 1, Math.floor(((x + 0.5) * width) / toWidth))]!;
    }
  }
  return out;
}

const READY_SAM: Sam31Status = {
  version: SAM31_VERSION, state: 'ready', modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256,
  backend: 'mps', capabilities: ['interactive', 'text'],
};

export interface SynthSamOptions {
  /** Erode every truth mask by this many source pixels before answering (a weaker segmenter). */
  readonly erodePx?: number;
}

/**
 * Text queries answer the truth mask whose noun the query text contains (longest noun first); interactive prompts
 * answer the truth mask under the first foreground click. Anything else answers no mask.
 */
export function createSynthSam(current: () => SynthScene, log: SynthAdapterLog, options: SynthSamOptions = {}): Sam31WorkerRunner {
  const answer = (request: Sam31Request): Sam31Response => {
    log.samCalls += 1;
    const scene = current();
    const { width, height } = scene.source;
    let mask: Uint8Array | null = null;
    if (request.mode === 'text') {
      const text = request.text.toLowerCase();
      log.samNouns.push(text);
      const noun = Object.keys(scene.truthMasks).sort((a, b) => b.length - a.length).find(key => text.includes(key));
      mask = noun ? scene.truthMasks[noun]! : null;
    } else {
      const [point] = request.prompts.foreground;
      if (point) {
        const x = Math.min(width - 1, Math.floor((point[0] / request.source.width) * width));
        const y = Math.min(height - 1, Math.floor((point[1] / request.source.height) * height));
        mask = Object.values(scene.truthMasks).find(candidate => candidate[y * width + x]) ?? null;
      }
    }
    if (mask && options.erodePx) mask = erodeMask(mask, width, height, options.erodePx);
    const sized = mask ? resampleMask(mask, width, height, request.source.width, request.source.height) : null;
    const masks = sized && sized.some(value => value > 0)
      ? [{ alpha8Base64: Buffer.from(sized).toString('base64'), score: 0.95, scoreKind: request.mode === 'text' ? 'detector-confidence' as const : 'predicted-iou' as const }]
      : [];
    return {
      version: SAM31_VERSION, requestId: request.requestId, sourceSha256: request.source.sha256,
      width: request.source.width, height: request.source.height, modelId: SAM31_MODEL_ID,
      checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: request.mode, masks,
      detectedCount: masks.length, hasMore: false, elapsedMs: { encode: 0, decode: 0 },
    };
  };
  return {
    snapshot: () => READY_SAM,
    status: async () => READY_SAM,
    segment: async request => answer(request),
    close: async () => {},
  };
}
