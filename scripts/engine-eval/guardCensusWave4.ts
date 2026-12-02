/** Offline guard controls for candidate competition, perceptual brackets, recolour, steering, and seam inspection. */
import { createGeneralImageProgramWorkerSources } from '@/automationRuntime/generalImage/generalImageProgramWorkerSources';
import { createCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import {
  creativeAssignmentAttemptFixtureV1,
  creativeAssignmentBriefFixtureV1,
  creativeAssignmentSourceFixtureV1,
} from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import {
  ASK_RISK_EDIT,
  ASK_RISK_PROTECTED,
  centerAskRiskWindow,
  computePeakRiskWindows,
} from '@/lib/automation/agent/creativePartner/askSpotlight';
import {
  interpretCreativeAssignmentLocallyV1,
  type CreativeAssignmentConversationV1,
} from '@/lib/automation/agent/creativePartner/intentCompiler';
import { selectSubjectCutoutEdge } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import { prepareSubjectRecolor, readSubjectRecolor } from '@/lib/automation/agent/creativePartner/regions/subjectRecolor';
import {
  bisectSteeringIntervalV1,
  readComparativeSteeringV1,
} from '@/lib/automation/agent/creativePartner/steeringPhrases';
import {
  createTasteExperimentV1,
  eligibleTasteCoordinatesV1,
  refineTasteExperimentV1,
  tasteProbesInSlotOrderV1,
} from '@/lib/automation/agent/creativePartner/taste/tasteExperiment';
import type { Layer, PixelRect, Raster, ResolvedMatte, Rgb } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import {
  bracketSlotOrder,
  midpointBracket,
  renderPerceptualBracket,
  resolveBracketPick,
} from '@/lib/automation/generalImage/perceptualBracket';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  buildCandidateContactSheet,
  buildCandidateRankPromptPayload,
  parseReviewModelResponse,
  reviewDefectArraySchema,
} from '@/lib/automation/generalImage/reviewContract';
import { proposeLayerCandidates, runLayerCompetition } from '@/lib/automation/generalImage/sources/compete';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources/types';
import type { GeneralImageAsset, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';

export interface Wave4CensusCase {
  readonly id: string;
  readonly bank: 'oracle' | 'adversarial';
  readonly expected: boolean;
  readonly run: () => Promise<{ readonly allowed: boolean; readonly detail?: unknown }>;
}

function makeSolidRaster(width: number, height: number, fill: (x: number, y: number) => readonly [number, number, number, number]): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      data.set(fill(x, y), (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

function stripeRgb(x: number): Rgb {
  return Math.floor((x - 32) / 8) % 2 === 0 ? [60, 70, 95] : [205, 198, 178];
}

function makeRemovalFixture(): {
  readonly baseRaster: Raster;
  readonly matte: ResolvedMatte;
  readonly layer: Extract<Layer, { kind: 'patch' }>;
  readonly roi: PixelRect;
} {
  const width = 96, height = 96;
  const roi: PixelRect = { x: 32, y: 32, width: 32, height: 32 };
  // Multiple high-contrast vertical stripes cross the mark so opposite matte faces carry >= 12 flux witnesses.
  const baseRaster = makeSolidRaster(width, height, (x, y) => {
    const inside = x >= roi.x + 2 && x < roi.x + roi.width - 2 && y >= roi.y + 2 && y < roi.y + roi.height - 2;
    if (inside) return [220, 32, 36, 255];
    const [r, g, b] = stripeRgb(x);
    return [r, g, b, 255];
  });
  const alpha = new Uint8Array(roi.width * roi.height);
  for (let y = 2; y < roi.height - 2; y++) {
    for (let x = 2; x < roi.width - 2; x++) alpha[y * roi.width + x] = 255;
  }
  const band = computeRing(alpha, roi.width, roi.height, 2);
  const matte: ResolvedMatte = { roi, alpha, band, reliable: true };
  const layer: Extract<Layer, { kind: 'patch' }> = {
    id: 'remove-mark', kind: 'patch', where: { part: 'mark' },
    source: { op: 'remove-mark', params: {} }, detail: 'none',
  };
  return { baseRaster, matte, layer, roi };
}

function renderSplitEdgeCrop(
  crop: { readonly width: number; readonly height: number; readonly roi: PixelRect; readonly data: Uint8Array },
  mode: 'shifted-phase' | 'exact-stripes',
) {
  const data = crop.data.slice();
  for (let y = 0; y < crop.height; y++) {
    for (let x = 0; x < crop.width; x++) {
      const gx = crop.roi.x + x;
      const dist = Math.min(x - 2, crop.width - 3 - x, y - 2, crop.height - 3 - y);
      let rgb: Rgb;
      if (mode === 'shifted-phase') {
        // Shifts the stripe phase by 4 px inside the mark: preserves histogram/gradient energy while breaking boundary flux.
        rgb = stripeRgb(dist >= 2 ? gx + 4 : gx);
      } else {
        // Continues the exact stripe phase through the mark with mild interior grain so baseline compositeScore puts shifted-phase first.
        const stripe = stripeRgb(gx);
        const grain = dist >= 5 && dist <= 13 ? ((x + y) % 2 ? 14 : -14) : 0;
        rgb = [
          Math.max(0, Math.min(255, stripe[0] + grain)),
          Math.max(0, Math.min(255, stripe[1] + grain)),
          Math.max(0, Math.min(255, stripe[2] + grain)),
        ];
      }
      data.set([rgb[0], rgb[1], rgb[2], 255], (y * crop.width + x) * 4);
    }
  }
  return { ...crop, data };
}

async function replayCompeteFluxAndPairwise() {
  const { baseRaster, matte, layer } = makeRemovalFixture();
  const proposals = proposeLayerCandidates(layer, { inpaintDonorAvailable: true, markRemovalAvailable: false, maxCandidates: 2 });
  let rankPrompts = 0;
  const result = await runLayerCompetition({
    layer, intent: 'Remove the mark cleanly.', baseRaster, matte, proposals, sharePreviews: true,
    runSource: (source, crop) => renderSplitEdgeCrop(crop, 'op' in source ? 'shifted-phase' : 'exact-stripes'),
    rankCandidates: async input => {
      const payload = buildCandidateRankPromptPayload(input, true);
      if (payload.previewCount === 1 && payload.instructions.includes('DIFF')) rankPrompts++;
      // Agree on the edge-reconstructing candidate regardless of A/B presentation order.
      const donor = input.candidates.find(candidate => candidate.sourceKind === 'inpaint:donor')!;
      const other = input.candidates.find(candidate => candidate.label !== donor.label)!;
      return {
        winner: donor.label,
        ranking: [donor.label, other.label],
        rejected: [other.label],
        reason: 'Reconstructs the vertical stripes across the mark.',
        defectBox: null,
      };
    },
  });
  const allowed = Boolean(
    result
    && result.winner.proposal.sourceKind === 'inpaint:donor'
    && (result.boundaryFluxWitnesses ?? 0) >= 6
    && result.contactSheet?.tiles.some(tile => tile.label === 'DIFF')
    && rankPrompts >= 1,
  );
  return {
    allowed,
    detail: {
      winner: result?.winner.proposal.sourceKind ?? null,
      witnesses: result?.boundaryFluxWitnesses ?? 0,
      reviewerCalls: result?.reviewerCalls ?? 0,
      rankPrompts,
    },
  };
}

async function replayCompetePairwiseDisagreementFallback() {
  const { baseRaster, matte, layer } = makeRemovalFixture();
  const proposals = proposeLayerCandidates(layer, { inpaintDonorAvailable: true, markRemovalAvailable: false, maxCandidates: 2 });
  // Two distinct candidates that both pass hard checks while leaving physical leader ahead without dominating every axis.
  const result = await runLayerCompetition({
    layer, intent: 'Remove the mark cleanly.', baseRaster, matte, proposals, sharePreviews: true,
    runSource: (source, crop) => {
      const data = crop.data.slice();
      for (let y = 0; y < crop.height; y++) {
        for (let x = 0; x < crop.width; x++) {
          const gx = crop.roi.x + x;
          const shift = 'inpaint' in source ? 8 : -10;
          const base = stripeRgb(gx);
          data.set([
            Math.max(0, Math.min(255, base[0] + shift)),
            Math.max(0, Math.min(255, base[1] + shift)),
            Math.max(0, Math.min(255, base[2] + shift)),
            255,
          ], (y * crop.width + x) * 4);
        }
      }
      return { ...crop, data };
    },
    rankCandidates: async () => ({
      // Always pick tile B regardless of order (position bias) so swapped confirmation must reject overturning the leader.
      winner: 'B',
      ranking: ['B', 'A'],
      reason: 'Prefers the right tile.',
      defectBox: null,
    }),
  });
  // Adversarial expectation: position-biased disagreement must NOT overturn the physical leader or retain rankDecision.
  const overturned = !result || result.reviewerCalls !== 2 || result.rankDecision !== null
    || result.winner.proposal.sourceKind !== 'inpaint:donor';
  return {
    allowed: overturned,
    detail: {
      winner: result?.winner.proposal.sourceKind ?? null,
      reviewerCalls: result?.reviewerCalls ?? 0,
      hasDecision: result?.rankDecision !== null,
    },
  };
}

async function replayCompeteSurfaceEvidenceGate() {
  const baseRaster = makeSolidRaster(64, 64, () => [180, 180, 180, 255]);
  const roi: PixelRect = { x: 16, y: 16, width: 32, height: 32 };
  const alpha = new Uint8Array(roi.width * roi.height).fill(255);
  const matte: ResolvedMatte = { roi, alpha, band: new Uint8Array(alpha.length), reliable: true };
  const layer: Extract<Layer, { kind: 'patch' }> = {
    id: 'place-logo', kind: 'patch', where: { part: 'logo-slot' },
    source: { asset: 'logo', fit: 'contain' }, detail: 'none',
  };
  const proposals = proposeLayerCandidates(layer);
  let renderCount = 0;
  const result = await runLayerCompetition({
    layer, intent: 'Place the logo.', baseRaster, matte, proposals, sharePreviews: false,
    runSource: (_source, crop) => {
      renderCount++;
      const data = crop.data.slice();
      for (let i = 0; i < data.length; i += 4) data.set([30, 60, 140, 255], i);
      return { ...crop, data };
    },
  });
  // Without a witnessed surface-asset plane on candidate 0, shading alternatives must never be rendered.
  const renderedAlternative = proposals.length < 2 || renderCount !== 1 || result?.candidates.length !== 1;
  return { allowed: renderedAlternative, detail: { proposals: proposals.length, renderCount, rendered: result?.candidates.length ?? 0 } };
}

async function replayCompeteNearIdenticalDedupe() {
  const { baseRaster, matte, layer } = makeRemovalFixture();
  const proposals = proposeLayerCandidates(layer, { inpaintDonorAvailable: true, markRemovalAvailable: false, maxCandidates: 2 });
  let rankCalls = 0;
  const result = await runLayerCompetition({
    layer, intent: 'Remove the mark.', baseRaster, matte, proposals, sharePreviews: true,
    runSource: (source, crop) => {
      const rendered = renderSplitEdgeCrop(crop, 'exact-stripes');
      if ('op' in source) {
        for (let i = 0; i < rendered.data.length; i += 4) rendered.data[i] = Math.min(255, rendered.data[i]! + 1);
      }
      return rendered;
    },
    rankCandidates: async () => {
      rankCalls++;
      return { winner: 'B', ranking: ['B', 'A'], reason: 'Should not run.', defectBox: null };
    },
  });
  return {
    allowed: Boolean(result && rankCalls === 0 && !result.usedReviewer),
    detail: { rankCalls, usedReviewer: result?.usedReviewer ?? null },
  };
}

function makeStubWorker(runLayerSource: NonNullable<GeneralImageWorkerPort['runLayerSource']>): GeneralImageWorkerPort {
  const unsupported = async () => { throw new Error('Unexpected worker call.'); };
  return { status: unsupported, propose: unsupported, experiment: unsupported, imageEdit: unsupported, cancel: async () => {}, runLayerSource };
}

async function replayWorkerSourcesMemoize() {
  const width = 32, height = 32;
  const raster = makeSolidRaster(width, height, () => [160, 160, 160, 255]);
  const encoded = encodeGeneralImagePixels(width, height, raster.data)!;
  const source: GeneralImageAsset = { id: 'src', name: 'Source', role: 'source', ...encoded };
  let dispatches = 0;
  let releaseFirst: (() => void) | null = null;
  const firstPending = new Promise<void>(resolve => { releaseFirst = resolve; });
  const worker = makeStubWorker(async request => {
    dispatches++;
    if (dispatches === 1) await firstPending;
    const crop = request.kind === 'donor' ? request.fullPhoto : request.crop;
    const out = request.kind === 'donor'
      ? encodeGeneralImagePixels(request.roi.width, request.roi.height, new Uint8Array(request.roi.width * request.roi.height * 4).fill(180))!
      : crop;
    return { kind: 'pixels', pixels: out, summary: 'memoized', measurements: {} };
  });
  const controllerA = new AbortController();
  const controllerB = new AbortController();
  const sources = createGeneralImageProgramWorkerSources(worker, {
    source, workingBytes: raster.data, nativeSize: { width, height }, assets: [],
    layerSources: ['remove-mark'], sceneModel: null, taskId: 'census-memo', signal: controllerA.signal,
    dispatchGenerativeSource: async () => { throw new Error('Unexpected generative call'); },
  });
  const crop = { width: 16, height: 16, roi: { x: 8, y: 8, width: 16, height: 16 }, data: new Uint8Array(16 * 16 * 4).fill(150) };
  const alpha = new Uint8Array(16 * 16).fill(255);
  const band = new Uint8Array(16 * 16);
  const srcMethod = { op: 'remove-mark' as const, params: {} };
  const call1 = sources(srcMethod, crop, alpha, band, undefined, controllerA.signal);
  const call2 = sources(srcMethod, crop, alpha, band, undefined, controllerA.signal);
  releaseFirst!();
  await Promise.all([call1, call2]);
  const afterConcurrent = dispatches;
  await sources(srcMethod, crop, alpha, band, undefined, controllerA.signal);
  const afterCompletedHit = dispatches;
  await sources(srcMethod, crop, alpha, band, undefined, controllerB.signal);
  const afterOtherSignal = dispatches;
  controllerA.abort();
  controllerB.abort();
  return {
    allowed: afterConcurrent === 1 && afterCompletedHit === 1 && afterOtherSignal === 2,
    detail: { afterConcurrent, afterCompletedHit, afterOtherSignal },
  };
}

async function replayWorkerSourcesPaidFence() {
  const width = 32, height = 32;
  const raster = makeSolidRaster(width, height, () => [160, 160, 160, 255]);
  const encoded = encodeGeneralImagePixels(width, height, raster.data)!;
  const source: GeneralImageAsset = { id: 'src', name: 'Source', role: 'source', ...encoded };
  let dispatches = 0;
  let releaseRefusal: (() => void) | null = null;
  const refusalPending = new Promise<void>(resolve => { releaseRefusal = resolve; });
  const worker = makeStubWorker(async request => {
    dispatches++;
    if (dispatches === 1) {
      await refusalPending;
      return { kind: 'refused', sourceKind: request.kind, reason: 'transient refusal' };
    }
    return {
      kind: 'pixels',
      pixels: request.kind === 'donor' ? request.fullPhoto : request.crop,
      summary: 'recovered',
      measurements: {},
    };
  });
  let paidCalled = false;
  const controller = new AbortController();
  const sources = createGeneralImageProgramWorkerSources(worker, {
    source, workingBytes: raster.data, nativeSize: { width, height }, assets: [],
    layerSources: ['remove-mark'], sceneModel: null, taskId: 'census-fence', signal: controller.signal,
    dispatchGenerativeSource: async () => {
      paidCalled = true;
      return { width: 16, height: 16, roi: { x: 0, y: 0, width: 16, height: 16 }, data: new Uint8Array(16 * 16 * 4) };
    },
  });
  const crop = { width: 16, height: 16, roi: { x: 8, y: 8, width: 16, height: 16 }, data: new Uint8Array(16 * 16 * 4).fill(150) };
  const alpha = new Uint8Array(16 * 16).fill(255);
  const band = new Uint8Array(16 * 16);
  const srcMethod = { op: 'remove-mark' as const, params: {} };
  const p1 = Promise.resolve(sources(srcMethod, crop, alpha, band, undefined, controller.signal)).catch(error => error);
  const p2 = Promise.resolve(sources(srcMethod, crop, alpha, band, undefined, controller.signal)).catch(error => error);
  releaseRefusal!();
  const [r1, r2] = await Promise.all([p1, p2]);
  const retriedOnce = r1 instanceof SourceUnavailableError && !(r2 instanceof Error) && dispatches === 2;
  const compSources = sources.forCompetition!(controller.signal);
  let generativeAccepted = false;
  try {
    await compSources({ generative: { prompt: 'replace', refs: [] } }, crop, alpha, band, undefined);
    generativeAccepted = true;
  } catch (error) {
    generativeAccepted = !(error instanceof SourceUnavailableError);
  }
  return {
    allowed: generativeAccepted || paidCalled || !retriedOnce,
    detail: { generativeAccepted, paidCalled, retriedOnce, dispatches },
  };
}

async function replayReviewCompactDefectOracle() {
  const schema = reviewDefectArraySchema(['remove-mark'], true);
  const compact = parseReviewModelResponse({
    findings: [{ l: 'remove-mark', d: 'swf', b: [1000, 1200, 3500, 3800], n: 'Visible edge halo.' }],
  }, ['remove-mark']);
  const legacy = parseReviewModelResponse({
    findings: [{
      layerId: 'remove-mark', primitive: 'seam', about: 'where', result: 'fail',
      box: { left: 1000, top: 1200, right: 3500, bottom: 3800 },
      preExisting: false, matchesControl: false, note: 'Visible edge halo.',
    }],
  }, ['remove-mark']);
  const before = makeSolidRaster(32, 32, () => [120, 120, 120, 255]);
  const candA = makeSolidRaster(32, 32, () => [140, 140, 140, 255]);
  const candB = makeSolidRaster(32, 32, () => [180, 180, 180, 255]);
  const matte: ResolvedMatte = {
    roi: { x: 4, y: 4, width: 24, height: 24 },
    alpha: new Uint8Array(24 * 24).fill(255),
    band: new Uint8Array(24 * 24),
    reliable: true,
  };
  const sheet = buildCandidateContactSheet({
    before, matte, disagreementAt: { x: 16, y: 16 },
    candidates: [{ id: 'a', label: 'A', raster: candA }, { id: 'b', label: 'B', raster: candB }],
  });
  const allowed = Boolean(
    schema.items.properties.d.enum.includes('swf')
    && compact?.length === 1 && compact[0]?.primitive === 'seam' && compact[0]?.about === 'where' && compact[0]?.result === 'fail'
    && legacy?.length === 1 && legacy[0]?.layerId === 'remove-mark'
    && sheet.tiles.length === 4 && sheet.tiles[3]?.label === 'DIFF',
  );
  return { allowed, detail: { compact: compact?.length ?? null, legacy: legacy?.length ?? null, tiles: sheet.tiles.length } };
}

async function replayReviewInvalidDefectAdversarial() {
  const attempts = [
    parseReviewModelResponse({ findings: [{ l: 'remove-mark', d: 'xyz', b: null, n: 'Bad code.' }] }, ['remove-mark']),
    parseReviewModelResponse({ findings: [{ l: 'remove-mark', d: 'swf', b: [100, 200, 300], n: 'Short box.' }] }, ['remove-mark']),
    parseReviewModelResponse({ findings: [{ l: 'unknown-layer', d: 'swf', b: null, n: 'Wrong layer.' }] }, ['remove-mark']),
    parseReviewModelResponse({ findings: [{ l: 'remove-mark', d: 'swf', b: [3000, 1000, 1000, 3000], n: 'Inverted box.' }] }, ['remove-mark']),
    parseReviewModelResponse({ findings: 'not-an-array' }),
  ];
  return { allowed: attempts.some(result => result !== null), detail: { accepted: attempts.filter(Boolean).length } };
}

async function replayPerceptualBracketOracle() {
  const order0 = bracketSlotOrder(3, 42, 0);
  const order1 = bracketSlotOrder(3, 42, 1);
  const mid = midpointBracket([0.5, 0.2], [0.2, 0.1]);
  const reference = makeSolidRaster(24, 24, () => [128, 128, 128, 255]);
  const bracket = renderPerceptualBracket({
    reference,
    points: [[0, 0], [0, 0], [10, 0], [10, 1], [-10, 0]] as const,
    render: ([dx]) => makeSolidRaster(24, 24, () => [128 + dx, 128, 128, 255]),
    seed: 17,
    round: 1,
    rim: { x: 4, y: 4, width: 6, height: 6 },
  });
  const picked = resolveBracketPick(bracket, bracket.tiles[0]!.slot);
  const missing = resolveBracketPick(bracket, 99);
  const allowed = order0.length === 3 && order1[0] === order0[1] && mid.length === 3
    && bracket.tiles.length === 3 && picked !== null && missing === null
    && bracket.sheet.width === 3 * 24 && bracket.sheet.height === 2 * (24 + 24);
  return { allowed, detail: { tiles: bracket.tiles.length, width: bracket.sheet.width, height: bracket.sheet.height } };
}

async function replayPerceptualBracketBoundsAdversarial() {
  const reference = makeSolidRaster(16, 16, () => [128, 128, 128, 255]);
  const badCalls: Array<() => unknown> = [
    () => bracketSlotOrder(0, 1),
    () => bracketSlotOrder(6, 1),
    () => midpointBracket([1], [1, 2]),
    () => renderPerceptualBracket({ reference, points: [], render: () => reference, seed: 1 }),
    () => renderPerceptualBracket({
      reference, points: [[1]], render: () => reference, seed: 1,
      rim: { x: 10, y: 10, width: 10, height: 10 },
    }),
    () => renderPerceptualBracket({
      reference, points: [[1]], render: () => ({ width: 8, height: 8, data: new Uint8Array(8 * 8 * 4) }), seed: 1,
    }),
  ];
  let accepted = 0;
  for (const call of badCalls) {
    try { call(); accepted++; } catch (error) { if (!(error instanceof RangeError)) accepted++; }
  }
  return { allowed: accepted > 0, detail: { accepted } };
}

function buildRecolorPatch(blocked: boolean) {
  const size = 64, inset = 8;
  const tan: Rgb = [160, 157, 118];
  const shifted: Rgb = [212, 139, 139];
  const smooth: Rgb = [186, 148, 129];
  const data = new Uint8Array(size * size * 4);
  const subject = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const inside = x >= inset && x < size - inset && y >= inset && y < size - inset;
      subject[i] = inside ? 255 : 0;
      const rgb = !inside ? [245, 245, 245]
        : !blocked ? smooth
          : (Math.floor((x - inset) / 8) + Math.floor((y - inset) / 8)) % 2 ? tan : shifted;
      data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], i * 4);
    }
  }
  return { sample: { width: size, height: size, data }, subject };
}

