import { sha256Bytes } from '@/lib/automation/core/digest';
import {
  isWholePhotoEngineRegionCoverage, measureMaskEditableFraction, resolveGeneralImageAreaOrigin,
  type GeneralImageAreaOrigin, type GeneralImageLocalProgramKeepConditions, type GeneralImageLocalProgramKeepScope,
  type GeneralImageWholePhotoFlag,
} from '@/lib/automation/generalImage/editScope';
import { issueGeneralImageFrameKeep, type GeneralImageRetainedFrame } from '@/lib/automation/generalImage/framing';
import {
  decodeGeneralImagePixels, generalImageByteLength, prepareGeneralImageKeep, prepareGeneralImageKeepAsync,
  type createGeneralImagePreview, type PreparedGeneralImageKeep,
} from '@/lib/automation/generalImage/pixels';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import type { AdmitKeptProgramInput, ProgramMemoryStore } from '@/lib/automation/generalImage/roleProgramMemory';
import type {
  GeneralImageAsset, GeneralImageCandidate, GeneralImageCanvasPort, GeneralImageDeliveryGateResult,
  GeneralImageHoldPoint, GeneralImageJournalEntry, GeneralImageMeasurement, GeneralImagePixels,
  GeneralImagePublication, GeneralImagePublicationForm, GeneralImageRequirement, GeneralImageTaskInput,
  GeneralImageTaskPhase, GeneralImageTaskView,
} from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_UPSCALE_COPY as UPSCALE_COPY, verifyGeneralImageUpscaleKeep, type GeneralImageUpscaleKeep } from '@/lib/automation/generalImage/upscale';
import type { createGeneralImageClickScope } from './generalImageClickScope';
import type { GeneralImageGateDisposition } from './generalImageTaskDelivery';

type GeneralImageTaskTransition = Readonly<{ epoch: number; abort: AbortController; kind: 'start' | 'continue' | 'publish' }>;

export type ProgramMemoryDraft = Pick<
  AdmitKeptProgramInput,
  'program' | 'scene' | 'goal' | 'outsideMatteMaxDelta' | 'verdictState' | 'sharePreviews' | 'measuredChecksPassed' | 'partLuminanceByRole' | 'backdropRgb' | 'replayChecks'
> & Readonly<{ store: ProgramMemoryStore }>;

export type ReplayedProgram = Readonly<{ store: ProgramMemoryStore; entryId: string }>;

export interface GeneralImageTaskLifecycle {
  abort: AbortController | null;
  epoch: number;
  running: boolean;
  keeping: boolean;
  publicationUncertain: boolean;
  currentSourceKey: string | null;
  transition: GeneralImageTaskTransition | null;
}

