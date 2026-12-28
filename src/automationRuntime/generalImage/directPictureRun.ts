import { sha256Text } from '@/lib/automation/core/digest';
import { noteAiMadePixels } from '@/lib/automation/generalImage/aiMadePixels';
import { directPictureHoldMicros, isDirectPictureService, type DirectPictureNone, type DirectPictureTurn } from '@/lib/automation/generalImage/directPicture';
import { isPartOfPhoto } from '@/lib/automation/generalImage/directPicturePart';
import { DIRECT_PICTURE_VERSION, directPicturePlace, type DirectPictureRequest } from '@/lib/automation/generalImage/directPictureProtocol';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import { parseGeneralImageFrameTransform, type GeneralImageRetainedFrame } from '@/lib/automation/generalImage/framing';
import { GENERAL_IMAGE_PROVIDER_REFUSAL_COPY as REFUSAL_COPY } from '@/lib/automation/generalImage/imageProviderRefusalCopy';
import { bindNativePreviewOperationRaster, renderNativeLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import type { GeneralImageMaskedPatchStep, GeneralImageRetainedOperationRaster } from '@/lib/automation/generalImage/operationPlanRunner';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels, measureGeneralImageCandidateFromBytes } from '@/lib/automation/generalImage/pixels';
import type {
  GeneralImageAsset, GeneralImageCandidate, GeneralImageDelivery, GeneralImageDeliveryGateResult, GeneralImageImageReceipt, GeneralImageJournalEntry, GeneralImageMeasurement,
  GeneralImagePixels, GeneralImageServiceResult, GeneralImageTaskInput, GeneralImageTaskPhase, GeneralImageTaskTerminalReason, GeneralImageTaskView,
  GeneralImageWorkerPort, GeneralImageWorkerStatus,
} from '@/lib/automation/generalImage/types';
import type { RgbaImage } from '@/lib/marketplace/types';
import { DIRECT_PICTURE_COPY as COPY } from './directPictureCopy';
import type { createGeneralImageSpendLedger } from './generalImageSpendLedger';
import type { GeneralImageTaskLifecycle } from './generalImageTaskKeep';

interface DirectPictureRunPorts<RequestToken> {
  readonly worker: Pick<GeneralImageWorkerPort, 'agreeToDirectPicture' | 'directPicture'>;
  readonly dispatch: ReturnType<typeof createGeneralImageSpendLedger>['dispatchDirectPicture'];
  /** What the image limit still covers. */
  readonly headroomMicros: () => number;
  readonly input: () => GeneralImageTaskInput | null;
  readonly view: () => GeneralImageTaskView;
  readonly set: (next: Partial<GeneralImageTaskView>) => void;
  readonly live: (run: number) => boolean;
  readonly fail: (run: number, reason: GeneralImageTaskTerminalReason, text: string, phase: 'unsupported') => void;
  readonly lifecycle: GeneralImageTaskLifecycle;
  readonly endDeadline: () => void;
  readonly beginRequest: (reservedMicros: number) => RequestToken;
  readonly endRequest: (token: RequestToken) => void;
  /** A picture that was paid for is never put away for a doubt. */
  readonly notePaid: (candidateId: string) => void;
  readonly rememberGate: (pixels: GeneralImagePixels, gate: GeneralImageDeliveryGateResult) => void;
  readonly framedCandidates: WeakMap<GeneralImagePixels, GeneralImageRetainedFrame>;
  readonly onRetainedFrame: ((pixels: GeneralImagePixels, frame: GeneralImageRetainedFrame) => void) | undefined;
  readonly retainDelivery: (taskId: string, candidateId: string) => void;
  readonly deliveryOf: (candidate: GeneralImageCandidate, basis: GeneralImageDelivery['basis'], reason: string | null, pick: { gate: GeneralImageDeliveryGateResult; rank: readonly number[] }) => GeneralImageDelivery;
  readonly journal: (stage: GeneralImageJournalEntry['stage'], text: string, candidateId?: string, measurement?: GeneralImageMeasurement) => void;
  readonly recordTask: (phase: GeneralImageTaskPhase) => void;
}

/** Nobody judges what the person asked to change; the rest of the photo is the photo itself, so there is nothing to compare. */
const NOT_JUDGED: GeneralImageDeliveryGateResult = Object.freeze({ pass: true, failures: Object.freeze([]), measured: Object.freeze([]) });

/**
 * The laid-in part as one step that Keep repeats on the full-size photo: only where the picture changed. `behind`: something
 * new lies behind the photo, so a see-through place becomes solid there. Otherwise every pixel keeps the alpha it has.
 */
