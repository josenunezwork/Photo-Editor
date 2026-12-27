/**
 * The two routes behind a direct picture (ADR draft-quickedit): a person's press, held in memory, and the one call that
 * press allows. The service opens them; nothing here reads a planner, a saved task or a set.
 */
import { createHash, randomBytes } from 'node:crypto';
import { DIRECT_PICTURE_FEATURE, DIRECT_PICTURE_HEADER, DIRECT_PICTURE_SERVICE, directPicturePressCovers, isDirectPictureService, type DirectPictureWholePhoto } from '@/lib/automation/generalImage/directPicture';
import { DIRECT_PICTURE_VERSION, directPicturePlace, parseDirectPictureRequest, parseDirectPictureYes, type DirectPictureYes } from '@/lib/automation/generalImage/directPictureProtocol';
import type { GeneralImageProviderRefusal } from '@/lib/automation/generalImage/imageProviderRefusal';
import { parseGeneralImageImageServiceDescriptor, parseGeneralImageServiceResult } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { isExactDataRecord } from '@/lib/automation/guards';
import type { DirectPictureCall } from './geminiDirectPicture';
import { withImageDispatchSize } from './imageDispatchSize';
import { withImageEscalationAudit } from './imageEscalationReceipt';
import type { ImageReservationLedger } from './imageReservationLedger';
import { DEFAULT_IMAGE_FAILURE_MESSAGE, ImageServiceFailure, isImageQuotaRefusal } from './imageServiceFailure';
import type { PaidImageCallOutcome, PaidImageCallRunner } from './paidImageCall';
import { withPostedImageRequests } from './postedImageRequests';

export { DIRECT_PICTURE_HEADER };
/** The part of an engine's backend that makes a direct picture; absent where it cannot. */
export interface DirectPictureBackend { readonly directPicture?: DirectPictureCall }

export interface DirectPictureHost {
  readonly ledger: () => ImageReservationLedger;
  readonly calls: PaidImageCallRunner;
  readonly status: (signal: AbortSignal) => Promise<Readonly<{ imageService?: unknown }>>;
  readonly directPicture: DirectPictureCall | undefined;
  /** A place among the image calls that run at once; the answer gives it back. */
  readonly slot: (signal: AbortSignal) => Promise<() => void>;
  readonly digestPhoto: (photo: GeneralImageAsset) => string | null;
  /** The id is stopped, or belongs to a planned task or a set: a direct picture is always the first call of its task. */
  readonly taken: (taskId: string) => boolean;
  readonly yesLastsMs: number;
  /** Absent in the app, where the constant decides. */
  readonly wholePhoto?: DirectPictureWholePhoto;
}
type DirectPictureAnswer = Readonly<{ status: number; body: unknown }>;
export type DirectPictureReply = Readonly<{ status: 200; result: GeneralImageServiceResult }> | DirectPictureAnswer;

/** One request as the service holds it: its entry among the running work, its clock and its answer. */
export interface DirectPictureExchange {
  readonly operation: { taskId: string | null; requestLocalCancellation?: boolean; detachedPaidSettlement?: boolean; readonly settle: () => void };
  readonly signal: AbortSignal;
  /** False once it is cancelled or past its time, or the engine closes. */
  readonly live: () => boolean;
  readonly setDeadline: (deadline: number) => void;
  readonly send: (status: number, body: unknown) => void;
  readonly sendPicture: (result: GeneralImageServiceResult) => Promise<void>;
}

/** Presses waiting for their call; a page sends the call right after the press, so a handful is plenty. */
const MAX_WAITING = 32;
const refused = (status: number, body: unknown): DirectPictureAnswer => Object.freeze({ status, body });
const wordsDigest = (words: string): string => createHash('sha256').update(words, 'utf8').digest('hex');

/**
 * Google turned the account down, not this picture. Only named, and Google is not left alone for a while as after a planned
 * call: each direct picture is the person's own press, and they may just have put their account right.
 */
function accountRefusal(failure: ImageServiceFailure): GeneralImageProviderRefusal | undefined {
  const reason = failure.dispatch !== 'sent' ? null : isImageQuotaRefusal(failure) ? 'quota' as const : failure.kind === 'billing' ? 'billing' as const : null;
  return reason ? { provider: DIRECT_PICTURE_SERVICE.provider, reason } : undefined;
}