interface GeneralImageTaskKeepPorts<RequestToken> {
  readonly memoryDrafts: WeakMap<GeneralImagePixels, ProgramMemoryDraft>;
  readonly replayedPrograms: WeakMap<GeneralImagePixels, ReplayedProgram>;
  readonly now: () => number;
  readonly view: () => GeneralImageTaskView;
  readonly input: () => GeneralImageTaskInput | null;
  readonly stopped: () => boolean;
  readonly disposed: () => boolean;
  readonly hasPendingDirection: () => boolean;
  readonly invalidReceipt: () => boolean;
  readonly deadlineDelivery: () => Readonly<{ taskId: string; candidateId: string }> | null;
  readonly expired: () => boolean;
  readonly currentHold: () => Readonly<{ epoch: number; point: GeneralImageHoldPoint }> | null;
  readonly canContinue: () => boolean;
  readonly framedCandidates: WeakMap<GeneralImagePixels, GeneralImageRetainedFrame>;
  readonly upscaleKeeps: WeakMap<GeneralImagePixels, GeneralImageUpscaleKeep>;
  readonly candidateEffectiveMasks: ReadonlyMap<string, GeneralImageAsset | null>;
  readonly clickScope: Pick<ReturnType<typeof createGeneralImageClickScope>, 'currentWholePhotoScope' | 'clear'>;
  readonly resolveLocalProgramKeep: (candidateId: string, overrides: { hasEffectiveMask: boolean }) =>
    Readonly<{ scope: GeneralImageLocalProgramKeepScope; conditions: GeneralImageLocalProgramKeepConditions }> | null;
  readonly requiresKeepGate: (candidate: GeneralImageCandidate) => boolean;
  readonly gateOf: (candidate: GeneralImageCandidate) => GeneralImageDeliveryGateResult | Promise<GeneralImageDeliveryGateResult>;
  readonly deliveryGateDisposition: (candidate: GeneralImageCandidate, gate: GeneralImageDeliveryGateResult) => GeneralImageGateDisposition;
  readonly candidateRequirements: (ids: readonly string[], candidateId: string) => readonly GeneralImageRequirement[];
  readonly set: (next: Partial<GeneralImageTaskView>) => void;
  readonly journal: (kind: GeneralImageJournalEntry['stage'], text: string, candidateId?: string, measurement?: GeneralImageMeasurement) => void;
  readonly releaseHeld: () => void;
  readonly abortWorker: () => void;
  readonly endDeadline: () => void;
  readonly recordTask: (phase: GeneralImageTaskPhase, step: number) => void;
  readonly beginRequest: (candidateId: string) => RequestToken;
  readonly endRequest: (token: RequestToken) => void;
  readonly makePreview: typeof createGeneralImagePreview;
  readonly finishMeasuredDraft: (candidate: GeneralImageCandidate, current: () => boolean) => void;
}

const maskAsset = (assets: readonly GeneralImageAsset[]) => assets.find(asset => asset.role === 'mask') ?? null;

interface RetainedCompositeKeep {
  readonly candidate: GeneralImageCandidate;
  readonly effectiveMask: GeneralImageAsset | null;
  readonly localScope: ReturnType<GeneralImageTaskKeepPorts<unknown>['resolveLocalProgramKeep']>;
}