export function directPictureStep(photo: RgbaImage, part: RgbaImage, { left, top }: Readonly<{ left: number; top: number }>, behind = false): GeneralImageMaskedPatchStep | null {
  const { width, height } = part;
  const data = new Uint8Array(part.data), before = new Uint8Array(data.length), mask = new Uint8Array(width * height);
  for (let row = 0; row < height; row += 1) {
    const from = ((top + row) * photo.width + left) * 4;
    before.set(photo.data.subarray(from, from + width * 4), row * width * 4);
  }
  let changed = false;
  for (let i = 0, at = 0; i < mask.length; i += 1, at += 4) {
    const share = data[at + 3]!;
    data[at + 3] = share > 0 && behind ? 255 : before[at + 3]!;
    if (share > 0) { mask[i] = share; changed = true; continue; }
    // Keep scales the part up for a larger photo: what lies next to its edge has to be the photo, or black bleeds in.
    data[at] = before[at]!; data[at + 1] = before[at + 1]!; data[at + 2] = before[at + 2]!;
  }
  if (!changed) return null;
  return Object.freeze({
    sourceSize: Object.freeze({ width: photo.width, height: photo.height }), roi: Object.freeze({ x: left, y: top, width, height }),
    patch: { width, height, data }, workingSource: { width, height, data: before }, mask, featherPx: 0, detail: 'none',
    // The laid-in edge is already where photo and picture meet; softening it would bring back what was taken out.
    preserveCoverage: true, aiMade: true, ownDetail: true, ...(behind ? {} : { preserveAlpha: true }),
  });
}

const UNSENT: DirectPictureNone = Object.freeze({ unsent: true, blocked: false });

/** What the call cost, as a sentence of its own. Without a bill from Google it is only the most that is booked for it. */
const costOf = (bill: Pick<GeneralImageImageReceipt, 'chargedMicros' | 'costStatus'> | undefined): string =>
  bill && bill.chargedMicros > 0 ? ` ${(bill.costStatus === 'upper-bound' ? COPY.costUpTo : COPY.cost)(bill.chargedMicros)}` : '';

/** One line for a call that gave nothing to show. The person decides what happens next: nothing more is sent by itself. */
export function directPictureFailure(error: unknown): Readonly<{ said: string; none: DirectPictureNone }> {
  const known = error instanceof GeneralImageImageServiceError ? error : null, unsent = known?.dispatch === 'notSent';
  const refused = known?.imageProviderRefusal, engineLimit = unsent && known?.kind === 'billing';
  const slow = known ? known.reason === 'cancel-timeout' : error instanceof Error && error.name === 'TimeoutError';
  const said = refused ? REFUSAL_COPY.declined(refused) : engineLimit ? COPY.engineLimit : unsent ? COPY.notSent
    : known?.kind === 'auth' ? COPY.keyRefused : known?.kind === 'rate' ? COPY.busy : known?.kind === 'content' ? COPY.declined
      : slow ? COPY.tooSlow : COPY.noPicture;
  return { said: `${said}${costOf(known?.receipt)}`, none: { unsent, blocked: refused !== undefined || engineLimit || known?.kind === 'auth' } };
}

/**
 * Picture first: the person's own words and their photo go out in one call, and the picture is on the photo as soon as it
 * is back. Whatever fails ends here in one line; the longer way is the person's own next press.
 */
