/**
 * The three outside boundaries of the synthetic whole-engine suite, as options for `createGeneralImageWorkerService`:
 *
 * - a scripted `propose` that picks a reply for the mode it is asked (plan, review, rank, repair, diff), projects the
 *   request exactly as the agy planner sends it (`projectAgyRequest`: the compact contract, the preview re-encoding
 *   and the wire cap; a projection that throws fails the turn as the agy provider would) and sends the reply through
 *   the real provider-side admission (`validateGeneralImageModelProposal`); the service then runs its own admission
 *   over the same reply. The review critic is honest about the scene's truth: a delta review resolves a finding only
 *   when the truth error inside the finding's box went down after a planner repair (`SynthReviewProbe`);
 * - a `sam31` that answers from the scene's truth masks (optionally eroded), resized to the asked source grid;
 * - an `imageEdit` that throws and counts while paid calls are off; on a scene with a `paid` block it is the real Gemini
 *   full-frame service (`createGeminiFullFrameImageService`) with a stub fetcher that checks the POST (the brief names
 *   the target, the mask image obeys the gate) and answers with a carrier rendered from the scene's reply truth, as
 *   `paidPipelineDryRun.ts` does. No request leaves the process: the fetcher is a closure, never `globalThis.fetch`.
 */
import jpeg from 'jpeg-js';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import type { GeneralImageLayerProgramPlanReply } from '@/lib/automation/generalImage/layerProgramContract';
import type { NormRect } from '@/lib/automation/generalImage/layerProgramTypes';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type {
  GeneralImageModelRequest, GeneralImageModelTurnResult, GeneralImageProposal, GeneralImageServiceRequest, GeneralImageWorkerStatus,
} from '@/lib/automation/generalImage/types';
import {
  SAM31_CHECKPOINT_SHA256,
  SAM31_MODEL_ID,
  SAM31_VERSION,
  type Sam31Request,
  type Sam31Response,
  type Sam31Status,
} from '@/lib/segmentation/sam31Protocol';
import { geminiRegionalMaskImageNeeded } from '../generalImageWorker/geminiEditInput';
import {
  cropGeminiFocusWindow, GEMINI_AVOID_BISECT_MIN_PIXELS, geminiPlaneComponentBoxes, prepareGeminiFullFrame, prepareGeminiFullFrameMask,
  type GeminiFocusWindow,
} from '../generalImageWorker/geminiFrameMapping';
import { createGeminiFullFrameImageService, GEMINI_IMAGE_DEFAULT_MODEL, GEMINI_IMAGE_MIN_RESERVATION_MICROS, selectGeminiFullFramePlan } from '../generalImageWorker/geminiImageService';
import { projectAgyRequest } from '../generalImageWorker/agyCliProtocol';
import { generalImageModelInputParts, prepareGeneralImageModelContract, validateGeneralImageModelProposal } from '../generalImageWorker/modelContract';
import { detectPaidPatchKind } from '../generalImageWorker/paidPatchPrompt';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { REPAIR_FINDING_STRIP_ID } from '@/automationRuntime/generalImage/generalImageProgramTask';
import type { GeneralImageWorkerBackend, Sam31WorkerRunner } from '../generalImageWorker/service';
import { erodeMask, type SynthPaidReply, type SynthRaster, type SynthScene } from './synthEngineScenes';

export const SYNTH_MODEL_MODES = ['plan', 'diff', 'review', 'rank', 'repair', 'other'] as const;
export type SynthModelMode = typeof SYNTH_MODEL_MODES[number];

/** The source the scripted planner asks for on every removal layer; the engine's competition may replace it. */
export const SYNTH_PLANNED_REMOVAL_SOURCE = Object.freeze({ fill: 'match-ring' as const });

/** The header line `verificationDossier.ts` puts in front of the dossier lines in a review turn. */
const DOSSIER_HEADER = 'Verification dossier (device evidence';
/** The dossier's hotspot line for the witness's advisory `missed-sibling` read (left, top, right, bottom). */
const MISSED_SIBLING_LINE = /Witness hotspot missed-sibling at (\d+),(\d+),(\d+),(\d+)/g;