export function createGeneralImageTaskKeep<RequestToken>(
  canvas: GeneralImageCanvasPort,
  lifecycle: GeneralImageTaskLifecycle,
  ports: GeneralImageTaskKeepPorts<RequestToken>,
) {
  /** Latched and shown even after Stop: until the photo is checked, no later press may treat this Keep as undone. */
  function settleUncertain() {
    lifecycle.publicationUncertain = true;
    lifecycle.epoch += 1;
    ports.releaseHeld();
    ports.set({
      phase: 'failed',
      terminalReason: 'internal',
      holdPoint: null,
      error: 'Publication is uncertain and cannot be retried automatically.',
      notice: { kind: 'publication-uncertain', text: 'Publication is uncertain and cannot be retried automatically.' },
    });
    ports.journal('failure', 'Publication is uncertain.');
  }
  /** What an earlier Keep of this result already decided; null when none started, or the ones that did are proved off the photo. */
  function earlierKeep(taskId: string | null, candidateId: string | null): GeneralImagePublication | null {
    if (lifecycle.publicationUncertain) return { status: 'uncertain' };
    if (lifecycle.keeping) return { status: 'running' };
    return ports.view().steps.some(step => step.taskId === taskId && step.candidateId === candidateId) ? { status: 'already-kept' } : null;
  }
  return async function keep(review?: 'human', retained?: RetainedCompositeKeep): Promise<GeneralImagePublication> {
    const input = ports.input();
    const candidateId = retained?.candidate.id ?? ports.view().selectedCandidateId;
    const earlier = earlierKeep(ports.view().taskId, candidateId);
    if (earlier) return earlier;
    const deadlineDelivery = ports.deadlineDelivery();
    const stoppedResult = ports.view().phase === 'stopped' && ports.view().terminalReason === 'stopped' && !lifecycle.running;
    const delivered =
      stoppedResult
      || (deadlineDelivery !== null
        && !lifecycle.running
        && deadlineDelivery.taskId === ports.view().taskId
        && deadlineDelivery.candidateId === candidateId
        && (ports.view().terminalReason === 'deadline-accepted'
          || ports.view().terminalReason === 'deadline-minor'
          || ports.view().terminalReason === 'budget-minor'
          || ports.view().terminalReason === 'people-unchecked'
          || ports.view().delivery?.candidateId === deadlineDelivery.candidateId));
    if (
      ports.stopped()
      || ports.disposed()
      || ports.invalidReceipt()
      || lifecycle.transition !== null
      || input === null
      || !['ready', 'partial', 'unsupported', 'held', 'reviewing', 'planning', 'experimenting', 'stopped'].includes(ports.view().phase)
      || candidateId === null
      || (retained !== undefined && review !== 'human')
      || lifecycle.abort === null
      || (!delivered && (lifecycle.abort.signal.aborted || ports.expired()))
    ) {
      return { status: 'invalid' };
    }
    const candidate = retained?.candidate ?? ports.view().candidates.find(entry => entry.id === candidateId);
    if (candidate?.localVariant && candidate.reviewRevision !== ports.view().intentRevision) return { status: 'invalid' };
    const acceptedByModel = !retained && candidate?.review === 'accepted' && candidate.reviewRevision === ports.view().intentRevision && !ports.hasPendingDirection();
    const acceptedByHuman = review === 'human' && !ports.hasPendingDirection() && candidate !== undefined && candidate.hardChecks === 'passed' && !acceptedByModel;
    if (candidate === undefined || candidate.hardChecks !== 'passed' || (!acceptedByModel && !acceptedByHuman) || input.binding === null) {
      return { status: 'invalid' };
    }
    const binding = input.binding;
    let memoryDraft = ports.memoryDrafts.get(candidate.pixels);
    const replayedProgram = ports.replayedPrograms.get(candidate.pixels);
    let learnedProgram: ReplayedProgram | undefined;
    let undone = false;
    const onUndo = () => {
      if (undone) return;
      undone = true;
      const remembered = replayedProgram ?? learnedProgram;
      remembered?.store.recordFailure(remembered.entryId, 'The person undid the saved edit.', ports.now());
    };
    if (ports.requiresKeepGate(candidate)) {
      const keepInput = input;
      const keepTask = ports.view().taskId;
      const keepStep = ports.view().step;
      const keepRevision = ports.view().intentRevision;
      const admissionEpoch = lifecycle.epoch;
      const rawGate = ports.gateOf(candidate);
      const gateResult = rawGate instanceof Promise ? await rawGate : rawGate;
      const during = earlierKeep(keepTask, candidate.id);
      if (during) return during;
      if (
        lifecycle.transition !== null
        || ports.disposed()
        || ports.stopped()
        || ports.invalidReceipt()
        || lifecycle.epoch !== admissionEpoch
        || ports.input() !== keepInput
        || ports.view().taskId !== keepTask
        || ports.view().step !== keepStep
        || ports.view().intentRevision !== keepRevision
        || ports.hasPendingDirection()
        || (!retained && ports.view().selectedCandidateId !== candidate.id)
        || (!delivered && (lifecycle.abort?.signal.aborted || ports.expired()))
      ) {
        return { status: 'invalid' };
      }
      const keepGateDisposition = ports.deliveryGateDisposition(candidate, gateResult);
      if (keepGateDisposition === 'fail' || (keepGateDisposition !== 'pass' && !acceptedByHuman)) {
        return { status: 'invalid' };
      }
      if (keepGateDisposition !== 'pass') memoryDraft = undefined;
    }
    if (candidate.composition !== undefined || candidate.nativeAdjustmentStep !== undefined) {
      return { status: 'invalid' };
    }
    const source = input.assets.find(asset => asset.role === 'source');
    const upscaleKeep = ports.upscaleKeeps.get(candidate.pixels);
    const frame = ports.framedCandidates.get(candidate.pixels);
    if ((candidate.frame && !frame) || (frame && !source)) return { status: 'invalid' };
    const frameKeep = frame && source ? issueGeneralImageFrameKeep({ ...frame, binding, pixels: candidate.pixels, source }) : null;
    if (candidate.upscale && (!upscaleKeep || !source || !verifyGeneralImageUpscaleKeep(upscaleKeep, binding, source, candidate.pixels))) {
      return { status: 'invalid' };
    }
    const sourceByteLength = source ? generalImageByteLength(source.width, source.height) : null;
    if (
      !source
      || sourceByteLength === null
      || (!upscaleKeep
        && !frameKeep
        && (source.width !== candidate.pixels.width
          || source.height !== candidate.pixels.height
          || source.rgbaBase64 === candidate.pixels.rgbaBase64))
    ) {
      ports.set({ summary: 'This result has no changes to keep.' });
      return { status: 'invalid' };
    }
    let prepared: PreparedGeneralImageKeep | null = null;
    if (upscaleKeep || frameKeep) {
      const bytes = decodeGeneralImagePixels(candidate.pixels);
      if (!bytes) return { status: 'invalid' };
      prepared = { candidateBytes: bytes, changedPixels: candidate.pixels.width * candidate.pixels.height, overlay: null };
    } else if (sourceByteLength <= 262_144) {
      prepared = prepareGeneralImageKeep(source, candidate.pixels, true);
      if (prepared === null || prepared.changedPixels === 0) {
        ports.set({ summary: 'This result has no changes to keep.' });
        return { status: 'invalid' };
      }
    }
    const stopReview = lifecycle.running;
    const previousPhase = ports.view().phase;
    const reviewAbort = stopReview ? lifecycle.abort : null;
    if (stopReview) {
      lifecycle.epoch += 1;
      lifecycle.abort = new AbortController();
      lifecycle.running = false;
      ports.releaseHeld();
    }
    if (delivered && lifecycle.abort.signal.aborted) lifecycle.abort = new AbortController();
    lifecycle.keeping = true;
    const keepEpoch = lifecycle.epoch;
    const signal = lifecycle.abort.signal;
    const publicationTaskId = ports.view().taskId!;
    const publicationStep = ports.view().step;
    lifecycle.transition = { epoch: keepEpoch, abort: lifecycle.abort, kind: 'publish' };
    ports.set({ phase: 'publishing', transitionPending: true, imageVariantsPending: false, holdRequested: false, activeRequest: null });
    reviewAbort?.abort();
    if (ports.disposed() || keepEpoch !== lifecycle.epoch || signal.aborted) {
      lifecycle.keeping = false;
      lifecycle.transition = null;
      ports.set({ transitionPending: false });
      return { status: 'cancelled' };
    }
    if (stopReview) ports.abortWorker();
    if (prepared === null) {
      prepared = await prepareGeneralImageKeepAsync(source, candidate.pixels, signal, true);
      if (ports.disposed() || keepEpoch !== lifecycle.epoch || signal.aborted || (!delivered && ports.expired())) {
        lifecycle.keeping = false;
        lifecycle.transition = null;
        ports.set({ transitionPending: false });
        return { status: 'cancelled' };
      }
      if (prepared === null || prepared.changedPixels === 0) {
        lifecycle.keeping = false;
        lifecycle.transition = null;
        ports.set({ phase: stopReview ? 'ready' : previousPhase, summary: 'This result has no changes to keep.', transitionPending: false });
        return { status: 'invalid' };
      }
    }
    const changedPixels = prepared.changedPixels;
    let digest: string;
    try {
      digest = await sha256Bytes(prepared.candidateBytes);
    } catch {
      lifecycle.keeping = false;
      lifecycle.transition = null;
      if (ports.disposed() || keepEpoch !== lifecycle.epoch || signal.aborted) {
        ports.set({ transitionPending: false });
        return { status: 'cancelled' };
      }
      lifecycle.epoch += 1;
      ports.releaseHeld();
      ports.set({
        phase: 'failed',
        terminalReason: 'internal',
        error: 'The result could not be checked before it was kept.',
        transitionPending: false,
      });
      return { status: 'failed' };
    }
    if (ports.disposed() || keepEpoch !== lifecycle.epoch || signal.aborted || (!delivered && ports.expired())) {
      lifecycle.keeping = false;
      lifecycle.transition = null;
      ports.set({ transitionPending: false });
      return { status: 'cancelled' };
    }
    const previewDataUrl = await Promise.resolve()
      .then(() => ports.makePreview(candidate.pixels, candidate.id, 'candidate'))
      .then(result => result.dataUrl, () => null);
    if (ports.disposed() || keepEpoch !== lifecycle.epoch || signal.aborted || (!delivered && ports.expired())) {
      lifecycle.keeping = false;
      lifecycle.transition = null;
      ports.set({ transitionPending: false });
      return { status: 'cancelled' };
    }
    const overlay = prepared.overlay;
    const form: GeneralImagePublicationForm = overlay === null ? 'replacement' : 'overlay';
    let publishCalled = false;
    try {
      const active = ports.beginRequest(candidate.id);
      let result: GeneralImagePublication;
      try {
        if (ports.disposed() || keepEpoch !== lifecycle.epoch || signal.aborted) return { status: 'cancelled' };
        const isLayerProgramKeep = frameKeep?.operationRaster?.programSteps !== undefined;
        const effectiveMask = retained ? retained.effectiveMask : ports.candidateEffectiveMasks.get(candidate.id) ?? null;
        const candidateIsAreaEdit =
          (frameKeep === null || isLayerProgramKeep)
          && Boolean(
            candidate.areaEdit
              || candidate.canonicalRegionKey
              || input.areaEdit
              || input.canonicalRegionKey
              || effectiveMask
              || maskAsset(input.assets),
          );
        const activeWholePhoto = retained ? null : ports.clickScope.currentWholePhotoScope();
        const keepEffectiveMask = candidateIsAreaEdit ? effectiveMask : null;
        const keepUserMask = maskAsset(input.assets);
        const keepAreaOrigin: GeneralImageAreaOrigin = resolveGeneralImageAreaOrigin(
          candidate.areaOrigin ?? (keepEffectiveMask !== null && keepEffectiveMask === keepUserMask ? input.areaOrigin : undefined),
        );
        const generativeScope = frameKeep?.generativeRegionScope;
        const candidateIsWholePhotoEngineRegion = generativeScope && generativeScope.canonicalRegionKey === candidate.canonicalRegionKey
          ? generativeScope.requiresWholePhotoGrant
          :
          keepAreaOrigin !== 'person'
          && ((keepEffectiveMask !== null
            && (() => {
              const decoded = decodeGeneralImagePixels(keepEffectiveMask);
              if (!decoded) return true;
              return isWholePhotoEngineRegionCoverage(measureMaskEditableFraction(decoded, keepEffectiveMask.width * keepEffectiveMask.height));
            })())
            || (keepEffectiveMask === null
              && candidateIsAreaEdit
              && input.canonicalRegion != null
              && isWholePhotoEngineRegionCoverage(
                input.canonicalRegion.editablePixels / (input.canonicalRegion.width * input.canonicalRegion.height),
              )));
        const activeWholePhotoFlag: GeneralImageWholePhotoFlag | null = activeWholePhoto
          ? Object.freeze({ taskId: activeWholePhoto.taskId, turnId: activeWholePhoto.turnId, grantedBy: activeWholePhoto.grantedBy })
          : null;
        const localProgramKeep =
          activeWholePhotoFlag === null && !candidateIsAreaEdit && !candidateIsWholePhotoEngineRegion
            ? retained ? retained.localScope : ports.resolveLocalProgramKeep(candidate.id, { hasEffectiveMask: candidateIsAreaEdit || candidateIsWholePhotoEngineRegion })
            : null;
        if (candidateIsWholePhotoEngineRegion && activeWholePhotoFlag === null) {
          result = Object.freeze({ status: 'invalid' as const, reason: PIXEL_LOCK_COPY.wholePhotoGrantRequired });
        } else {
          publishCalled = true;
          result = await canvas.publish({
            binding,
            pixels: overlay ?? candidate.pixels,
            name: upscaleKeep ? UPSCALE_COPY.layer : `General image step ${ports.view().step}`,
            form,
            ...(upscaleKeep ? { upscaleKeep } : {}),
            ...(frameKeep ? { frameKeep } : {}),
            ...(candidateIsAreaEdit
              ? {
                  areaEdit: true,
                  canonicalRegionKey: candidate.canonicalRegionKey ?? input.canonicalRegionKey ?? null,
                  ...(activeWholePhotoFlag !== null ? { wholePhotoScope: activeWholePhotoFlag } : {}),
                }
              : frameKeep !== null && (!isLayerProgramKeep || candidate.frame !== undefined)
                ? {}
                : activeWholePhotoFlag !== null
                  ? { wholePhotoScope: activeWholePhotoFlag }
                  : localProgramKeep !== null
                    ? { wholePhotoScope: localProgramKeep.scope, localProgramKeep: localProgramKeep.conditions }
                    : {}),
            ...(memoryDraft || replayedProgram ? { onUndo } : {}),
            signal,
          });
        }
      } finally {
        ports.endRequest(active);
      }
      if (result.status === 'published') {
        if (replayedProgram && !undone) replayedProgram.store.recordSuccess(replayedProgram.entryId, ports.now());
        if (
          previousPhase === 'ready'
          && memoryDraft
          && memoryDraft.measuredChecksPassed === true
          && memoryDraft.verdictState === 'clean'
          && (memoryDraft.sharePreviews === true || memoryDraft.replayChecks?.length)
          && (result.pixelLockVerdict === undefined
            || (result.pixelLockVerdict.ok && result.pixelLockVerdict.outsideMaxDelta === 0))
        ) {
          // Learning follows the canvas receipt and cannot change an already successful Keep.
          const { store, ...evidence } = memoryDraft;
          const learned = await store.admitKeptProgram({
            ...evidence,
            keptByPerson: true,
            measuredChecksPassed: true,
            verdictState: 'clean',
            nowMs: ports.now(),
          }).catch(() => undefined);
          if (learned && learned.status !== 'rejected') {
            learnedProgram = { store, entryId: learned.entry.entryId };
            if (undone) store.recordFailure(learned.entry.entryId, 'The person undid the saved edit.', ports.now());
          }
        }
        const publishedForm =
          !frame?.operationRaster?.maskedTone
          && !(frame?.operationRaster?.adjustments?.length)
            ? form
            : result.form;
        const ids = acceptedByHuman ? candidate.requirementIds : candidate.metRequirementIds;
        const step = Object.freeze({
          step: publicationStep,
          taskId: publicationTaskId,
          candidateId: candidate.id,
          candidateDigest: digest,
          requirementIds: Object.freeze([...ids]),
          basis: acceptedByHuman ? ('human' as const) : ('model' as const),
          form: publishedForm,
          historyEntryId: result.historyEntryId,
          layerId: result.layerId,
          binding: result.binding,
          sourceKey: result.sourceKey,
          changedPixels,
          previewDataUrl,
          ...(result.pixelLockVerdict ? { pixelLockVerdict: result.pixelLockVerdict } : {}),
        });
        const currentRequirements = ports.candidateRequirements(ids, candidate.id);
        const requirements = Object.freeze(
          currentRequirements.map(requirement =>
            requirement.status === 'met'
              ? Object.freeze({
                  ...requirement,
                  status: 'kept' as const,
                  step: publicationStep,
                  basis:
                    requirement.proof && requirement.proof.kind !== 'visual'
                      ? ('host' as const)
                      : acceptedByHuman
                        ? ('human' as const)
                        : ('model' as const),
                })
              : requirement,
          ),
        );
        lifecycle.currentSourceKey = result.sourceKey;
        const stoppedAfterCommit = keepEpoch !== lifecycle.epoch || ports.disposed() || signal.aborted;
        ports.clickScope.clear();
        ports.set({
          phase: stoppedAfterCommit ? 'stopped' : 'published',
          terminalReason: stoppedAfterCommit ? 'stopped' : ports.view().terminalReason ?? 'accepted',
          holdPoint: null,
          ...(ports.view().wholePhotoAuthorized ? { wholePhotoAuthorized: null } : {}),
          summary: candidate.reviewSummary,
          steps: Object.freeze([...ports.view().steps, step]),
          requirements,
          canContinue: ports.canContinue(),
        });
        ports.journal(
          'publish',
          publishedForm === 'overlay'
            ? 'The accepted result was kept as a new layer; existing visibility was preserved.'
            : 'The accepted result was kept as a replacement layer; the earlier layers stay hidden until Undo.',
          candidate.id,
          candidate.measurement,
        );
        ports.endDeadline();
        ports.recordTask(stoppedAfterCommit ? 'stopped' : 'published', publicationStep);
        if (!stoppedAfterCommit) {
          lifecycle.epoch += 1;
          ports.releaseHeld();
        }
        if (!stopReview) ports.abortWorker();
      } else if (result.status === 'uncertain') {
        settleUncertain();
      } else if (result.status === 'stale') {
        lifecycle.epoch += 1;
        ports.releaseHeld();
        ports.set({
          phase: 'failed',
          terminalReason: 'source-changed',
          holdPoint: null,
          error: 'The source changed before publication. Capture a new source before retrying.',
        });
      } else if (keepEpoch === lifecycle.epoch && !ports.disposed() && !signal.aborted) {
        const refusalReason = result.status === 'invalid' ? result.reason : undefined;
        if (refusalReason) ports.journal('failure', refusalReason, candidate.id);
        const waiter = ports.currentHold();
        if (waiter !== null && waiter.epoch === keepEpoch) {
          ports.set({ phase: 'held', holdPoint: waiter.point, ...(refusalReason ? { summary: refusalReason } : {}) });
        } else if (!acceptedByModel && (candidate.operationPlan || frame?.localRaster)) {
          const current = () => keepEpoch === lifecycle.epoch && !ports.disposed() && !signal.aborted;
          ports.finishMeasuredDraft(candidate, current);
          if (refusalReason && current()) ports.set({ summary: refusalReason });
        } else {
          ports.set({ phase: 'ready', ...(refusalReason ? { summary: refusalReason } : {}) });
        }
      }
      return result;
    } catch {
      // Any throw at or after canvas.publish may have mutated the document; only throws proved before publish are 'failed'.
      if (publishCalled) {
        if (ports.disposed()) lifecycle.publicationUncertain = true;
        else settleUncertain();
        return { status: 'uncertain' };
      }
      if (keepEpoch === lifecycle.epoch && !ports.disposed()) {
        lifecycle.epoch += 1;
        ports.releaseHeld();
        ports.set({ phase: 'failed', terminalReason: 'internal', error: 'Publication failed.' });
        ports.journal('failure', 'Publication failed.');
      }
      return { status: 'failed' };
    } finally {
      lifecycle.keeping = false;
      lifecycle.transition = null;
      ports.set({ transitionPending: false });
    }
  };
}
