import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as paidPatchCompetition from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import { generativeSourcePlugin } from '@/lib/automation/generalImage/sources/generativeSource';
import type { Doubt, Layer, PartAtlas, PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { declaredExtraPaidSlots, mayDispatchPaidCallThisTurn, nearMissSlotFits } from '@/lib/automation/generalImage/paidTurnCalls';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import { parseGeneralImageServiceRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageServiceRequest, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { NEAR_MISS_PAID_RUNG, runLayerProgramFlow, type LayerProgramFlowOutcome } from './layerProgramFlow';
import { createPaidPatchCache } from './paidPatchCache';
import { createGeneralImageSpendLedger } from './generalImageSpendLedger';
import { initialGeneralImageTaskView } from './generalImageTaskView';

// The near-miss second paid call on the real flow, with the paid image service stubbed only at the worker boundary
// (`imageEdit`). Between the flow and that stub run the real pieces a live call goes through: generativeSourcePlugin
// (paid prompt, crop-only), the service request on the wire (parseGeneralImageServiceRequest), and the real spend ledger
// (`dispatchImageEdit`: the per-call reservation, the turn's call slots and the task allowance). The slots are the ones a
// Start turn declares when the near-miss call is on (`declaredExtraPaidSlots({ nearMissRefine: true })`: the near-miss
// call's own slot), and the flow's hasImageServiceCapacity / maySendAnotherPaidCall / mayRefineNearMiss read that ledger
// as the program task's do: the second-draft port never sees the near-miss slot.
//
// The service is sent the ORIGINAL photo with the call's mask (the worker's service is bound to the task photo); the
// paid composite is the base, because the runner writes the reply only inside the residual zone.
//
// Synthetic pixels by default. `NEAR_MISS_REPLAY_DIR=<live-task out dir>` replays a saved live paid response instead
// (runs/live-task/source.png, result.png and the layer's authored matte): nothing from it is committed.

const REGIONAL = 200_000;
const CHARGE = 38_000;
const STICKER_PROMPT = 'Generate a blue sticker.';
type Rect = PixelRect;
const inRect = (rect: Rect, x: number, y: number) => x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height;

interface ReplayScene {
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

function syntheticScene(): ReplayScene {
  const size = { width: 256, height: 256 };
  const matte = { x: 64, y: 100, width: 128, height: 40 };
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
  return { size, source, paidClean, part, residual: { x: 120, y: 112, width: 10, height: 10 } };
}

async function savedScene(dir: string): Promise<ReplayScene> {
  if (/holdout|heldout/iu.test(dir)) throw new Error('Refusing a held-out path.');
  const png = async (file: string) => decodeRgba8Png(new Uint8Array(await readFile(join(dir, file))));
  const capture = JSON.parse(await readFile(join(dir, 'runs/live-task.json'), 'utf8')) as {
    capturedReplay: { mattes: Array<{ authoredFile: string }> };
  };
  const [source, paidClean, matte] = await Promise.all([png('runs/live-task/source.png'), png('runs/live-task/result.png'),
    png(capture.capturedReplay.mattes[0]!.authoredFile)]);
  const size = { width: source.width, height: source.height };
  const part = new Uint8Array(size.width * size.height);
  for (let i = 0; i < part.length; i++) if (matte.data[i * 4]! >= 128 || matte.data[i * 4 + 3]! >= 128 && matte.data[i * 4]! > 0) part[i] = 255;
  // The leftover: a 24 px box on the target where the saved result really changed the photo (the plug, a cable stretch).
  let best = -1, bestScore = -1;
  for (let i = 0; i < part.length; i += 7) {
    if (!part[i]) continue;
    const x = i % size.width, y = Math.floor(i / size.width);
    if (x < 12 || y < 12 || x >= size.width - 12 || y >= size.height - 12) continue;
    let changed = 0;
    for (let dy = -12; dy < 12; dy += 3) for (let dx = -12; dx < 12; dx += 3) {
      const at = ((y + dy) * size.width + x + dx) * 4, p = (y + dy) * size.width + x + dx;
      if (part[p] && Math.abs(source.data[at]! - paidClean.data[at]!) > 30) changed++;
    }
    if (changed > bestScore) { bestScore = changed; best = i; }
  }
  const cx = best % size.width, cy = Math.floor(best / size.width);
  return { size, source: { ...size, data: source.data }, paidClean: { ...size, data: paidClean.data }, part, residual: { x: cx - 12, y: cy - 12, width: 24, height: 24 } };
}

const toNorm = (rect: Rect, size: Readonly<{ width: number; height: number }>) => ({
  left: Math.round(rect.x / size.width * 10_000), top: Math.round(rect.y / size.height * 10_000),
  right: Math.round((rect.x + rect.width) / size.width * 10_000), bottom: Math.round((rect.y + rect.height) / size.height * 10_000) });

afterEach(() => { vi.restoreAllMocks(); });

interface Run {
  readonly second?: 'clean' | 'same';
  /** The task allowance; below two regional holds the near-miss slot is not planned. */
  readonly allowance?: number;
  /**
   * What becomes of the first paid patch. 'wins' (default); 'lost': the comparison keeps the local draft; 'refused': the
   * service charged for a picture and refused it; 'blocked': charged, but the provider blocked it and sent no picture;
   * 'unknown': the answer never came back.
   */
  readonly first?: 'wins' | 'lost' | 'refused' | 'blocked' | 'unknown';
  /** The second draft loses its comparison too. */
  readonly secondLoses?: boolean;
  /** The turn was shown as one call: no extra slot is declared. */
  readonly oneCall?: boolean;
  /** What the refused first picture is charged; above the hold the service must stop. */
  readonly charge?: number;
  /** The worker's own ledger answers after this many ms and reports that charge. Absent: no worker ledger. */
  readonly ledgerDelay?: number;
  /** Another layer of the plan asks the image model for a sticker, and takes the turn's first call. */
  readonly sticker?: boolean;
  /** The flow's own switch for a removal's second try is off, whatever the host answers. */
  readonly off?: boolean;
  /** The person's own area: pixels where this is 0 may never be written or sent as the mask. */
  readonly permission?: Uint8Array;
  /** How the image service is told what to change; absent: a picture of the mask. */
  readonly style?: 'target' | 'words';
}

async function replay(scene: ReplayScene, options: Run = {}) {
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
  const imageEdit = vi.fn(async (request: GeneralImageServiceRequest) => {
    requests.push(request);
    heldAtSend.push(view.imageHeldMicros ?? 0);
    if (requests.length === 1 && (options.first === 'refused' || options.first === 'blocked')) {
      const receipt = { chargedMicros: options.charge ?? CHARGE, costStatus: 'actual' as const, reservedMicros: request.maxCostMicros,
        ...(options.first === 'blocked' ? { upstreamFailure: { httpStatus: 200, blockReason: 'SAFETY' } } : {}) };
      throw new GeneralImageImageServiceError('invalid', 'sent', undefined, options.first === 'refused' ? 'overlay-structure-changed' : undefined, receipt);
    }
    if (requests.length === 1 && options.first === 'unknown') throw new GeneralImageImageServiceError('unknown', 'unknown');
    const reply = requests.length === 1 || options.second === 'same' ? firstReply : paidClean;
    return { pixels: encodeGeneralImagePixels(size.width, size.height, reply.data)!, summary: 'Edited.', measurements: {},
      chargedMicros: CHARGE, costStatus: 'actual' as const, reservedMicros: request.maxCostMicros };
  });
  const spendLedger = async () => {
    await new Promise(done => setTimeout(done, options.ledgerDelay));
    const charged = requests.length ? options.charge ?? 0 : 0;
    return { ledgerState: 'ready', unconfirmed: [], assignment: { assignmentId: 'assignment-1', allowanceMicros: allowance, settledMicros: charged,
      heldMicros: 0, unconfirmedMicros: 0, remainingMicros: allowance - charged, calls: charged ? [{ reservationId: 'r1', assignmentId: 'assignment-1',
        taskId: 'near-miss-replay', status: 'settled', reservedMicros: REGIONAL, chargedMicros: charged, costStatus: 'actual', heldAt: 1 }] : [] } };
  };
  const spend = createGeneralImageSpendLedger({ imageEdit, ...(options.ledgerDelay === undefined ? {} : { spendLedger }) } as unknown as GeneralImageWorkerPort, {
    view: () => view, set: partial => { view = { ...view, ...partial, assignmentId: 'assignment-1', taskId: 'near-miss-replay' }; },
    disposed: () => false, hasSharedAllowance: () => false, now: Date.now, journal: () => undefined,
  });
  // A Start turn as the controller begins it with the near-miss call on: its own slot declared, then planned against the allowance.
  spend.startAssignment(allowance, false, declaredExtraPaidSlots({ nearMissRefine: options.oneCall !== true }));
  spend.planTurn(REGIONAL, allowance);
  const shownHold = REGIONAL + (spend.pendingPaidTurn().remainingExtraHolds ?? []).reduce((sum, hold) => sum + hold, 0);
  const headroom = () => spend.state.imageServiceBlocked === null && spend.state.taskImageCeilings + REGIONAL <= allowance;
  // The program task's ports: the regional route (consent and ceiling, no slot), the second-draft port (an ordinary
  // slot), and the near-miss port (the near-miss slot only).
  const ordinarySlotFree = () => mayDispatchPaidCallThisTurn({ ...spend.turnSlots(), firstHoldMicros: null }, REGIONAL) && headroom();
  const nearMissSlotFree = () => nearMissSlotFits(spend.turnSlots(), REGIONAL) && headroom();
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
      ? { winner: 'local', rankCalls: 0, reason: 'paid-worse-residual' }
      : { winner: 'paid', rankCalls: 0, reason: 'paid-measurably-better' });
  const journal: string[] = [];

  const outcome = await runLayerProgramFlow({
    paidPatchCache: createPaidPatchCache(), programId: 'near-miss-replay', sourceSha256: 'c'.repeat(64), goal: options.sticker ? 'Use the image model to generate a blue sticker, and remove the cable.' : 'Remove the white charging cable.',
    ...(options.sticker ? { initialGenerativeAdmission: true } : {}), ...(options.off ? { nearMissSecondPaid: 'off' as const } : {}),
    ...(options.style ? { paidRemovalMaskStyle: options.style } : {}),
    workingSource: source, scene: scene0, atlas, pace: 'until-complete', sharePreviews: true, imageServicesAllowed: true, steerEpoch: 0,
    signal: new AbortController().signal, isSteerEpochCurrent: () => true,
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    competitionConfig: { enabledKinds: { removal: false } }, checkPaidPatchPeople: async () => true,
    onJournal: (_stage, text) => { journal.push(text); },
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
          })));
          if (!wire) throw new Error('The paid request does not parse on the worker side.');
          const reply = await spend.dispatchImageEdit(wire, { signal: new AbortController().signal, live: () => true,
            begin: () => undefined, end: () => undefined, onDelivered: result => result.pixels, ...(req.nearMiss ? { nearMiss: true } : {}) })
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
  return { outcome, requests, heldAtSend, journal, imageEdit, firstReply, spend, secondDraftAsks, shownHold };
}