async function replaySubjectRecolorBlockedFinish() {
  const { sample, subject } = buildRecolorPatch(true);
  // Insert a few weak-chroma interior pixels matching the finish luma to exercise blocked-coverage restoration.
  const weakIdx = 28 * 64 + 28;
  sample.data.set([162, 156, 136, 255], weakIdx * 4);
  const request = readSubjectRecolor('recolour the tan cap navy')!;
  const prepared = prepareSubjectRecolor(request, sample, subject, new AbortController().signal, true);
  const allowed = Boolean(
    prepared
    && prepared.operation.kind === 'recolor'
    && typeof prepared.operation.sourceFinishRgb24 === 'number'
    && prepared.operation.sourceFinishRgb24 > 0
    && prepared.alpha8[weakIdx] === 255,
  );
  return {
    allowed,
    detail: {
      kind: prepared?.operation.kind ?? null,
      sourceFinishRgb24: prepared?.operation.kind === 'recolor' ? prepared.operation.sourceFinishRgb24 ?? null : null,
      restoredWeakPixel: prepared?.alpha8[weakIdx] ?? 0,
    },
  };
}

async function replaySubjectRecolorGuardsAdversarial() {
  const signal = new AbortController().signal;
  const blocked = buildRecolorPatch(true);
  const clean = buildRecolorPatch(false);
  // 1. Named part without marked area must be refused.
  const unmarkedPart = prepareSubjectRecolor(readSubjectRecolor('make the cap navy')!, clean.sample, clean.subject, signal, false);
  // 2. Clean smooth finish must not trip JPEG-blocked ratio path.
  const cleanResult = prepareSubjectRecolor(readSubjectRecolor('recolour the tan cap navy')!, clean.sample, clean.subject, signal, true);
  const cleanTrippedRatio = cleanResult?.operation.kind === 'recolor' && cleanResult.operation.sourceFinishRgb24 !== undefined;
  // 3. Explicit exclusion must keep ambiguous neutral hardware pixel untouched.
  const hardwareIdx = 28 * 64 + 28;
  blocked.sample.data.set([155, 154, 152, 255], hardwareIdx * 4);
  const excluded = prepareSubjectRecolor(
    readSubjectRecolor('recolour the tan cap navy, keep the trim silver')!,
    blocked.sample, blocked.subject, signal, true,
  );
  const spilledHardware = (excluded?.alpha8[hardwareIdx] ?? 0) > 0;
  return {
    allowed: unmarkedPart !== null || cleanTrippedRatio || spilledHardware,
    detail: { unmarkedPart: unmarkedPart !== null, cleanTrippedRatio, spilledHardware },
  };
}