export function createDirectPictureRun<RequestToken>(ports: DirectPictureRunPorts<RequestToken>) {
  type Made = Readonly<{ candidate: GeneralImageCandidate; frame: GeneralImageRetainedFrame }> | Readonly<{ unchanged: string }>;
  /** `sent`: how much of the whole photo went, 1 or less. */
  const deliver = async (service: GeneralImageServiceResult, source: GeneralImageAsset, photo: RgbaImage, sent: number, signal: AbortSignal): Promise<Made> => {
    const { measurements } = service;
    const place = directPicturePlace(service, source), part = place && decodeGeneralImagePixels(service.pixels);
    const step = part && directPictureStep(photo, { width: service.pixels.width, height: service.pixels.height, data: part }, place, measurements?.laidInBehind === 1);
    const cost = costOf(service);
    if (!step) return { unchanged: `${measurements?.laidInCut === 1 ? COPY.elsewhere : COPY.unchanged}${cost}` };
    const programSteps = Object.freeze([Object.freeze({ kind: 'masked-patch' as const, patch: step })]);
    // Drawn the way Keep draws it, so the draft is what Keep gives.
    const raster = (await renderNativeLayerProgramPublication(photo, programSteps, signal)).after;
    const pixels = encodeGeneralImagePixels(source.width, source.height, raster.data);
    const transform = parseGeneralImageFrameTransform({
      source: { width: source.width, height: source.height }, output: { width: source.width, height: source.height },
      centerX: source.width / 2, centerY: source.height / 2, scale: 1, rotation: 0,
    });
    if (!pixels || !transform) return { unchanged: `${COPY.noPicture}${cost}` };
    const operationRaster: GeneralImageRetainedOperationRaster = Object.freeze({ steps: programSteps, programSteps, tone: Object.freeze([]) });
    bindNativePreviewOperationRaster(pixels, operationRaster);
    noteAiMadePixels(pixels);
    const measurement = Object.freeze(measureGeneralImageCandidateFromBytes(source.width, source.height, photo.data, raster.data, null, false));
    const kept = measurements?.laidInWhole === 1 ? COPY.whole : measurements?.laidInCut === 1 ? COPY.cut : COPY.laidIn(1 - sent * measurement.changedPixels / measurement.totalPixels);
    const candidate: GeneralImageCandidate = Object.freeze({
      // Pictures of several runs wait beside each other, so a number that starts anew with each run would name two of them.
      id: `candidate-${ports.view().taskId!}`, pixels, summary: COPY.made, reviewSummary: COPY.made, verificationNotes: Object.freeze([kept]),
      layerProgram: true, paidPicture: true,
      review: 'unreviewed', reviewRevision: ports.view().intentRevision, hardChecks: 'passed',
      requirementIds: Object.freeze([]), metRequirementIds: Object.freeze([]), measurement,
    });
    return { candidate, frame: Object.freeze({ transform, subjectMask: null, requestedSize: null, operationRaster }) };
  };

  return async function runDirectPicture(run: number, turn: DirectPictureTurn, status: GeneralImageWorkerStatus): Promise<void> {
    const input = ports.input()!;
    const view = ports.view();
    const taskId = view.taskId!, assignmentId = view.assignmentId!;
    const source = input.assets.find(asset => asset.role === 'source')!;
    const signal = ports.lifecycle.abort!.signal;
    const current = () => ports.live(run) && ports.input() === input && ports.view().taskId === taskId;
    const end = (text: string, none: DirectPictureNone = UNSENT) => {
      if (!current()) return;
      // A refusal by the service's account is said in the one line; the planner's notice of it names a button this turn has not.
      ports.set({ directPictureNone: none, ...(ports.view().notice?.kind === 'image-provider-refused' ? { notice: null } : {}) });
      ports.fail(run, 'provider-unavailable', text, 'unsupported');
    };
    let asked = false;
    const service = status.imageService;
    const words = turn.words.trim();
    const hold = directPictureHoldMicros(words);
    if (!status.directPicture || !service || !isDirectPictureService(service) || !ports.worker.agreeToDirectPicture) { end(COPY.notSent); return; }
    // The person said yes to a part of their photo. Whatever went wrong before this, the whole of it does not go for a part.
    if (turn.share === 'marked-part' && !isPartOfPhoto(turn.part)) { end(COPY.noPart); return; }
    if (hold > ports.headroomMicros()) { end(COPY.limit(hold)); return; }
    ports.set({ phase: 'experimenting', summary: COPY.making, experiments: 1 });
    const photoRgba = decodeGeneralImagePixels(source);
    if (!photoRgba) { end(COPY.notSent); return; }
    const photo: RgbaImage = { width: source.width, height: source.height, data: photoRgba };
    try {
      const [photoSha256, wordsSha256] = await Promise.all([digestGeneralImagePixels(source), sha256Text(words)]);
      if (!current()) return;
      const yes = { version: DIRECT_PICTURE_VERSION, taskId, press: turn.pressed.press, share: turn.share, photoSha256, wordsSha256 };
      await ports.worker.agreeToDirectPicture(yes, signal);
      if (!current()) return;
      const request: DirectPictureRequest = {
        version: DIRECT_PICTURE_VERSION, taskId, assignmentId,
        assignmentAllowanceMicros: input.assignmentAllowanceMicros ?? input.maxImageCostMicros,
        ...(input.assignmentTotalAllowanceMicros !== undefined
          ? { assignmentModelAllowanceMicros: input.assignmentModelAllowanceMicros ?? input.maxModelCostMicros, assignmentTotalAllowanceMicros: input.assignmentTotalAllowanceMicros } : {}),
        words, share: turn.share, source, mark: turn.mark, markPoints: turn.mark !== null && turn.markPoints, maxCostMicros: hold, imageService: service,
      };
      const picture = await ports.dispatch(request, {
        signal, live: current, begin: held => { asked = true; return ports.beginRequest(held); }, end: ports.endRequest,
        onDelivered: result => result,
      });
      if (!current()) return;
      const made = await deliver(picture, source, photo, turn.part ? turn.part.box.width * turn.part.box.height / (turn.part.photo.width * turn.part.photo.height) : 1, signal);
      if (!current()) return;
      if (!('candidate' in made)) { end(made.unchanged, { unsent: false, blocked: false }); return; }
      const { candidate, frame } = made;
      ports.notePaid(candidate.id);
      ports.rememberGate(candidate.pixels, NOT_JUDGED);
      ports.framedCandidates.set(candidate.pixels, frame);
      ports.onRetainedFrame?.(candidate.pixels, frame);
      if (!current()) return;
      ports.lifecycle.running = false;
      ports.endDeadline();
      ports.retainDelivery(taskId, candidate.id);
      ports.set({
        phase: 'ready', terminalReason: 'accepted', summary: candidate.summary,
        candidates: Object.freeze([candidate]), selectedCandidateId: candidate.id, activeRequirementIds: [],
        delivery: ports.deliveryOf(candidate, 'accepted', null, { gate: NOT_JUDGED, rank: [] }),
      });
      if (ports.view().selectedCandidateId !== candidate.id) return;
      ports.journal('experiment', candidate.summary, candidate.id, candidate.measurement);
      ports.recordTask('ready');
    } catch (error) {
      const { said, none } = asked ? directPictureFailure(error) : { said: COPY.notSent, none: UNSENT };
      end(said, none);
    }
  };
}
