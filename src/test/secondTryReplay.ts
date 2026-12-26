import { vi } from 'vitest';
import * as paidPatchCompetition from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import { generativeSourcePlugin } from '@/lib/automation/generalImage/sources/generativeSource';
import type { Doubt, Layer, PartAtlas, PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { declaredExtraPaidSlots, mayDispatchPaidCallThisTurn, nearMissSlotFits } from '@/lib/automation/generalImage/paidTurnCalls';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GeneralImageImageServiceError, type GeneralImageServiceFailureReason } from '@/lib/automation/generalImage/errors';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import { parseGeneralImageServiceRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageServiceRequest, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { NEAR_MISS_PAID_RUNG, runLayerProgramFlow, type LayerProgramFlowOutcome } from '@/automationRuntime/generalImage/layerProgramFlow';
import { createPaidPatchCache } from '@/automationRuntime/generalImage/paidPatchCache';
import { createGeneralImageSpendLedger } from '@/automationRuntime/generalImage/generalImageSpendLedger';
import { initialGeneralImageTaskView } from '@/automationRuntime/generalImage/generalImageTaskView';

// A removal's second try on the real flow, with the paid image service stubbed only at the worker boundary (`imageEdit`).
// Between them run the real pieces a live call goes through: generativeSourcePlugin, the service request on the wire and the
// real spend ledger (per-call reservation, turn slots, task allowance). Synthetic pixels only.

export const REGIONAL = 200_000;
export const CHARGE = 38_000;
export const STICKER_PROMPT = 'Generate a blue sticker.';
type Rect = PixelRect;
export const inRect = (rect: Rect, x: number, y: number) => x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height;

export interface ReplayScene {
  readonly size: Readonly<{ width: number; height: number }>;
  /** The original photo (the witness's before, and the map every call is sent). */
  readonly source: Raster;
  /** The clean paid response: what the provider returns when the removal is complete. */
  readonly paidClean: Raster;
  /** The grounded target (full frame, 255 inside). */
  readonly part: Uint8Array;
  /** The seeded leftover: inside it the first response keeps the photo's own pixels (the object is still there). */
  readonly residual: Rect;
}

export function syntheticScene(size = { width: 256, height: 256 }, matte: Rect = { x: 64, y: 100, width: 128, height: 40 }): ReplayScene {
  const source: Raster = { ...size, data: new Uint8Array(size.width * size.height * 4) };
  const paidClean: Raster = { ...size, data: new Uint8Array(size.width * size.height * 4) };
  const part = new Uint8Array(size.width * size.height);
  for (let i = 0; i < part.length; i++) {
    const x = i % size.width, y = Math.floor(i / size.width);
    const v = 120 + (i * 7) % 31, paid = 118 + (i * 5) % 13;
    const inside = inRect(matte, x, y);
    if (inside) part[i] = 255;
    source.data.set(inside ? [235, 236, 232, 255] : [v, v + 3, v - 5, 255], i * 4);
    paidClean.data.set(inside ? [paid, paid + 3, paid - 5, 255] : [v, v + 3, v - 5, 255], i * 4);
  }
  return { size, source, paidClean, part, residual: { x: matte.x + (matte.width >> 1) - 8, y: matte.y + 12, width: 10, height: 10 } };
}

const toNorm = (rect: Rect, size: Readonly<{ width: number; height: number }>) => ({
  left: Math.round(rect.x / size.width * 10_000), top: Math.round(rect.y / size.height * 10_000),
  right: Math.round((rect.x + rect.width) / size.width * 10_000), bottom: Math.round((rect.y + rect.height) / size.height * 10_000) });

interface Run {
  readonly second?: 'clean' | 'same';
  /** The task allowance; below two regional holds the near-miss slot is not planned. */
  readonly allowance?: number;
  /**
   * What becomes of the first paid patch. 'wins' (default); 'lost': the reply is empty and put away; 'refused': the
   * service charged for a picture and refused it; 'blocked': charged, but the provider blocked it and sent no picture;
   * 'unknown': the answer never came back.
   */
  readonly first?: 'wins' | 'lost' | 'refused' | 'blocked' | 'unknown';
  /** The engine finds the second request's final body equal to the first and does not send it. */
  readonly engineRefusesRepeat?: boolean;
  /** The second draft loses its comparison too. */
  readonly secondLoses?: boolean;
  /** The comparison's reason when a draft loses: one that says the reply is empty, as any other shows it. The default names no fault. */
  readonly lostReason?: string;
  /** The service's reason for refusing the first picture. */
  readonly refusal?: GeneralImageServiceFailureReason;
  /** The second picture is refused by the service for this reason. */
  readonly secondRefusal?: GeneralImageServiceFailureReason;
  /** The service's own words beside `refusal` / `secondRefusal`; the default is what its check writes for that reason. */
  readonly refusalDetail?: string;
  /** What a delivered picture is charged; 0 is a subscription's. */
  readonly deliveredCharge?: number;
  /** Every spend slot is always free, so only the flow's own rules bound the number of calls. */
  readonly slotsAlwaysFree?: boolean;
  /** The turn was shown as one call: no extra slot is declared. */
  readonly oneCall?: boolean;
  /** What the refused first picture is charged; above the hold the service must stop. */
  readonly charge?: number;
  /** Another layer of the plan asks the image model for a sticker, and takes the turn's first call. */
  readonly sticker?: boolean;
  /** The person's own area: pixels where this is 0 may never be written or sent as the mask. */
  readonly permission?: Uint8Array;
  /** How the image service is told what to change; absent: a picture of the mask. */
  readonly style?: 'target' | 'words';
  /** The person approved a graphic for sending, so the turn has one more ordinary slot. */
  readonly graphic?: boolean;
  /** A real engine instead of the stub: its image edit, and the fields its requests need. */
  readonly engine?: Readonly<{ imageEdit: GeneralImageWorkerPort['imageEdit']; fields: Partial<GeneralImageServiceRequest> }>;
}

const REFUSAL_DETAIL: Partial<Record<GeneralImageServiceFailureReason, string>> = {
  'overlay-structure-changed': 'The result erased a neighbouring object in the marked area. [check collateral-object-erased: erased=1, kind=object]',
  'boundary-spill-rejected': 'This draft spilled across the area edge and left a visible cut when locked to the area.',
  'misaligned-candidate': 'The result could not match the surrounding tone. [check drift: driftSkipCode=2, driftDeltaEOutsideAfter=15.62, limit=6]',
  'protected-product-check-failed': 'The result adds unsupported detail in the marked area.',
};

/** The program task's soft zone, target only: red marks the target on an opaque frame. */
function softZoneOf(core: Uint8Array, roi: Rect, size: ReplayScene['size']) {
  const zone = new Uint8Array(size.width * size.height * 4);
  for (let i = 3; i < zone.length; i += 4) zone[i] = 255;
  core.forEach((value, i) => { if (value) zone[((roi.y + Math.floor(i / roi.width)) * size.width + roi.x + i % roi.width) * 4] = 255; });
  return encodeGeneralImagePixels(size.width, size.height, zone);
}

export async function replay(scene: ReplayScene, options: Run = {}) {
  const { size, source, paidClean, part, residual } = scene;
  const allowance = options.allowance ?? 1_000_000;
  // The first response: the clean paid fill, except the seeded leftover keeps the photo's own pixels.
  const firstReply: Raster = { ...size, data: paidClean.data.slice() };
  for (let y = residual.y; y < residual.y + residual.height; y++) for (let x = residual.x; x < residual.x + residual.width; x++) {
    const at = (y * size.width + x) * 4;
    if (part[y * size.width + x]) firstReply.data.set(source.data.subarray(at, at + 4), at);
  }
  const requests: GeneralImageServiceRequest[] = [];
  const heldAtSend: number[] = [];
  let view = { ...initialGeneralImageTaskView(), assignmentId: 'assignment-1', taskId: 'near-miss-replay' };
  // The network boundary: the worker's paid image edit. Everything before it is the real client path.
  const imageEdit = vi.fn(async (...args: Parameters<GeneralImageWorkerPort['imageEdit']>) => {
    const request = args[0];
    requests.push(request);
    heldAtSend.push(view.imageHeldMicros ?? 0);
    if (options.engine) return options.engine.imageEdit(...args);
    if (requests.length === 1 && (options.first === 'refused' || options.first === 'blocked')) {
      const receipt = { chargedMicros: options.charge ?? CHARGE, costStatus: 'actual' as const, reservedMicros: request.maxCostMicros,
        ...(options.first === 'blocked' ? { upstreamFailure: { httpStatus: 200, blockReason: 'SAFETY' } } : {}) };
      const reason = options.first === 'refused' ? options.refusal ?? 'overlay-structure-changed' : undefined;
      throw new GeneralImageImageServiceError('invalid', 'sent', undefined, reason, receipt, undefined, reason && (options.refusalDetail ?? REFUSAL_DETAIL[reason]));
    }
    if (requests.length >= 2 && options.secondRefusal) {
      throw new GeneralImageImageServiceError('invalid', 'sent', undefined, options.secondRefusal,
        { chargedMicros: CHARGE, costStatus: 'actual', reservedMicros: request.maxCostMicros }, undefined, options.refusalDetail ?? REFUSAL_DETAIL[options.secondRefusal]);
    }
    if (requests.length === 1 && options.first === 'unknown') throw new GeneralImageImageServiceError('unknown', 'unknown');
    if (requests.length === 2 && options.engineRefusesRepeat) throw new GeneralImageImageServiceError('input', 'notSent', undefined, 'repeated-request');
    const reply = requests.length === 1 || options.second === 'same' ? firstReply : paidClean;
    return { pixels: encodeGeneralImagePixels(size.width, size.height, reply.data)!, summary: 'Edited.', measurements: {},
      chargedMicros: options.deliveredCharge ?? CHARGE, costStatus: 'actual' as const, reservedMicros: request.maxCostMicros };
  });
  const spend = createGeneralImageSpendLedger({ imageEdit } as unknown as GeneralImageWorkerPort, {
    view: () => view, set: partial => { view = { ...view, ...partial, assignmentId: 'assignment-1', taskId: 'near-miss-replay' }; },
    disposed: () => false, hasSharedAllowance: () => false, now: Date.now, journal: () => undefined,
  });
  // A Start turn as the controller begins it with the near-miss call on: its own slot declared, then planned against the allowance.
  spend.startAssignment(allowance, false, declaredExtraPaidSlots({ nearMissRefine: options.oneCall !== true, graphicPrintRetry: options.graphic === true }));
  spend.planTurn(REGIONAL, allowance);
  const shownHold = REGIONAL + (spend.pendingPaidTurn().remainingExtraHolds ?? []).reduce((sum, hold) => sum + hold, 0);
  const headroom = () => options.slotsAlwaysFree === true || spend.state.imageServiceBlocked === null && spend.state.taskImageCeilings + REGIONAL <= allowance;
  // The program task's ports: the regional route (consent and ceiling, no slot), the second-draft port (an ordinary
  // slot), and the near-miss port (the near-miss slot only).
  const ordinarySlotFree = () => options.slotsAlwaysFree === true || mayDispatchPaidCallThisTurn({ ...spend.turnSlots(), firstHoldMicros: null }, REGIONAL) && headroom();
  const nearMissSlotFree = () => options.slotsAlwaysFree === true || nearMissSlotFits(spend.turnSlots(), REGIONAL) && headroom();
  const secondDraftAsks: boolean[] = [];

  const stickerBox: Rect = { x: 100, y: 200, width: 40, height: 20 };
  const stickerPart = new Uint8Array(part.length).map((_, i) => options.sticker && inRect(stickerBox, i % size.width, Math.floor(i / size.width)) ? 255 : 0);
  const maskOf = (ref: Parameters<PartAtlas['getMask']>[0]) => !('part' in ref) ? null : ref.part === 'target' ? part : options.sticker && ref.part === 'sticker' ? stickerPart : null;
  const atlas: PartAtlas = {
    workingSize: size, nativeSize: size,
    getMask: (ref, _grid, roi) => { const mask = maskOf(ref); return mask && roi ? projectWriteScope(mask, size, size, roi) : mask; },
    getMarkCore: (ref, _grid, roi) => { const mask = maskOf(ref); return mask && roi ? projectWriteScope(mask, size, size, roi) : mask; },
    isReliable: () => true, listParts: () => options.sticker ? ['target', 'sticker'] : ['target'], listPicks: () => [], listEdgeProtectedParts: () => [],
  };
  let bx0 = size.width, by0 = size.height, bx1 = 0, by1 = 0;
  part.forEach((v, i) => { if (!v) return; const x = i % size.width, y = Math.floor(i / size.width);
    bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x + 1); by1 = Math.max(by1, y + 1); });
  const scene0: LayerProgramWireScene = { native: size, working: size, backdrop: 'plain', subject: { x: 4, y: 4, width: size.width - 8, height: size.height - 8 },
    tilt: null, corners: [], logoReference: false, upscale: false, inpaintDonorAvailable: true, inpaintLamaAvailable: true, generativeEditAvailable: true,
    parts: [{ id: 'target', kind: 'mark', label: 'cable', reliable: true, box: toNorm({ x: bx0, y: by0, width: bx1 - bx0, height: by1 - by0 }, size) },
      ...(options.sticker ? [{ id: 'sticker', kind: 'mark' as const, label: 'sticker', reliable: true, box: toNorm(stickerBox, size) }] : [])] };
  const removal: Extract<Layer, { kind: 'patch' }> = { id: 'remove-target', kind: 'patch', where: { part: 'target' }, detail: 'none', source: { inpaint: 'donor' } };
  const stickerLayer: Extract<Layer, { kind: 'patch' }> = { id: 'sticker', kind: 'patch', where: { part: 'sticker' }, detail: 'none', source: { generative: { prompt: STICKER_PROMPT, refs: [] } } };
  const local: Doubt = { findingId: 'f1', layerId: 'remove-target', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true,
    repairable: true, note: 'cable left as a grey silhouette' };
  // Two boxed halves of the leftover: two gating findings, so the one $0 local touch-up (single finding) does not apply.
  const half = Math.max(1, residual.width >> 1);
  const leftover: Doubt[] = [
    { findingId: 'f9', layerId: 'remove-target', primitive: 'surface', about: 'what', box: toNorm({ ...residual, width: half }, size),
      from: 'review', gating: true, repairable: true, note: 'The plug is still visible where the cable ended.' },
    { findingId: 'f10', layerId: 'remove-target', primitive: 'surface', about: 'what', box: toNorm({ ...residual, x: residual.x + half, width: residual.width - half }, size),
      from: 'review', gating: true, repairable: true, note: 'The plug is still visible where the cable ended.' },
  ];
  const probe = (residual.y + (residual.height >> 1)) * size.width + residual.x + (residual.width >> 1);
  vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockImplementation(async () =>
    (requests.length === 1 ? options.first === 'lost' : options.secondLoses === true)
      ? { winner: 'local', rankCalls: 0, reason: options.lostReason ?? 'identical-to-local' }
      : { winner: 'paid', rankCalls: 0, reason: 'paid-measurably-better' });
  const journal: string[] = [], events: Readonly<{ text: string; event?: string }>[] = [];

  const outcome = await runLayerProgramFlow({
    paidPatchCache: createPaidPatchCache(), programId: 'near-miss-replay', sourceSha256: 'c'.repeat(64), goal: options.sticker ? 'Use the image model to generate a blue sticker, and remove the cable.' : 'Remove the white charging cable.',
    ...(options.sticker ? { initialGenerativeAdmission: true } : {}),
    ...(options.style ? { paidRemovalMaskStyle: options.style } : {}),
    workingSource: source, scene: scene0, atlas, pace: 'until-complete', sharePreviews: true, imageServicesAllowed: true, steerEpoch: 0,
    signal: new AbortController().signal, isSteerEpochCurrent: () => true,
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    competitionConfig: { enabledKinds: { removal: false } }, checkPaidPatchPeople: async () => true,
    onJournal: (_stage, text, event) => { journal.push(text); events.push({ text, event }); },
    lastImageCharge: () => view.imageReceipts?.at(-1),
    hasImageServiceCapacity: () => headroom(),
    maySendAnotherPaidCall: () => { const open = ordinarySlotFree(); secondDraftAsks.push(open); return open; },
    mayRefineNearMiss: nearMissSlotFree,
    hasPaidComparisonCapacity: () => true,
    ...(options.permission ? { userPermissionMask: { size, alpha: options.permission } } : {}),
    propose: async context => context.mode === 'plan'
      ? { kind: 'layer-program-plan' as const, queries: [], reframe: null, post: [], pre: options.sticker ? [removal, stickerLayer] : [removal],
        intent: [{ id: 'i-1', layerId: 'remove-target', say: 'Remove the cable.' }, ...(options.sticker ? [{ id: 'i-2', layerId: 'sticker', say: 'Generate a blue sticker.' }] : [])], summary: 'Remove the cable.' }
      : { kind: 'layer-program-cannot-meet', layerId: 'remove-target', reason: 'Retain the result.', deliverBestDraft: true, summary: 'Retain result.' },
    review: async ({ after }) => {
      if (options.sticker) return requests.length === 1 ? { state: 'partial', doubts: [local] } : { state: 'clean', doubts: [] };
      if (requests.length === 0) return { state: 'partial', doubts: [local] };
      const at = probe * 4;
      const left = Math.abs(after.data[at]! - paidClean.data[at]!) + Math.abs(after.data[at + 1]! - paidClean.data[at + 1]!) > 24;
      return left ? { state: 'partial', doubts: leftover } : { state: 'clean', doubts: [] };
    },
    runSource: async (operation, crop, alpha, ring) => {
      if (!('generative' in operation)) {
        // The on-device draft: a dull grey fill (the critic faults it, so the paid call is sent).
        const data = crop.data.slice();
        for (let i = 0; i < alpha.length; i++) if (alpha[i]) data.set([150, 150, 150, 255], i * 4);
        return { ...crop, data };
      }
      if (operation.generative.prompt === STICKER_PROMPT) {
        await spend.dispatchImageEdit({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'near-miss-replay', intentEpoch: 0, prompt: STICKER_PROMPT, maxCostMicros: REGIONAL,
          source: { id: 'source', role: 'source', name: 'Photo', ...encodeGeneralImagePixels(size.width, size.height, source.data)! } } as GeneralImageServiceRequest,
        { signal: new AbortController().signal, live: () => true, begin: () => undefined, end: () => undefined, onDelivered: result => result.pixels });
        const data = crop.data.slice();
        for (let i = 0; i < alpha.length; i++) if (alpha[i]) data.set([30, 40, 180, 255], i * 4);
        return { ...crop, data };
      }
      return generativeSourcePlugin.execute(operation, crop, alpha, ring, {
        runGenerative: async req => {
          // The program task's crop-only request: the original photo, and the call's mask placed on the frame.
          const mask = new Uint8Array(size.width * size.height * 4);
          for (let y = 0; y < req.rgbCrop.height; y++) for (let x = 0; x < req.rgbCrop.width; x++) {
            const value = req.alpha[y * req.rgbCrop.width + x]!;
            if (value) mask.fill(value, ((req.rgbCrop.roi.y + y) * size.width + req.rgbCrop.roi.x + x) * 4, ((req.rgbCrop.roi.y + y) * size.width + req.rgbCrop.roi.x + x) * 4 + 4);
          }
          const wire = parseGeneralImageServiceRequest(JSON.parse(JSON.stringify({
            version: GENERAL_IMAGE_PROTOCOL, taskId: 'near-miss-replay', intentEpoch: 0, prompt: req.prompt,
            source: { id: 'source', role: 'source', name: 'Photo', ...encodeGeneralImagePixels(size.width, size.height, source.data)! },
            mask: { id: 'mask', role: 'mask', name: 'Mask', ...encodeGeneralImagePixels(size.width, size.height, mask)! },
            cropOnly: req.cropOnly, patchKind: req.patchKind, maskOrigin: 'engine', maxCostMicros: REGIONAL,
            ...(req.softZone && !options.permission ? { softZone: softZoneOf(req.softZone.core, req.rgbCrop.roi, size) } : {}),
            ...options.engine?.fields,
          })));
          if (!wire) throw new Error('The paid request does not parse on the worker side.');
          if (options.slotsAlwaysFree) { spend.startAssignment(allowance, false, ['regional']); spend.planTurn(REGIONAL, allowance); }
          const reply = await spend.dispatchImageEdit(wire, { signal: new AbortController().signal, live: () => true,
            begin: () => undefined, end: () => undefined, onDelivered: result => result.pixels, ...(req.nearMiss && !options.slotsAlwaysFree ? { nearMiss: true } : {}) })
            // As the program task does: a classified service failure ends this Source, it does not end the run.
            .catch((error: unknown) => { throw error instanceof GeneralImageImageServiceError ? new SourceUnavailableError('source:generative', error.message) : error; });
          const pixels = decodeGeneralImagePixels(reply)!;
          const data = new Uint8Array(req.rgbCrop.width * req.rgbCrop.height * 4);
          for (let y = 0; y < req.rgbCrop.height; y++) {
            const from = ((req.rgbCrop.roi.y + y) * size.width + req.rgbCrop.roi.x) * 4;
            data.set(pixels.subarray(from, from + req.rgbCrop.width * 4), y * req.rgbCrop.width * 4);
          }
          return { ...req.rgbCrop, data };
        },
      });
    },
  });
  spend.dispose();
  return { outcome, requests, heldAtSend, journal, events, imageEdit, firstReply, spend, secondDraftAsks, shownHold, view: () => view };
}

export const nearMissAttempts = (outcome: LayerProgramFlowOutcome) => outcome.program?.attempts.filter(a => a.rung === NEAR_MISS_PAID_RUNG) ?? [];
export const attemptsOf = (outcome: LayerProgramFlowOutcome) => JSON.stringify(outcome.program?.attempts.map(a => `${a.rung}/${a.outcome}/${a.reason ?? ''}`));
export const maskPixels = (request: GeneralImageServiceRequest) => {
  const mask = decodeGeneralImagePixels(request.mask!)!;
  const out: number[] = [];
  for (let i = 0; i < mask.length / 4; i++) if (mask[i * 4]) out.push(i);
  return out;
};