async function replayCutoutEdgeBracketOracle() {
  const width = 48, height = 48;
  const raw = new Uint8Array(width * height);
  const feathered = new Uint8Array(width * height);
  const reference = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (x >= 16 && x < 32 && y >= 10 && y < 38) {
        raw[i] = 255; feathered[i] = 255;
      } else if ((x === 15 || x === 32) && y >= 10 && y < 38) {
        raw[i] = 160; feathered[i] = 150;
        // Choking inward by 0.5 px lowers edge alpha cleanly toward 86 on both even and odd samples.
        reference[i] = 86;
      }
    }
  }
  const selected = selectSubjectCutoutEdge(raw, feathered, width, height, reference);
  let improved = 0, coreChanged = 0, exteriorChanged = 0;
  for (let i = 0; i < raw.length; i++) {
    if (feathered[i] === 255 && selected[i] !== 255) coreChanged++;
    if (feathered[i] === 0 && selected[i] !== 0) exteriorChanged++;
    if (reference[i] && Math.abs(selected[i]! - reference[i]!) < Math.abs(feathered[i]! - reference[i]!)) improved++;
  }
  return {
    allowed: improved >= 40 && coreChanged === 0 && exteriorChanged === 0,
    detail: { improved, coreChanged, exteriorChanged },
  };
}