const nearMissAttempts = (outcome: LayerProgramFlowOutcome) => outcome.program?.attempts.filter(a => a.rung === NEAR_MISS_PAID_RUNG) ?? [];
const attemptsOf = (outcome: LayerProgramFlowOutcome) => JSON.stringify(outcome.program?.attempts.map(a => `${a.rung}/${a.outcome}/${a.reason ?? ''}`));
const maskPixels = (request: GeneralImageServiceRequest) => {
  const mask = decodeGeneralImagePixels(request.mask!)!;
  const out: number[] = [];
  for (let i = 0; i < mask.length / 4; i++) if (mask[i * 4]) out.push(i);
  return out;
};

const savedDir = process.env.NEAR_MISS_REPLAY_DIR;
describe.each([
  ['synthetic', () => Promise.resolve(syntheticScene())],
  ...(savedDir ? [['saved live response', () => savedScene(savedDir)] as const] : []),
] as const)('near-miss replay on the real flow (%s)', (_name, load) => {
  it('locates the leftover, sends ONE second call on the original through the ledger, keeps it by the witness, never a third', async () => {
    const scene = await load();
    const { outcome, requests, heldAtSend, journal, imageEdit, firstReply, spend, secondDraftAsks } = await replay(scene);
    const attempts = attemptsOf(outcome);
    // The near-miss slot was the near-miss call's own: taken by it, and never offered to the second-draft port.
    expect(spend.state.turnNearMissHold).toBeNull();
    expect(secondDraftAsks.every(open => !open)).toBe(true);
    // ONE second call, then none: the ledger saw exactly two dispatches, each reserved before it was sent.
    expect(imageEdit, attempts).toHaveBeenCalledTimes(2);
    expect(nearMissAttempts(outcome).map(a => a.outcome), attempts).toEqual(['applied']);
    expect(heldAtSend, 'each call\'s own hold was reserved before it left').toEqual([REGIONAL, REGIONAL]);
    const [first, second] = requests;
    for (const request of [first!, second!]) {
      expect(request.cropOnly).toBe(true);
      expect(request.patchKind).toBe('remove');
      expect(request.maxCostMicros).toBe(REGIONAL);
      // Original as map: the service is sent the task photo itself, both times.
      expect(decodeGeneralImagePixels(request.source)).toEqual(scene.source.data);
    }
    // Residual located: the second mask is only the leftover (finding boxes grown 8 px, inside the first call's mask).
    const firstMask = new Set(maskPixels(first!)), secondMask = maskPixels(second!);
    expect(secondMask.length).toBeGreaterThanOrEqual(64);
    expect(secondMask.length).toBeLessThan(0.2 * firstMask.size);
    for (const i of secondMask) {
      const x = i % scene.size.width, y = Math.floor(i / scene.size.width);
      expect(firstMask.has(i)).toBe(true);
      expect(inRect({ x: scene.residual.x - 9, y: scene.residual.y - 9, width: scene.residual.width + 18, height: scene.residual.height + 18 }, x, y)).toBe(true);
    }
    // Witness choice applied, and the reply written only inside the residual: result as base everywhere else.
    expect(journal.find(line => line.startsWith('Near-miss witness:')), journal.join('\n')).toMatch(/^Near-miss witness: cleaner/);
    if (savedDir) {
      console.log(`[near-miss replay] ${_name}: calls=${requests.length} holds=${heldAtSend.join(',')} first mask=${firstMask.size}px `
        + `second mask=${secondMask.length}px; ${journal.filter(line => line.startsWith('Near-miss')).join(' | ')}`);
    }
    expect('verdict' in outcome && outcome.verdict?.state, attempts).toBe('clean');
    const raster = 'execution' in outcome ? outcome.execution!.raster : null;
    const second2 = new Set(secondMask);
    let outsideMoved = 0, leftoverCleared = 0;
    for (let i = 0; i < scene.part.length; i++) {
      if (!firstMask.has(i)) continue;
      const at = i * 4;
      const same = (a: Uint8Array) => a[at] === raster!.data[at] && a[at + 1] === raster!.data[at + 1] && a[at + 2] === raster!.data[at + 2];
      if (!second2.has(i) && !same(firstReply.data) && same(scene.paidClean.data) === false) outsideMoved++;
      if (second2.has(i) && scene.part[i] && inRect(scene.residual, i % scene.size.width, Math.floor(i / scene.size.width)) && same(scene.paidClean.data)) leftoverCleared++;
    }
    expect(outsideMoved, 'pixels outside the residual moved away from the first paid composite').toBe(0);
    expect(leftoverCleared).toBeGreaterThan(0);
  }, 120_000);

  it('a second reply that is not cleaner is dropped by the witness, and no third call is asked', async () => {
    const scene = await load();
    const { outcome, imageEdit } = await replay(scene, { second: 'same' });
    const attempts = attemptsOf(outcome);
    expect(imageEdit, attempts).toHaveBeenCalledTimes(2);
    expect(nearMissAttempts(outcome).map(a => a.outcome), attempts).toEqual(['superseded']);
  }, 120_000);

  it('an allowance that covers only one regional hold plans no near-miss slot: one call, the first result stands', async () => {
    const scene = await load();
    const { outcome, imageEdit, spend } = await replay(scene, { allowance: REGIONAL + 50_000 });
    expect(imageEdit, attemptsOf(outcome)).toHaveBeenCalledTimes(1);
    expect(spend.state.turnFreeExtraHolds).toEqual([]);
    expect(spend.state.turnNearMissHold).toBeNull();
    expect(nearMissAttempts(outcome)).toEqual([]);
  }, 120_000);
});