/** Truth error (mean absolute RGB level, 0..255) of a draft: whole edit zone, and inside one finding's box (the zone when it names none). */
export interface SynthTruthReading { readonly zone: number | null; readonly region: number | null }

/**
 * What the honest critic can measure, supplied per scene by the suite: the draft under review now, and the draft a
 * first review flagged. `box` is on the 0..10000 grid of the reviewed draft; null measures no region.
 */
export interface SynthReviewProbe {
  measure(box: NormRect | null): SynthTruthReading;
  markFlagged(): void;
  measureFlagged(box: NormRect | null): SynthTruthReading | null;
}

/** One delta-review disposition: the finding's region error on the flagged draft and now, and the status sent. */
export interface SynthDeltaFinding {
  readonly findingId: string;
  readonly flaggedError: number | null;
  readonly currentError: number | null;
  readonly status: 'resolved' | 'persists' | 'worsened';
}

export interface SynthModelTurnRecord {
  readonly mode: SynthModelMode;
  readonly role: GeneralImageModelRequest['role'];
  /** UTF-8 bytes of every text part of the shared contract: instructions, declarations, schema, metadata, guidance. */
  readonly promptTextBytes: number;
  readonly previewCount: number;
  /** UTF-8 bytes of the text the agy projection puts on the wire (system append and text blocks); null when it threw. */
  readonly wireTextBytes: number | null;
  /** MIME type of every image block the agy projection sends, in order. */
  readonly wireImageMimes: readonly string[];
  /** Whether the agy projection stayed under its wire cap (it threw otherwise and the turn failed). */
  readonly wireCapHeld: boolean;
  /** Review and repair turns: truth error of the draft under review at this turn (region: the first open finding's box). */
  readonly truth: SynthTruthReading | null;
  /** Delta reviews: how the honest critic disposed of each open finding. */
  readonly deltaFindings: readonly SynthDeltaFinding[];
  readonly dossierPresent: boolean;
  /** Boxes (0..10000 grid) of the dossier's advisory missed-sibling hotspots in this turn's text, in listed order. */
  readonly missedSiblingBoxes: readonly (readonly [number, number, number, number])[];
  /** `accepted`, or the contract's refusal reason for the scripted reply. */
  readonly admission: string;
  readonly replyKind: string;
  /** Repair turns: whether the request carried the failure brief and the finding's BEFORE | AFTER | DIFF strip. */
  readonly failureBrief: boolean;
  readonly findingStrip: boolean;
}

/** One paid `imageEdit` call: what the stub fetcher checked on the POST and how the service answered. */
export interface SynthPaidCallRecord {
  readonly scene: string;
  /** POSTs that reached the stub fetcher (the provider is never reached). */
  readonly posts: number;
  /** Names of the stub's request checks that failed (`brief-names-target`, `mask-gate`, `carrier`); empty when clean. */
  readonly failedChecks: readonly string[];
  readonly reply: SynthPaidReply;
  /** `accepted`, or the service's refusal message (alignment, compose, request checks). */
  readonly outcome: string;
}

export interface SynthAdapterLog {
  readonly turns: SynthModelTurnRecord[];
  imageEditCalls: number;
  samCalls: number;
  readonly samNouns: string[];
  readonly paid: SynthPaidCallRecord[];
}

export function modelTurnMode(request: GeneralImageModelRequest): SynthModelMode {
  const program = request.layerProgram;
  if (!program) return 'other';
  if (program.mode === 'review') return program.review?.candidateLabels ? 'rank' : 'review';
  if (program.mode === 'repair') return 'repair';
  return program.startingProgram ? 'diff' : 'plan';
}