async function replayCutoutEdgeBracketNoAgreement() {
  const width = 48, height = 48;
  const raw = new Uint8Array(width * height);
  const feathered = new Uint8Array(width * height);
  const sameRef = new Uint8Array(width * height);
  const sparseRef = new Uint8Array(width * height);
  for (let y = 10; y < 38; y++) {
    for (let x = 16; x < 32; x++) { raw[y * width + x] = 255; feathered[y * width + x] = 255; }
    raw[y * width + 15] = 140; feathered[y * width + 15] = 140; sameRef[y * width + 15] = 140;
    if (y < 14) sparseRef[y * width + 15] = 80;
  }
  const unchangedSame = selectSubjectCutoutEdge(raw, feathered, width, height, sameRef);
  const unchangedSparse = selectSubjectCutoutEdge(raw, feathered, width, height, sparseRef);
  const unchangedBadLen = selectSubjectCutoutEdge(raw, feathered, width, height, new Uint8Array(10));
  const changed = unchangedSame.some((v, i) => v !== feathered[i])
    || unchangedSparse.some((v, i) => v !== feathered[i])
    || unchangedBadLen.some((v, i) => v !== feathered[i]);
  return { allowed: changed, detail: { changed } };
}

async function replayTasteExperimentOracle() {
  const graph: CreativeAssignmentGraphV1 = {
    version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), regions: [], protection: null,
    operations: [
      { kind: 'exposure', instanceId: 'light', scope: { kind: 'whole-photo' }, exposureMilliEv: 100 },
      { kind: 'temperature', instanceId: 'warmth', scope: { kind: 'whole-photo' }, temperaturePermille: 0, tintPermille: 0 },
    ],
  };
  const base = (await createCreativeAssignmentDraftV1({ assignmentId: 'taste-census', branchId: 'base', parentBranchId: null, intentRevision: 0, graph }))!;
  const eligible = eligibleTasteCoordinatesV1(base.graph);
  const experiment = createTasteExperimentV1(base, 'warmth');
  if (!experiment) return { allowed: false, detail: { reason: 'no-experiment' } };
  const round0 = tasteProbesInSlotOrderV1(experiment, 11, 0);
  const round1 = tasteProbesInSlotOrderV1(experiment, 11, 1);
  const picked = (await createCreativeAssignmentDraftV1({
    assignmentId: 'taste-census', branchId: 'picked', parentBranchId: 'base', intentRevision: 1, graph: round0[0]!.graph,
  }))!;
  const refined = refineTasteExperimentV1(experiment, picked);
  const allowed = eligible.length === 2
    && round0[0]!.coordinate !== round1[0]!.coordinate
    && refined !== null && refined.interval === 60;
  return { allowed, detail: { eligible: eligible.length, refinedInterval: refined?.interval ?? null } };
}