/**
 * The second draft (a refused or losing first patch, asked again on a wider zone) on the turn's one extra slot, through the
 * same real ledger. Before this the slot shown to the person was the near-miss call's alone, so an ordinary removal showed
 * "up to 2 tries" and could never make the second.
 */
describe('a removal whose first paid patch fails uses the second try the person was shown', () => {
  const reserved = (requests: readonly GeneralImageServiceRequest[]) => requests.reduce((sum, request) => sum + request.maxCostMicros, 0);
  it.each(['lost', 'refused'] as const)('first patch %s: one second try on a wider zone, inside what was shown', async first => {
    const scene = syntheticScene();
    const { outcome, requests, heldAtSend, spend, shownHold } = await replay(scene, { first });
    const attempts = attemptsOf(outcome);
    expect(requests, attempts).toHaveLength(2);
    // Each try reserved its own hold before it left, and together they reserve no more than the line the person saw.
    expect(heldAtSend).toEqual([REGIONAL, REGIONAL]);
    expect(reserved(requests)).toBeLessThanOrEqual(shownHold);
    expect(spend.state.turnPaidImageCalls).toBe(2);
    expect(spend.state.turnNearMissHold).toBeNull();
    const [one, two] = requests.map(request => new Set(maskPixels(request)));
    expect(two!.size).toBeGreaterThan(one!.size);
    // Nothing new leaves the device: the same kind of crop-only removal call on the same photo.
    // (the prompt states the crop's size, which is the one thing in it that may differ).
    const words = (request: GeneralImageServiceRequest) => request.prompt.replace(/\d+/gu, '#');
    expect(requests[1]).toMatchObject({ cropOnly: true, patchKind: 'remove' });
    expect(words(requests[1]!)).toBe(words(requests[0]!));
    expect(Object.keys(requests[1]!).sort()).toEqual(Object.keys(requests[0]!).sort());
    expect(requests[1]!.source).toEqual(requests[0]!.source);
    expect('verdict' in outcome && outcome.verdict?.state, attempts).toBe('clean');
  }, 120_000);

  it.each(['lost', 'refused'] as const)('first patch %s and the second loses: never a third call', async first => {
    const { outcome, requests } = await replay(syntheticScene(), { first, secondLoses: true });
    expect(requests, attemptsOf(outcome)).toHaveLength(2);
  }, 120_000);

  it('a second draft that wins with a small leftover gets no near-miss call: the turn had one extra try', async () => {
    const { outcome, requests } = await replay(syntheticScene(), { first: 'lost', second: 'same' });
    expect(requests, attemptsOf(outcome)).toHaveLength(2);
    expect(nearMissAttempts(outcome)).toEqual([]);
  }, 120_000);

  it.each(['blocked', 'unknown'] as const)('first call %s, so no picture came back: nothing more is spent', async first => {
    const { outcome, requests } = await replay(syntheticScene(), { first });
    expect(requests, attemptsOf(outcome)).toHaveLength(1);
  }, 120_000);

  it('a turn shown as one call, or an allowance that covers one, sends one', async () => {
    for (const options of [{ oneCall: true }, { allowance: REGIONAL + 50_000 }]) for (const first of ['lost', 'refused'] as const) {
      const { outcome, requests } = await replay(syntheticScene(), { first, ...options });
      expect(requests, `${JSON.stringify(options)} ${attemptsOf(outcome)}`).toHaveLength(1);
    }
  }, 120_000);

  it.each([undefined, 0, 50])('a refused first picture billed above its hold stops the service: no second try (worker ledger after %s ms)', async ledgerDelay => {
    const { outcome, requests, spend } = await replay(syntheticScene(), { first: 'refused', charge: 390_000, ...(ledgerDelay === undefined ? {} : { ledgerDelay }) });
    expect(requests, attemptsOf(outcome)).toHaveLength(1);
    expect(spend.state.imageServiceBlocked).toBe('billing');
  }, 120_000);

  it('a removal whose own first call was never sent gets no second try, even when another layer took the first call', async () => {
    const { outcome, requests } = await replay(syntheticScene(), { sticker: true });
    expect(requests.map(request => request.prompt), attemptsOf(outcome)).toEqual([STICKER_PROMPT]);
  }, 120_000);

  it.each(['lost', 'refused'] as const)('first patch %s, and the marked area leaves no room for a wider zone: the same request is not paid for twice', async first => {
    const scene = syntheticScene();
    const { outcome, requests } = await replay(scene, { first, permission: scene.part });
    expect(requests, attemptsOf(outcome)).toHaveLength(1);
  }, 120_000);

  // Between one and two halos of room, the wider zone adds crop but no mask: the engine frames the same request again.
  it.each([[17, 1], [20, 1], [24, 1], [40, 2]])('marked area %s px wider than the mark: %s request(s)', async (room, sent) => {
    const scene = syntheticScene();
    const area = { x: 64 - room, y: 100 - room, width: 128 + 2 * room, height: 40 + 2 * room };
    const permission = Uint8Array.from(scene.part, (_, i) => inRect(area, i % scene.size.width, Math.floor(i / scene.size.width)) ? 255 : 0);
    const { outcome, requests } = await replay(scene, { first: 'lost', permission });
    expect(requests, attemptsOf(outcome)).toHaveLength(sent);
  }, 120_000);

  it.each(['target', 'words'] as const)('a service told the %s, which a wider zone does not change, is not asked twice', async style => {
    const { outcome, requests } = await replay(syntheticScene(), { first: 'lost', style });
    expect(requests, attemptsOf(outcome)).toHaveLength(1);
  }, 120_000);

  it('a service told the target gets the wider zone itself where the person marked the area', async () => {
    const scene = syntheticScene();
    const { outcome, requests } = await replay(scene, { first: 'lost', style: 'target', permission: new Uint8Array(scene.part.length).fill(255) });
    expect(requests, attemptsOf(outcome)).toHaveLength(2);
  }, 120_000);

  it("nearMissSecondPaid 'off' sends no second try even when the host has a slot", async () => {
    const { outcome, requests } = await replay(syntheticScene(), { first: 'lost', off: true });
    expect(requests, attemptsOf(outcome)).toHaveLength(1);
  }, 120_000);

  it('the wider second try stays inside the area the person marked', async () => {
    const scene = syntheticScene();
    // The marked area ends 4 px above the cable, so both halos would cross it.
    const permission = new Uint8Array(scene.part.length).fill(255).map((value, i) => Math.floor(i / scene.size.width) < 96 ? 0 : value);
    const { outcome, requests } = await replay(scene, { first: 'lost', permission });
    expect(requests, attemptsOf(outcome)).toHaveLength(2);
    for (const request of requests) expect(maskPixels(request).filter(i => !permission[i])).toEqual([]);
  }, 120_000);
});