/** The agy projection of this turn: wire text bytes and image MIME types, or the error it threw (the wire cap). */
function wireProjection(request: GeneralImageModelRequest): { textBytes: number; mimes: string[] } | { error: unknown } {
  try {
    const projected = projectAgyRequest(request);
    let textBytes = Buffer.byteLength(projected.systemAppend);
    const mimes: string[] = [];
    for (const block of projected.promptBlocks) {
      if (block.type === 'text') textBytes += Buffer.byteLength(block.text);
      else mimes.push(block.mimeType);
    }
    return { textBytes, mimes };
  } catch (error) {
    return { error };
  }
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
  const { remove, protect, exposure, crop, spatial, postSpatial } = scene.plan;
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
  if (spatial) {
    intent.push({ id: 'i-spatial', layerId: 'l-spatial', say: 'Apply the asked blur or sharpening to the whole photo.' });
    pre.push({ id: 'l-spatial', kind: 'adjust', where: { part: 'whole-photo' }, node: spatial });
  }
  const post: GeneralImageLayerProgramPlanReply['post'][number][] = [];
  if (postSpatial) {
    intent.push({ id: 'i-post', layerId: 'l-post', say: 'Soften the cropped photo with a gentle blur.' });
    post.push({ id: 'l-post', kind: 'adjust', where: { part: 'whole-photo' }, node: postSpatial });
  }
  if (crop) intent.push({ id: 'i-crop', layerId: 'reframe', say: 'Crop to the left part of the table.' });
  return {
    kind: 'layer-program-plan',
    intent,
    queries,
    pre,
    reframe: crop ? { kind: 'crop', box: crop.box, width: crop.width, height: crop.height, margin: 0, padding: 'refuse' } : null,
    post,
    summary: 'Scripted synthetic plan.',
  };
}

export interface SynthScriptOptions {
  /** Review turns per task that report a seam on the first edited layer; default: the scene's own `reviewFlags`. */
  readonly reviewFlags?: number;
}

/** How far the current task has got, as the script sees it: admitted review and repair turns so far. */
export interface SynthTaskTurns { readonly reviews: number; readonly repairs: number }

/**
 * The honest delta review: a finding is `worsened` when the truth error inside its box rose against the flagged draft,
 * `resolved` only when it fell and a planner repair has run (the engine's own local fixes before the planner's repair
 * are held open so the repair turn is exercised), and `persists` otherwise, including when either side cannot be
 * measured.
 */
export function deltaDispositions(
  findings: readonly Readonly<{ findingId: string; box: NormRect | null }>[], turns: SynthTaskTurns, probe: SynthReviewProbe | null,
): SynthDeltaFinding[] {
  return findings.map(finding => {
    const flaggedError = probe?.measureFlagged(finding.box)?.region ?? null;
    const currentError = probe?.measure(finding.box).region ?? null;
    const status = flaggedError === null || currentError === null ? 'persists'
      : currentError > flaggedError ? 'worsened'
        : currentError < flaggedError && turns.repairs > 0 ? 'resolved' : 'persists';
    return { findingId: finding.findingId, flaggedError, currentError, status };
  });
}