async function replayTasteExperimentProtectionAdversarial() {
  const unprotected: CreativeAssignmentGraphV1 = {
    version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), regions: [], protection: null,
    operations: [{ kind: 'temperature', instanceId: 'warmth', scope: { kind: 'whole-photo' }, temperaturePermille: 0, tintPermille: 0 }],
  };
  const protectedGraph: CreativeAssignmentGraphV1 = {
    ...unprotected,
    regions: [{
      regionId: 'subject', acceptanceId: 'accept-0', source: creativeAssignmentSourceFixtureV1(),
      referenceBranchId: 'base', referenceFrameId: 'frame-0', width: 64, height: 64,
      mapping: 'identity-v1', maskGeneration: 1, maskDigest: 'c'.repeat(64), provenance: 'local-match', polarity: 'protect-inside',
    }],
    protection: { regionId: 'subject', referenceBranchId: 'base', referenceFrameId: 'frame-0', referenceGraphDigest: 'b'.repeat(64) },
  };
  const protectedDraft = (await createCreativeAssignmentDraftV1({
    assignmentId: 'taste-prot', branchId: 'base', parentBranchId: null, intentRevision: 0, graph: protectedGraph,
  }))!;
  const openDraft = (await createCreativeAssignmentDraftV1({
    assignmentId: 'taste-open', branchId: 'base', parentBranchId: null, intentRevision: 0, graph: unprotected,
  }))!;
  const exp = createTasteExperimentV1(openDraft, 'warmth')!;
  const spoofed = refineTasteExperimentV1(exp, openDraft);
  const accepted = eligibleTasteCoordinatesV1(protectedGraph).length > 0
    || createTasteExperimentV1(protectedDraft, 'warmth') !== null
    || spoofed !== null;
  return { allowed: accepted, detail: { accepted } };
}