export function createDirectPictureRoutes(host: DirectPictureHost) {
  const waiting = new Map<string, Readonly<{ yes: DirectPictureYes; expiresAt: number }>>();

  /**
   * Same-origin code with the pairing token is the app itself, so the engine cannot tell a press from app code. What
   * holds: one production caller, the handler of the press (enforced by source scan), and no planner, saved state, retry
   * or effect that reaches this route. A yes is for one task, one photo and one sentence, is used up by its call, and is
   * never written down.
   */
  function agree(value: unknown): DirectPictureAnswer {
    const yes = parseDirectPictureYes(value);
    if (!yes) return refused(400, { code: 'invalid-request' });
    if (!host.directPicture || host.taken(yes.taskId) || !directPicturePressCovers(yes.press, yes.share, host.wholePhoto)) return refused(409, { code: 'task-unavailable' });
    const expiresAt = Date.now() + host.yesLastsMs;
    if (waiting.size >= MAX_WAITING) for (const oldest of waiting.keys()) { waiting.delete(oldest); break; }
    waiting.set(yes.taskId, Object.freeze({ yes, expiresAt }));
    return refused(200, { version: DIRECT_PICTURE_VERSION, taskId: yes.taskId, expiresAt });
  }

  function takeYes(taskId: string, share: string, photo: GeneralImageAsset, words: string): boolean {
    const held = waiting.get(taskId);
    waiting.delete(taskId);
    return held !== undefined && Date.now() < held.expiresAt && !host.taken(taskId) && held.yes.share === share
      && held.yes.wordsSha256 === wordsDigest(words) && held.yes.photoSha256 === host.digestPhoto(photo);
  }

  async function call(value: unknown, signal: AbortSignal, onReserved: () => void): Promise<DirectPictureReply> {
    const request = parseDirectPictureRequest(value);
    if (!request) return refused(400, { code: 'invalid-request' });
    const { assignmentId, taskId, maxCostMicros: reservedMicros } = request;
    if (!takeYes(taskId, request.share, request.source, request.words)) return refused(409, { code: 'task-unavailable' });
    const service = parseGeneralImageImageServiceDescriptor((await host.status(signal)).imageService ?? null);
    if (!host.directPicture || !service || !isDirectPictureService(service) || JSON.stringify(service) !== JSON.stringify(request.imageService) || reservedMicros > service.maxCostMicrosPerCall) {
      return refused(422, { code: 'image-service-failed', kind: 'model-unavailable', dispatch: 'notSent' });
    }

    const ledger = host.ledger();
    if (ledger.health() === 'locked') await ledger.retryLock(signal);
    const unreadable = () => refused(409, { code: ledger.health() === 'locked' ? 'spend-ledger-locked' : 'spend-ledger-unreadable', message: ledger.healthMessage() });
    if (ledger.health() !== 'ready') return unreadable();
    const limits = request.assignmentTotalAllowanceMicros === undefined || request.assignmentModelAllowanceMicros === undefined ? undefined
      : { modelMicros: request.assignmentModelAllowanceMicros, totalMicros: request.assignmentTotalAllowanceMicros };
    const opened = await ledger.checkOrCreateAssignment(assignmentId, request.assignmentAllowanceMicros, limits);
    if (!opened.ok) {
      return opened.reason === 'allowance-mismatch' ? refused(409, { code: 'allowance-mismatch', assignment: opened.snapshot, unconfirmed: ledger.allUnconfirmed() })
        : refused(409, { code: opened.reason ?? 'task-unavailable', message: ledger.healthMessage() ?? undefined });
    }
    const shared = limits ? randomBytes(16).toString('hex') : null;
    const reservationId = shared
      ? await ledger.reserveAssignmentCall('image', { assignmentId, taskId, reservedMicros, reservationId: shared }, signal) ? shared : null
      : await host.calls.reserveSingle({ assignmentId, taskId, reservedMicros });
    if (!reservationId) return refused(422, { code: 'image-service-failed', kind: 'billing', dispatch: 'notSent' });

    onReserved();
    const watch = shared ? ledger.watchAssignmentDispatch(assignmentId, signal) : null;
    const { directPicture } = host;
    let outcome: PaidImageCallOutcome;
    try {
      outcome = await host.calls.dispatchReserved({
        reservationId, assignmentId, reservedMicros, signal,
        dispatch: adapterSignal => {
          const sending = watch ? AbortSignal.any([adapterSignal, watch.signal]) : adapterSignal;
          if (sending.aborted) throw new ImageServiceFailure('billing', 'notSent');
          const consent = { intentEpoch: 0, editArea: request.share === 'whole-photo' ? 'whole-photo' : 'person-mask', originalReference: false, approvedReferences: 0 } as const;
          return withPostedImageRequests(new Map(), true, () => withImageDispatchSize({ onSize: () => undefined, onUploadStarting: () => undefined },
            () => withImageEscalationAudit(service, async (body, own) => !sending.aborted && ledger.recordImageEscalation({ ...body, reservationId, consent }, own),
              () => directPicture(request, sending))));
        },
      });
    } finally { watch?.release(); }

    if (outcome.kind !== 'ok') {
      const { failure } = outcome, refusal = accountRefusal(failure);
      const receipt = outcome.kind === 'failed-settled' ? outcome.receipt : undefined;
      // Only our own checks name a reason; the text of any other failure may be the provider's and stays here.
      const detail = failure.dispatch !== 'notSent' && failure.reason && failure.message !== DEFAULT_IMAGE_FAILURE_MESSAGE ? failure.message.slice(0, 300) : undefined;
      return refused(422, { code: 'image-service-failed', kind: failure.kind, dispatch: failure.dispatch, ...(refusal ? { imageProviderRefusal: refusal } : {}),
        ...(failure.reason ? { reason: failure.reason } : {}), ...(detail ? { detail } : {}), ...(receipt ? { receipt } : {}) });
    }
    const result = signal.aborted ? null : parseGeneralImageServiceResult(outcome.rawResult);
    return result && directPicturePlace(result, request.source)
      ? Object.freeze({ status: 200, result })
      : refused(422, { code: 'image-service-failed', kind: 'invalid', dispatch: 'sent', receipt: outcome.receipt });
  }

  /** Answers a request for either route; false for every other path. */
  async function serve(path: string, value: unknown, { operation, signal, live, setDeadline, send, sendPicture }: DirectPictureExchange): Promise<boolean> {
    if (path === '/v1/direct-picture/agree') {
      const { status, body } = agree(value);
      send(status, body);
      return true;
    }
    if (path !== '/v1/direct-picture') return false;
    operation.requestLocalCancellation = true;
    operation.taskId = isExactDataRecord(value) && typeof value.taskId === 'string' ? value.taskId : null;
    setDeadline(Date.now() + GENERAL_IMAGE_LIMITS.taskTimeoutMs);
    const freeSlot = await host.slot(signal);
    const release = () => { freeSlot(); operation.settle(); };
    try {
      if (!live()) throw new Error('cancelled');
      // From here Stop answers at once and the sent call settles its own bill, as on the image route.
      const reply = await call(value, signal, () => {
        operation.detachedPaidSettlement = true;
        if (signal.aborted) release(); else signal.addEventListener('abort', release, { once: true });
      });
      if ('body' in reply) send(reply.status, reply.body);
      else await sendPicture(reply.result);
    } finally {
      signal.removeEventListener('abort', release);
      freeSlot();
    }
    return true;
  }

  return Object.freeze({
    agree, call, serve,
    /** Response headers of the status route: a page offers one picture only to an engine that names it. */
    features: host.directPicture ? [[DIRECT_PICTURE_HEADER, DIRECT_PICTURE_FEATURE] as const] : [],
    /** Stop, or the end of the engine: a press that has not been used is worth nothing any more. */
    forget: (taskId: string) => { waiting.delete(taskId); },
    clear: () => { waiting.clear(); },
    sweep: (now = Date.now()) => { for (const [id, held] of waiting) if (held.expiresAt <= now) waiting.delete(id); },
  });
}