/** Picks the reply for the asked mode. Rank always prefers the first label the host offered. */
export function scriptedReply(
  scene: SynthScene, request: GeneralImageModelRequest, turns: SynthTaskTurns, options: SynthScriptOptions, delta: readonly SynthDeltaFinding[] = [],
): GeneralImageProposal {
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
    if (program?.review?.deltaReview) {
      // A delta review, disposed of by the truth error inside each finding's box (`deltaDispositions`).
      const resolved = delta.length > 0 && delta.every(finding => finding.status === 'resolved');
      return {
        kind: 'layer-program-review', findings: [],
        resolutions: delta.map(finding => ({ findingId: finding.findingId, status: finding.status })),
        summary: resolved ? 'The seam is gone.' : 'The seam is still there.',
      } as GeneralImageProposal;
    }
    const layerId = program?.review?.allowedLayerIds[0];
    const flag = layerId !== undefined && turns.reviews < (options.reviewFlags ?? scene.plan.reviewFlags ?? 0);
    return {
      kind: 'layer-program-review',
      findings: flag ? [{
        layerId, primitive: 'seam', about: 'what', result: 'fail', box: scene.plan.reviewBox ?? null,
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

// ── Paid image service ($0: the real Gemini adapter over a stub fetcher) ──

const SYNTH_GEMINI_MODEL = GEMINI_IMAGE_DEFAULT_MODEL;
/** The per-call ceiling the synthetic Gemini service reports; the person's task allowance is set from it. */
export const SYNTH_PAID_CALL_CEILING_MICROS = GEMINI_IMAGE_MIN_RESERVATION_MICROS;
type WirePart = { type: string; text?: string; data?: string };

/** Nearest-neighbour resample of an RGBA raster (the reply truth onto the request's working grid). */
function resampleRgba(raster: SynthRaster, toWidth: number, toHeight: number): Uint8Array {
  if (raster.width === toWidth && raster.height === toHeight) return raster.rgba;
  const out = new Uint8Array(toWidth * toHeight * 4);
  for (let y = 0; y < toHeight; y += 1) {
    const sy = Math.min(raster.height - 1, Math.floor(((y + 0.5) * raster.height) / toHeight));
    for (let x = 0; x < toWidth; x += 1) {
      const sx = Math.min(raster.width - 1, Math.floor(((x + 0.5) * raster.width) / toWidth));
      out.set(raster.rgba.subarray((sy * raster.width + sx) * 4, (sy * raster.width + sx) * 4 + 4), (y * toWidth + x) * 4);
    }
  }
  return out;
}

function zoomAboutCentre(rgba: Uint8Array, width: number, height: number, scale: number): Uint8Array {
  const out = new Uint8Array(rgba.length);
  const cx = (width - 1) / 2, cy = (height - 1) / 2;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const sx = Math.max(0, Math.min(width - 1, Math.round(cx + (x - cx) / scale)));
    const sy = Math.max(0, Math.min(height - 1, Math.round(cy + (y - cy) / scale)));
    out.set(rgba.subarray((sy * width + sx) * 4, (sy * width + sx) * 4 + 4), (y * width + x) * 4);
  }
  return out;
}

/** The scripted provider reply: the scene's reply truth on the planned carrier, departed from as the scene chose. */
function renderPaidReply(shape: SynthPaidReply, truth: Uint8Array, focus: GeminiFocusWindow): Buffer {
  const { carrierWidth: cw, carrierHeight: ch } = focus.mapping;
  let carrier = prepareGeminiFullFrame(cropGeminiFocusWindow(truth, focus), focus.mapping);
  if (shape === 'dark-lift') {
    for (let i = 0; i < carrier.length; i += 4) {
      const lift = 8 * Math.max(0, Math.min(1, (120 - carrier[i]!) / 60));
      for (let c = 0; c < 3; c += 1) carrier[i + c] = Math.min(255, Math.round(carrier[i + c]! + lift));
    }
  } else if (shape === 'reframed') {
    carrier = zoomAboutCentre(carrier, cw, ch, 1.12);
  }
  return Buffer.from(jpeg.encode({ width: cw, height: ch, data: carrier }, 90).data);
}

/** The carrier plan the service will choose for this request (same inputs, same function). */
function plannedFocus(request: GeneralImageServiceRequest): GeminiFocusWindow | null {
  const { width, height } = request.source;
  const source = decodeGeneralImagePixels(request.source);
  const mask = request.mask ? decodeGeneralImagePixels(request.mask) : null;
  const soft = request.softZone ? decodeGeneralImagePixels(request.softZone) : null;
  const avoid = soft ? geminiPlaneComponentBoxes(soft, width, height, 1, GEMINI_AVOID_BISECT_MIN_PIXELS) : undefined;
  const cropOnly = request.cropOnly === true;
  const plan = selectGeminiFullFramePlan(width, height, mask, request.prompt, cropOnly && request.quality === 'low' ? '1K' : 'auto',
    'auto', SYNTH_GEMINI_MODEL, source, cropOnly, request.patchKind ?? detectPaidPatchKind(request.prompt), avoid);
  return plan?.focus ?? null;
}

/** The stub's checks on the serialized POST; returns the names of the checks that failed. */
async function checkPaidPost(body: string, request: GeneralImageServiceRequest, focus: GeminiFocusWindow, target: string): Promise<string[]> {
  const failed: string[] = [];
  const parsed = JSON.parse(body) as { input?: WirePart[] };
  const parts = parsed.input ?? [];
  const images = parts.filter(part => part.type === 'image');
  const instruction = parts.find(part => part.type === 'text' && /Edit Image 1 in place/u.test(part.text ?? ''))?.text ?? '';
  const mentions = (instruction.match(new RegExp(`\\b${target}\\b`, 'giu')) ?? []).length;
  if (mentions !== 1) failed.push('brief-names-target');
  const { carrierWidth: cw, carrierHeight: ch } = focus.mapping;
  const sent = images[0]?.data ? jpeg.decode(Buffer.from(images[0].data, 'base64'), { useTArray: true }) : null;
  if (!sent || sent.width !== cw || sent.height !== ch || images.length > 2) failed.push('carrier');
  const mask = request.mask ? decodeGeneralImagePixels(request.mask) : null;
  if (mask) {
    const guide = prepareGeminiFullFrameMask(cropGeminiFocusWindow(mask, focus), focus.mapping);
    const needed = geminiRegionalMaskImageNeeded(request.patchKind, guide, cw, ch, 0);
    if (images.length === 2) {
      const sentMask = await decodeRgba8Png(Buffer.from(images[1]!.data ?? '', 'base64')).catch(() => null);
      let mismatched = sentMask && sentMask.width === cw && sentMask.height === ch ? 0 : 1;
      if (sentMask && mismatched === 0) for (let i = 0; i < guide.length; i += 4) if ((guide[i]! > 0) !== (sentMask.data[i]! > 0)) mismatched += 1;
      if (!needed || mismatched > 0 || !/Image 2/u.test(instruction)) failed.push('mask-gate');
    } else if (needed || /Image 2|\bmask\b|\bmarked\b/u.test(instruction)) {
      failed.push('mask-gate');
    }
  }
  return failed;
}

/**
 * The real Gemini full-frame service behind a stub fetcher. The catalog GET is answered with the model; the POST is
 * checked and answered with the scene's reply (a failed check answers 400, so the service refuses the call).
 */
export function createSynthPaidImageService(current: () => SynthScene, log: SynthAdapterLog) {
  let pending = null as { reply: Buffer | null; posts: number; failed: string[]; request: GeneralImageServiceRequest; focus: GeminiFocusWindow | null } | null;
  const fetcher = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method !== 'POST') return new Response(JSON.stringify({ models: [{ name: `models/${SYNTH_GEMINI_MODEL}` }] }), { status: 200 });
    const call = pending;
    if (!call) return new Response('{}', { status: 500 });
    call.posts += 1;
    const paid = current().paid;
    if (!paid || !call.focus || !call.reply) { call.failed.push('carrier'); return new Response('{}', { status: 400 }); }
    call.failed.push(...await checkPaidPost(String(init.body), call.request, call.focus, paid.targetNoun));
    if (call.failed.length) return new Response(JSON.stringify({ error: { message: `stub refused: ${call.failed.join(',')}` } }), { status: 400 });
    return new Response(JSON.stringify({
      status: 'completed', model: SYNTH_GEMINI_MODEL,
      usage: { total_input_tokens: 1200, total_output_tokens: 1290, total_thought_tokens: 0 },
      steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: call.reply.toString('base64') }] }],
    }), { status: 200 });
  }) as typeof fetch;
  const adapter = createGeminiFullFrameImageService({
    apiKey: 'synthetic-suite-no-key', maxCostMicrosPerCall: SYNTH_PAID_CALL_CEILING_MICROS, fetcher, imageSize: 'auto', focusWindow: 'auto',
  });
  return {
    status: (signal: AbortSignal) => adapter.status(signal),
    async imageEdit(request: GeneralImageServiceRequest, signal: AbortSignal) {
      const scene = current();
      const paid = scene.paid!;
      const focus = plannedFocus(request);
      const truth = resampleRgba(paid.replyTruth, request.source.width, request.source.height);
      pending = { reply: focus ? renderPaidReply(paid.reply, truth, focus) : null, posts: 0, failed: [], request, focus };
      const call = pending;
      try {
        const result = await adapter.imageEdit(request, signal);
        log.paid.push({ scene: scene.id, posts: call.posts, failedChecks: [...call.failed], reply: paid.reply, outcome: 'accepted' });
        return result;
      } catch (error) {
        const outcome = error instanceof Error ? error.message || error.name : String(error);
        log.paid.push({ scene: scene.id, posts: call.posts, failedChecks: [...call.failed], reply: paid.reply, outcome });
        throw error;
      } finally {
        pending = null;
      }
    },
  };
}