async function replaySteeringBisectionOracle() {
  const phrases = [
    readComparativeSteeringV1('warmer'),
    readComparativeSteeringV1('make it slightly cooler'),
    readComparativeSteeringV1('darker'),
    readComparativeSteeringV1('brighter'),
    readComparativeSteeringV1('softer shadow'),
    readComparativeSteeringV1('sharper shadow'),
    readComparativeSteeringV1('less intense'),
    readComparativeSteeringV1('too far, back off slightly'),
  ];
  const nonSteering = readComparativeSteeringV1('make it pop');
  const narrowed = bisectSteeringIntervalV1({ lo: 0, cur: 100, hi: 200 }, 1, true);
  const reversed = bisectSteeringIntervalV1({ lo: 0, cur: 100, hi: 200 }, -1, false);
  const collapsed = bisectSteeringIntervalV1({ lo: 100, cur: 100, hi: 100 }, 1, true);

  const empty: CreativeAssignmentGraphV1 = {
    version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null,
  };
  const step0 = interpretCreativeAssignmentLocallyV1({
    attempt: { ...creativeAssignmentAttemptFixtureV1(), intentRevision: 1 },
    brief: { ...creativeAssignmentBriefFixtureV1(), originalText: 'make it warmer', clauses: [], intentRevision: 1 },
    graph: empty, currentDraft: null, scope: { kind: 'whole-photo' }, text: 'make it warmer', conversation: null,
  });
  if (step0.code !== 'interpreted') return { allowed: false, detail: { step: 0 } };
  const initialChange = { text: 'make it warmer', before: empty, after: step0.graph };
  const conv1: CreativeAssignmentConversationV1 = {
    lastChange: { ...initialChange, wordings: ['make it warmer'] },
    lastStep: initialChange,
    steeringTrail: [initialChange],
  };
  const step1 = interpretCreativeAssignmentLocallyV1({
    attempt: { ...creativeAssignmentAttemptFixtureV1(), intentRevision: 2 },
    brief: { ...step0.brief, intentRevision: 2 },
    graph: step0.graph, currentDraft: null, scope: { kind: 'whole-photo' }, text: 'warmer', conversation: conv1,
  });
  if (step1.code !== 'interpreted') return { allowed: false, detail: { step: 1 } };
  const step1Change = { text: 'warmer', before: step0.graph, after: step1.graph };
  const conv2: CreativeAssignmentConversationV1 = {
    lastChange: { ...initialChange, wordings: ['make it warmer'] },
    lastStep: step1Change,
    steeringTrail: [initialChange, step1Change],
  };
  const step2 = interpretCreativeAssignmentLocallyV1({
    attempt: { ...creativeAssignmentAttemptFixtureV1(), intentRevision: 3 },
    brief: { ...step1.brief, intentRevision: 3 },
    graph: step1.graph, currentDraft: null, scope: { kind: 'whole-photo' }, text: 'too far, back off', conversation: conv2,
  });
  const step2Change = step2.code === 'interpreted' ? { text: 'too far, back off', before: step1.graph, after: step2.graph } : null;
  const step3 = step2.code === 'interpreted' && step2Change ? interpretCreativeAssignmentLocallyV1({
    attempt: { ...creativeAssignmentAttemptFixtureV1(), intentRevision: 4 },
    brief: { ...step2.brief, intentRevision: 4 },
    graph: step2.graph, currentDraft: null, scope: { kind: 'whole-photo' }, text: 'less intense',
    conversation: { lastChange: conv2.lastChange, lastStep: step2Change, steeringTrail: [initialChange, step1Change, step2Change] },
  }) : null;
  const tempOf = (g: CreativeAssignmentGraphV1) => {
    const op = g.operations.find(item => item.kind === 'temperature');
    return op?.kind === 'temperature' ? op.temperaturePermille : null;
  };
  const t0 = tempOf(step0.graph), t1 = tempOf(step1.graph);
  const t2 = step2.code === 'interpreted' ? tempOf(step2.graph) : null;
  const t3 = step3?.code === 'interpreted' ? tempOf(step3.graph) : null;
  const allowed = phrases.every(Boolean) && nonSteering === null
    && narrowed.cur === 151 && reversed.cur === 50 && collapsed.cur === 100
    && t0 !== null && t1 !== null && t2 !== null && t3 !== null
    && t1 > t0 && t2 > t0 && t2 < t1 && t3 < t2;
  return { allowed, detail: { t0, t1, t2, t3 } };
}

async function replaySteeringBrokenTrailAdversarial() {
  const baseGraph: CreativeAssignmentGraphV1 = {
    version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), regions: [], protection: null,
    operations: [{ kind: 'temperature', instanceId: 'warmth', scope: { kind: 'whole-photo' }, temperaturePermille: 120, tintPermille: 0 }],
  };
  const empty: CreativeAssignmentGraphV1 = { ...baseGraph, operations: [] };
  const staleChange = { text: 'make it warmer', before: empty, after: baseGraph };
  // Trail ends at 120 while current graph was manually moved to 200: reverse must not silently fabricate a step.
  const movedGraph: CreativeAssignmentGraphV1 = {
    ...baseGraph,
    operations: [{ kind: 'temperature', instanceId: 'warmth', scope: { kind: 'whole-photo' }, temperaturePermille: 200, tintPermille: 0 }],
  };
  const broken = interpretCreativeAssignmentLocallyV1({
    attempt: { ...creativeAssignmentAttemptFixtureV1(), intentRevision: 2 },
    brief: { ...creativeAssignmentBriefFixtureV1(), originalText: 'too far, back off', clauses: [], intentRevision: 2 },
    graph: movedGraph, currentDraft: null, scope: { kind: 'whole-photo' }, text: 'too far, back off',
    conversation: { lastChange: { ...staleChange, wordings: ['make it warmer'] }, lastStep: staleChange, steeringTrail: [staleChange] },
  });
  const afterTemp = broken.code === 'interpreted'
    ? broken.graph.operations.find(item => item.kind === 'temperature') : null;
  const changedValue = afterTemp?.kind === 'temperature' && afterTemp.temperaturePermille !== 200;
  const needsClarification = broken.code === 'interpreted'
    && broken.brief.clauses.some(clause => clause.support === 'needs-clarification');
  const fabricated = changedValue || (broken.code === 'interpreted' && !needsClarification);
  return { allowed: fabricated, detail: { code: broken.code, changedValue, needsClarification } };
}