/** The scripted backend. `scene` is read at call time; `probe` is the honest critic's view of the scene's truth. */
export function createSynthBackend(
  current: () => SynthScene, log: SynthAdapterLog, options: SynthScriptOptions = {}, probe: () => SynthReviewProbe | null = () => null,
): GeneralImageWorkerBackend {
  let task = '';
  let reviews = 0;
  let repairs = 0;
  const paidService = createSynthPaidImageService(current, log);
  let paidStatus = null as NonNullable<GeneralImageWorkerStatus['imageService']> | null;
  return {
    // A scene without a paid block keeps the fixture status byte for byte (the five base scenes score as before).
    status: async signal => {
      if (!current().paid) return candidateFixtureStatus;
      paidStatus ??= await paidService.status(signal);
      return { ...candidateFixtureStatus, imageService: paidStatus };
    },
    propose: async request => {
      const mode = modelTurnMode(request);
      if (task !== request.taskId) { task = request.taskId; reviews = 0; repairs = 0; }
      const prompt = promptText(request);
      const wire = wireProjection(request);
      const review = request.layerProgram?.review;
      const findingBox = review?.deltaReview?.openFindings[0]?.box ?? request.layerProgram?.repair?.doubt.box ?? null;
      const truth = mode === 'review' || mode === 'repair' ? probe()?.measure(findingBox) ?? null : null;
      const delta = mode === 'review' && review?.deltaReview
        ? deltaDispositions(review.deltaReview.openFindings, { reviews, repairs }, probe()) : [];
      const reply = scriptedReply(current(), request, { reviews, repairs }, options, delta);
      const result = turnResult(request, reply);
      let admission = 'accepted';
      let admitted: GeneralImageProposal | null = null;
      if ('error' in wire) {
        // The agy provider never sends a turn its projection refused: the turn fails with the projection's error.
        const error = wire.error;
        admission = error instanceof GeneralImageModelTurnError ? `wire ${error.reason}: ${error.detail ?? '-'}` : `wire: ${String(error)}`;
      } else {
        try {
          admitted = validateGeneralImageModelProposal({ proposal: reply }, request);
        } catch (error) {
          if (!(error instanceof GeneralImageModelTurnError)) throw error;
          admission = error.detail ? `${error.reason}: ${error.detail}` : error.reason;
        }
      }
      log.turns.push({
        mode, role: request.role, promptTextBytes: prompt.bytes, previewCount: prompt.previews,
        wireTextBytes: 'error' in wire ? null : wire.textBytes,
        wireImageMimes: 'error' in wire ? [] : wire.mimes,
        wireCapHeld: !('error' in wire),
        truth, deltaFindings: delta,
        dossierPresent: prompt.text.includes(DOSSIER_HEADER), admission, replyKind: reply.kind,
        missedSiblingBoxes: [...prompt.text.matchAll(MISSED_SIBLING_LINE)].map(hit =>
          [Number(hit[1]), Number(hit[2]), Number(hit[3]), Number(hit[4])] as const),
        failureBrief: (request.layerProgram?.repair?.failureBrief?.length ?? 0) > 0,
        findingStrip: request.previews.some(preview => preview.assetId === REPAIR_FINDING_STRIP_ID),
      });
      if ('error' in wire) throw wire.error;
      if (!admitted) throw new GeneralImageModelTurnError('invalid-proposal', result.receipt, admission);
      // The draft a first review flags is the one every later delta review is measured against.
      if (mode === 'review' && !review?.deltaReview && reply.kind === 'layer-program-review'
        && (reply as { findings: readonly unknown[] }).findings.length > 0) probe()?.markFlagged();
      if (mode === 'review') reviews += 1;
      if (mode === 'repair') repairs += 1;
      return { ...result, proposal: admitted };
    },
    imageEdit: async (request, signal) => {
      log.imageEditCalls += 1;
      if (!current().paid) throw new Error('Paid image edits are off in the synthetic suite.');
      return paidService.imageEdit(request, signal);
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