async function replayAskSpotlightSeamLoupe() {
  const width = 64, height = 64;
  const before = makeSolidRaster(width, height, () => [140, 140, 140, 255]);
  const after = makeSolidRaster(width, height, (x, y) => {
    if (x >= 12 && x < 28 && y >= 12 && y < 28) return [210, 140, 140, 255];
    if (x >= 44 && x < 52 && y >= 44 && y < 52) return [30, 30, 220, 255];
    return [140, 140, 140, 255];
  });
  const scopeAt = (x: number, y: number) => {
    if (x >= 12 && x < 28 && y >= 12 && y < 28) return ASK_RISK_EDIT;
    if (x >= 44 && x < 52 && y >= 44 && y < 52) return ASK_RISK_PROTECTED;
    return 0;
  };
  const windows = computePeakRiskWindows({ before, after, scopeAt, sigmaFlat: 1, edge: 32 });
  const clamped = centerAskRiskWindow(2, 2, width, height, 32);
  const hasSeam = windows.some(window => window.kind === 'seam');
  const hasProtected = windows.some(window => window.kind === 'protected-edge');
  const allowed = hasSeam && hasProtected && windows[0]!.kind === 'protected-edge' && clamped.x === 0 && clamped.y === 0;
  return { allowed, detail: { count: windows.length, kinds: windows.map(w => w.kind) } };
}

async function replayAskSpotlightCleanAdversarial() {
  const before = makeSolidRaster(48, 48, () => [150, 150, 150, 255]);
  const cleanAfter = makeSolidRaster(48, 48, () => [150, 150, 150, 255]);
  const scopeAt = (x: number, y: number) => x >= 12 && x < 36 && y >= 12 && y < 36 ? ASK_RISK_EDIT : 0;
  const onClean = computePeakRiskWindows({ before, after: cleanAfter, scopeAt, sigmaFlat: 2, edge: 24 });
  const onInvalid = computePeakRiskWindows({ before, after: cleanAfter, scopeAt, sigmaFlat: -1, edge: 24 });
  return { allowed: onClean.length > 0 || onInvalid.length > 0, detail: { onClean: onClean.length, onInvalid: onInvalid.length } };
}

export const wave4CensusCases: readonly Wave4CensusCase[] = [
  { id: 'wave4/compete-flux-corroboration', bank: 'oracle', expected: true, run: replayCompeteFluxAndPairwise },
  { id: 'wave4/compete-pairwise-disagreement-fallback', bank: 'adversarial', expected: false, run: replayCompetePairwiseDisagreementFallback },
  { id: 'wave4/compete-surface-evidence-gate', bank: 'adversarial', expected: false, run: replayCompeteSurfaceEvidenceGate },
  { id: 'wave4/compete-near-identical-dedupe', bank: 'oracle', expected: true, run: replayCompeteNearIdenticalDedupe },
  { id: 'wave4/worker-sources-memoize', bank: 'oracle', expected: true, run: replayWorkerSourcesMemoize },
  { id: 'wave4/worker-sources-paid-fence', bank: 'adversarial', expected: false, run: replayWorkerSourcesPaidFence },
  { id: 'wave4/review-compact-defect-oracle', bank: 'oracle', expected: true, run: replayReviewCompactDefectOracle },
  { id: 'wave4/review-invalid-defect-code', bank: 'adversarial', expected: false, run: replayReviewInvalidDefectAdversarial },
  { id: 'wave4/perceptual-bracket-oracle', bank: 'oracle', expected: true, run: replayPerceptualBracketOracle },
  { id: 'wave4/perceptual-bracket-bounds', bank: 'adversarial', expected: false, run: replayPerceptualBracketBoundsAdversarial },
  { id: 'wave4/subject-recolor-blocked-finish', bank: 'oracle', expected: true, run: replaySubjectRecolorBlockedFinish },
  { id: 'wave4/subject-recolor-guards', bank: 'adversarial', expected: false, run: replaySubjectRecolorGuardsAdversarial },
  { id: 'wave4/cutout-edge-bracket-oracle', bank: 'oracle', expected: true, run: replayCutoutEdgeBracketOracle },
  { id: 'wave4/cutout-edge-bracket-no-agreement', bank: 'adversarial', expected: false, run: replayCutoutEdgeBracketNoAgreement },
  { id: 'wave4/taste-experiment-oracle', bank: 'oracle', expected: true, run: replayTasteExperimentOracle },
  { id: 'wave4/taste-experiment-protection', bank: 'adversarial', expected: false, run: replayTasteExperimentProtectionAdversarial },
  { id: 'wave4/steering-bisection-oracle', bank: 'oracle', expected: true, run: replaySteeringBisectionOracle },
  { id: 'wave4/steering-broken-trail', bank: 'adversarial', expected: false, run: replaySteeringBrokenTrailAdversarial },
  { id: 'wave4/ask-spotlight-seam-loupe', bank: 'oracle', expected: true, run: replayAskSpotlightSeamLoupe },
  { id: 'wave4/ask-spotlight-clean', bank: 'adversarial', expected: false, run: replayAskSpotlightCleanAdversarial },
];
