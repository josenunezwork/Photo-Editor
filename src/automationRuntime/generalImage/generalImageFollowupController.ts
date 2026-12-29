import { hasAiMadePixels } from '@/lib/automation/generalImage/aiMadePixels';
import { hasCompositeProductPreview } from '@/lib/automation/generalImage/compositeProductProtection';
import { canSteerProgramStrength } from '@/lib/automation/generalImage/layerProgramSteering';
import { carryNotAddressed } from '@/lib/automation/generalImage/goalCoverage';
import { GENERAL_IMAGE_UPSCALE_COPY, parseGeneralImageUpscaleRequest } from '@/lib/automation/generalImage/upscale';
import type { GeneralImageAsset, GeneralImageCandidate, GeneralImageCanvasPort, GeneralImageCapture, GeneralImagePixels, GeneralImagePublication, GeneralImageTaskController, GeneralImageTaskInput, GeneralImageTaskView, GeneralImageWorkerPort, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import {
  extractGeneralImageWholePhotoFlag,
  isGeneralImageWholePhotoFlag,
  isWholePhotoEngineRegionCoverage,
  measureMaskEditableFraction,
  resolveGeneralImageAreaOrigin,
  type GeneralImageAreaOrigin,
  type GeneralImageWholePhotoFlag,
} from '@/lib/automation/generalImage/editScope';
import { generalImageInspectionCapture } from '@/lib/automation/generalImage/nativeInspection';
import { generalImageStopSettlementCopy } from '@/lib/automation/generalImage/imageSpend';
import { countGeneralImageChangedPixels, decodeGeneralImagePixels, deriveGeneralImageOverlay } from '@/lib/automation/generalImage/pixels';
import { blendGeneralImageResult, classifyGeneralImageFollowup, generalImageFollowupGoal } from './generalImageFollowup';
import { FOLLOWUP_LIMIT_COPY, GENERAL_IMAGE_FOLLOWUP_COPY as COPY, type FollowupLimitReason } from './generalImageFollowupCopy';
import { requestsRemovalRepair } from './generalImageProgramDrafts';
import { carryPhotoShare } from '@/lib/automation/generalImage/capturedPhotoShare';
import { carriedMark, startedForMarkedArea } from './wholePhotoStop';
import { createLastTyped } from './newestRequest';

/** Closed cause of the latest failed follow-up pass (host state only, never model text). */
export type GeneralImageFollowupFailureCause = import('@/lib/automation/generalImage/types').GeneralImageImageRouteBlocker
  | 'planner-cannot' | 'limit' | 'unknown';

const REGIONAL_GATE_CAUSE: Readonly<Record<NonNullable<NonNullable<GeneralImageTaskView['regionalRepairTrace']>[number]['gate']>, GeneralImageFollowupFailureCause>> = {
  consent: 'consent-off', service: 'service-unavailable', capacity: 'no-headroom', comparison: 'no-headroom',
  'removal-layer': 'scope-refused', spent: 'scope-refused', matte: 'scope-refused', people: 'scope-refused',
  feasibility: 'scope-refused', program: 'scope-refused', target: 'scope-refused', live: 'unknown',
};

/** A follow-up regional repair this pass refused (the trace is reset at each flow run); null when none was refused. */
export function refusedFollowupRegionalRepair(view: GeneralImageTaskView | null) {
  const trace = view?.regionalRepairTrace ?? [];
  if (trace.some(event => event.route === 'followup' && event.admitted)) return null;
  return trace.find(event => event.route === 'followup' && !event.admitted) ?? null;
}

/**
 * Reads the cause from the pass's own closed state: provider failure, regional gate, route blocker, then the planner.
 * `priorServiceFailure` is the failure the owner showed before this pass; an unchanged one belongs to an earlier pass.
 */
export function classifyGeneralImageFollowupFailure(owner: GeneralImageTaskController, words: string, view: GeneralImageTaskView | null,
  priorServiceFailure: GeneralImageTaskView['imageServiceFailure'] = null): GeneralImageFollowupFailureCause {
  if (view?.imageServiceFailure && view.imageServiceFailure !== priorServiceFailure) return 'provider-error';
  const refused = view?.regionalRepairTrace?.filter(event => !event.admitted && event.gate !== null).at(-1);
  if (refused?.gate) return REGIONAL_GATE_CAUSE[refused.gate];
  if (requestsRemovalRepair(words)) {
    const blocker = owner.imageRouteBlocker?.() ?? null;
    if (blocker) return blocker;
  }
  if (view && (view.modelRefusalCause || view.phase === 'unsupported' || view.phase === 'partial' || view.phase === 'failed' || view.candidates.length > 0)) return 'planner-cannot';
  return 'unknown';
}

interface Step { compositeKeep?: NonNullable<ReturnType<NonNullable<GeneralImageTaskController['retainCompositeKeep']>>>; candidate: GeneralImageCandidate; request: string; source: GeneralImageAsset; strength: number; pixels: GeneralImagePixels; full?: GeneralImagePixels; owner: GeneralImageTaskController; mask: GeneralImageAsset | null; canonicalRegionKey: string | null; areaEdit: boolean; areaOrigin: GeneralImageAreaOrigin; isPaidImageCandidate: boolean; isGenerativeDerived: boolean; }

function maskCoversWholePhoto(mask: GeneralImageAsset | null): boolean {
  if (mask === null) return false;
  const decoded = decodeGeneralImagePixels(mask);
  if (!decoded) return true;
  return isWholePhotoEngineRegionCoverage(measureMaskEditableFraction(decoded, mask.width * mask.height));
}

function coversWholePhoto(mask: GeneralImageAsset | null, canonicalRegion: GeneralImageTaskInput['canonicalRegion']): boolean {
  // The full-resolution canonical region is authoritative when present; the working mask is downsampled for provider
  // sends and can round across 90% while the canvas host still binds the capture to the <90% canonical region.
  if (canonicalRegion != null) {
    return isWholePhotoEngineRegionCoverage(canonicalRegion.editablePixels / (canonicalRegion.width * canonicalRegion.height));
  }
  return maskCoversWholePhoto(mask);
}

function capturePhotoSize(capture: GeneralImageCapture, fallbackRegion: GeneralImageTaskInput['canonicalRegion']): Readonly<{ width: number; height: number }> {
  if (capture.scaledPhoto) return { width: capture.scaledPhoto.documentWidth, height: capture.scaledPhoto.documentHeight };
  if (capture.areaEdit) return { width: capture.areaEdit.documentWidth, height: capture.areaEdit.documentHeight };
  const region = capture.canonicalRegion ?? fallbackRegion;
  if (region) return { width: region.width, height: region.height };
  return { width: capture.asset.width, height: capture.asset.height };
}
export interface GeneralImageFollowupState { readonly count: number; readonly selected: number; readonly strength: number; readonly strengthAvailable?: boolean; readonly busy: boolean; readonly notice: string | null; readonly goal: string; readonly remainingModelCostMicros: number; readonly remainingImageCostMicros: number; /** True only when the image service is available, allowed by consent, and one regional call fits the remaining allowance. Always set by this controller. */ readonly imageRouteAvailable?: boolean; /** Closed cause of the latest failed pass while its notice shows; null otherwise. */ readonly failureCause?: GeneralImageFollowupFailureCause | null; }
export interface GeneralImageFollowups {
  snapshot(): GeneralImageFollowupState;
  /** The chosen result, never reduced for the screen: what Keep writes, or for a photo over 4.2 MP the smaller picture the engine worked on. */
  pixels(): GeneralImagePixels | null;
  /** The newest capture of the document that this session or its running pass has read; null when none is known. */
  capture(): GeneralImageCapture | null;
  /**
   * `oneCall`: the pass is begun from a place that showed no paid line of its own (Ask's composer after a Keep), so it
   * is a one-call turn whatever the routes plan for a follow-up pass.
   */
  send(text: string, oneCall?: boolean): Promise<void>;
  select(step: number): void;
  strength(value: number): void | Promise<void>;
  discard(): void;
  /**
   * Asked before any pass that goes on from a kept photo, whichever control began it, with the words a fresh request needs
   * (for "try again", the last request the person typed). True: those words were taken elsewhere, and this pass sends
   * nothing. `again`: more of the same request, not a new one. Undo and strength words are not asked about, because they
   * send nothing. Null stops asking.
   */
  onKeptRequest(take: ((words: string, again: boolean) => boolean) | null): void;
}
const sessions = new WeakMap<GeneralImageTaskController, GeneralImageFollowups>();
export const generalImageFollowups = (controller: GeneralImageTaskController | null): GeneralImageFollowups | null => controller ? sessions.get(controller) ?? null : null;

/** Pins recipients and price ceilings across fresh task ids; a changed worker needs a new visible setup. */
export function pinGeneralImageFollowupWorker(worker: GeneralImageWorkerPort, admitted: GeneralImageWorkerStatus): GeneralImageWorkerPort {
  const identity = (status: GeneralImageWorkerStatus) => JSON.stringify([status.workerId, status.provider, status.model, status.modelRouting, status.imageService]);
  const expected = identity(admitted);
  return { ...worker, async status(signal) {
    const status = await worker.status(signal);
    if (identity(status) !== expected) throw new Error(COPY.workerChanged);
    return status;
  } };
}

/** How a follow-up pass is begun; `oneCall` asks the factory for a controller that declares no extra paid call slot. */
export type GeneralImageFollowupPassTurn = Readonly<{ oneCall: true }>;

const WORKING: ReadonlySet<GeneralImageTaskView['phase']> = new Set(['planning', 'experimenting', 'reviewing']);

function samePhoto(a: GeneralImageTaskInput['binding'] | undefined, b: GeneralImageTaskInput['binding']): boolean {
  return !!a && !!b && a.documentId === b.documentId && a.revision === b.revision && a.generation === b.generation;
}

/** What a run that gave no picture says of itself, its bill included. */
function saidOfNoPicture(run: GeneralImageTaskView): string {
  if (run.phase !== 'stopped') return run.error || run.summary;
  return [COPY.stopped, run.stopSettlement ? generalImageStopSettlementCopy(run.stopSettlement) : null].filter(Boolean).join(' ');
}

/** The chain retains pixels only in this document's mounted session. Each pass spends from one shared allowance. */
export function createGeneralImageFollowupController(create: (turn?: GeneralImageFollowupPassTurn) => GeneralImageTaskController, canvas: GeneralImageCanvasPort, minimumModelCostMicros = 1): GeneralImageTaskController {
  let active = create();
  let currentPace = active.getSnapshot().pace;
  const owners = new Set([active]);
  const listeners = new Set<() => void>();
  let original: GeneralImageTaskInput | null = null;
  let publicationBase: GeneralImageAsset | null = null;
  let retaken = null as GeneralImageCapture | null;
  let changedCounts = new WeakMap<GeneralImagePixels, number>();
  /** Captures this session has since replaced. Undo lowers the revision number, so the number cannot say which is newest. */
  const replaced = new WeakSet<GeneralImageCapture>();
  /** For the screen only: sends and Keep never use it. Continue Request and a marked area are read by the running pass itself. */
  const newestCapture = () => {
    const source = chosenPicture()?.source ?? active.getSnapshot().source;
    const read = source && generalImageInspectionCapture(source);
    return read && !replaced.has(read) ? read : retaken;
  };
  const retake = (capture: GeneralImageCapture | null) => {
    for (const before of [newestCapture(), retaken]) if (before && before !== capture) replaced.add(before);
    retaken = capture;
  };
  let steps: Step[] = [];
  let selected = 0;
  let pending = false;
  let publishing = false;
  let strengthChanging = false;
  let disposed = false;
  let kept = false;
  /** From a Keep until a later pass gives a result. `kept` ends sooner: at an Undo step, a new strength, or a pass that then fails. */
  let sinceKeep = false;
  /** A photo of this chat was kept, so with no step chosen (a later draft was undone) a pass starts from a kept photo again. */
  let everKept = false;
  let takeKeptRequest = null as ((words: string, again: boolean) => boolean) | null;
  /** `words` null: more of the same request. */
  const keptRequestTaken = (words: string | null): boolean => {
    if (!(sinceKeep || everKept && selected === 0) || !takeKeptRequest) return false;
    const again = words === null || words === COPY.tryAgainWords || classifyGeneralImageFollowup(words).kind === 'retry';
    return takeKeptRequest(again ? lastTyped.read() || (words ?? '') : words, again);
  };
  let stoppedByKeep = false;
  let uncertain = false;
  let invalidReceipt = false;
  let keptSourceKey: string | null = null;
  let keptPixels: GeneralImagePixels | null = null;
  let notice: string | null = null;
  let failureCause: GeneralImageFollowupFailureCause = 'unknown';
  let passPriorServiceFailure: GeneralImageTaskView['imageServiceFailure'] = null;
  const failPass = (owner: GeneralImageTaskController, words: string, view: GeneralImageTaskView | null) => {
    notice = COPY.unsupported;
    failureCause = classifyGeneralImageFollowupFailure(owner, words, view, passPriorServiceFailure);
  };
  let spentImage = 0, spentModel = 0, passes = 0;
  let sharedAssignmentId: string | null = null;
  let sharedLedgerBacked = false;
  let request = '';
  const lastTyped = createLastTyped(() => active.getSnapshot().pendingDirection?.text);
  let retrySource: GeneralImageAsset | null = null;
  let generation = 0;
  let publishAbort: AbortController | null = null;
  const emit = () => { for (const listener of listeners) listener(); };
  const record = () => {
    if (disposed || publishing) return;
    const view = active.getSnapshot();
    if (view.terminalReason === 'invalid-receipt') invalidReceipt = true;
    const previous = steps.at(-1);
    if (!kept && previous?.owner === active && active.followupCandidateGate?.(previous.candidate) === 'fail') {
      steps.pop();
      selected = Math.min(selected, steps.length);
    }
    const candidate = view.candidates.find(item => item.id === view.selectedCandidateId && item.hardChecks === 'passed'
      && active.followupCandidateGate?.(item) !== 'fail');
    if (!kept && view.phase !== 'published' && candidate && view.source) {
      pending = false;
      const last = steps.at(-1);
      const composite = hasCompositeProductPreview(candidate.pixels);
      const compositeKeep = composite ? (last?.candidate.pixels === candidate.pixels ? last.compositeKeep : undefined)
        ?? active.retainCompositeKeep?.(candidate) ?? undefined : undefined;
      const stepMask = active.followupMask?.() ?? original?.assets.find(asset => asset.role === 'mask') ?? null;
      const stepCanonicalRegionKey = candidate.canonicalRegionKey ?? active.followupCanonicalRegionKey?.() ?? original?.canonicalRegionKey ?? null;
      const stepAreaEdit = Boolean(candidate.areaEdit || stepCanonicalRegionKey || stepMask || original?.areaEdit || original?.canonicalRegionKey);
      const stepAreaOrigin = resolveGeneralImageAreaOrigin(candidate.areaOrigin ?? active.followupAreaOrigin?.() ?? original?.areaOrigin);
      const lineage = active.followupCandidateLineage?.(candidate.id) ?? null;
      const stepIsPaidImageCandidate = lineage?.isPaidImageCandidate ?? false;
      const stepIsGenerativeDerived = Boolean(lineage?.isGenerativeDerived || candidate.editScope !== undefined);
      if (last?.owner !== active || last.candidate.id !== candidate.id) sinceKeep = false;
      if (last?.owner === active) {
        if (last.candidate.id === candidate.id) {
          last.candidate = candidate;
          last.compositeKeep ??= compositeKeep;
          last.mask = active.followupMask?.() ?? last.mask;
          last.canonicalRegionKey = candidate.canonicalRegionKey ?? active.followupCanonicalRegionKey?.() ?? last.canonicalRegionKey;
          last.areaEdit = Boolean(last.areaEdit || stepAreaEdit);
          last.areaOrigin = last.areaOrigin === 'engine' ? 'engine' : stepAreaOrigin;
          last.isPaidImageCandidate = stepIsPaidImageCandidate;
          last.isGenerativeDerived = stepIsGenerativeDerived;
        } else if (
          last.candidate.layerProgram === true
          && candidate.layerProgram === true
          && last.candidate.reviewRevision !== candidate.reviewRevision
        ) {
          steps.push({ candidate, compositeKeep, request, source: view.source, strength: 1, pixels: candidate.pixels, owner: active, mask: stepMask, canonicalRegionKey: stepCanonicalRegionKey, areaEdit: stepAreaEdit, areaOrigin: stepAreaOrigin, isPaidImageCandidate: stepIsPaidImageCandidate, isGenerativeDerived: stepIsGenerativeDerived });
          selected = steps.length;
        } else {
          steps[steps.length - 1] = { candidate, compositeKeep, request, source: view.source, strength: 1, pixels: candidate.pixels, owner: active, mask: stepMask, canonicalRegionKey: stepCanonicalRegionKey, areaEdit: stepAreaEdit, areaOrigin: stepAreaOrigin, isPaidImageCandidate: stepIsPaidImageCandidate, isGenerativeDerived: stepIsGenerativeDerived };
          selected = steps.length;
        }
      } else {
        steps.push({ candidate, compositeKeep, request, source: view.source, strength: 1, pixels: candidate.pixels, owner: active, mask: stepMask, canonicalRegionKey: stepCanonicalRegionKey, areaEdit: stepAreaEdit, areaOrigin: stepAreaOrigin, isPaidImageCandidate: stepIsPaidImageCandidate, isGenerativeDerived: stepIsGenerativeDerived });
        selected = steps.length;
      }
    }
    emit();
  };
  let unsubscribe = active.subscribe(record);
  const chosen = () => selected > 0 ? steps[selected - 1] ?? null : null;
  const strengthOf = (step: Step | null) => step?.candidate.programStrength ?? step?.strength ?? 1;
  const canSteerStrength = (step: Step | null) => {
    const view = active.getSnapshot();
    return step?.owner === active && step.candidate.layerProgram === true
      && step.candidate.id === view.selectedCandidateId && canSteerProgramStrength(view.layerProgram)
      && ['ready', 'partial'].includes(view.phase) && !view.transitionPending;
  };
  function changed(pixels: GeneralImagePixels, stepForPixels?: Step): number {
    const cached = changedCounts.get(pixels);
    if (cached !== undefined) return cached;
    if (!publicationBase) return 0;
    if (stepForPixels && stepForPixels.candidate.pixels === pixels
      && (stepForPixels.candidate.upscale || stepForPixels.candidate.frame || isPictureDraft(stepForPixels))) return stepForPixels.candidate.measurement.changedPixels;
    if (publicationBase.width === pixels.width && publicationBase.height === pixels.height && publicationBase.rgbaBase64 === pixels.rgbaBase64) {
      changedCounts.set(pixels, 0);
      return 0;
    }
    if (
      stepForPixels
      && stepForPixels.candidate.pixels === pixels
      && stepForPixels.candidate.verifiedFacts?.dimensionsMatchSource
      && stepForPixels.source.width === publicationBase.width
      && stepForPixels.source.height === publicationBase.height
      && stepForPixels.source.rgbaBase64 === publicationBase.rgbaBase64
    ) {
      const verifiedCount = stepForPixels.candidate.verifiedFacts.changedPixels;
      changedCounts.set(pixels, verifiedCount);
      return verifiedCount;
    }
    const count = countGeneralImageChangedPixels(publicationBase, pixels) ?? 0;
    changedCounts.set(pixels, count); return count;
  }
  let sourceChanged = false;
  /**
   * A picture made straight from the person's words. One more of the same leaves it among the drafts: each of them stays with
   * the controller that made it, so Keep, its bill, its lines and the part of the photo it was made from are its own.
   */
  function isPictureDraft(step: Step): boolean {
    return step.owner.getSnapshot().directPicture !== undefined;
  }
  function chosenPicture(): Step | null {
    const step = chosen();
    return step && isPictureDraft(step) ? step : null;
  }
  /** Whose turn is on screen: that of the chosen picture, or the run that makes one more, for as long as it works. */
  function shownOwner(): GeneralImageTaskController {
    const picture = chosenPicture();
    return picture && !WORKING.has(active.getSnapshot().phase) ? picture.owner : active;
  }
  /** One more picture was asked for and none came. */
  let missed = null as GeneralImageTaskController | null;
  const noticeNow = () => notice ?? (missed ? COPY.noNewPicture(saidOfNoPicture(missed.getSnapshot())) : null);
  function keepViaOwner(step: Step, view: GeneralImageTaskView): boolean {
    if (step.compositeKeep || isNative(step) || isPictureDraft(step)) return true;
    if (step.owner !== active || step.strength !== 1 || view.phase === 'published') return false;
    if (steps.length === 1) return true;
    // Multi-step unkept LayerProgram diffs share one active owner whose retained patches and live adjustments live on its frameKeep receipt.
    return step.candidate.layerProgram === true
      && view.candidates.some(entry => entry.id === step.candidate.id && entry.pixels === step.candidate.pixels);
  }
  function retainedKeepFor(step: Step, ownerView: GeneralImageTaskView): Step['compositeKeep'] {
    if (step.candidate.reviewRevision === ownerView.intentRevision
      && ownerView.candidates.some(entry => entry.id === step.candidate.id && entry.pixels === step.candidate.pixels)) return undefined;
    return step.compositeKeep;
  }
  function stepKeepCheck(step: Step, activeView: GeneralImageTaskView): GeneralImageTaskView['selectedKeepCheck'] {
    const ownerView = step.owner === active ? activeView : step.owner.getSnapshot();
    if (step.candidate.localVariant && step.candidate.reviewRevision !== ownerView.intentRevision) return 'failed';
    if (keepViaOwner(step, activeView) && !retainedKeepFor(step, ownerView)) {
      // A stopped owner may have cleared its selection while the wrapper retained its last picture.
      const ownerSelection = ownerView.candidates.find(entry => entry.id === step.candidate.id);
      const selectedMatches = ownerView.selectedCandidateId === step.candidate.id
        || (step.candidate.layerProgram === true && step.owner === active);
      return selectedMatches && ownerSelection?.id === step.candidate.id && ownerSelection.pixels === step.candidate.pixels
        ? ownerView.selectedKeepCheck : 'failed';
    }
    const check = step.owner.followupCandidateGate?.(step.candidate, 'keep');
    return check === 'fail' ? 'failed' : check === 'pending' ? 'pending' : undefined;
  }
  function snapshot(): GeneralImageTaskView {
    const step = chosen(), picture = chosenPicture(), owner = shownOwner();
    const view = owner.getSnapshot();
    if (disposed) return { ...view, source: null, candidates: [], selectedCandidateId: null, steps: [] };
    // The stopped card can show a thumbnail even without a selection. Keep failed drafts out of its candidate list.
    const visibleCandidates = view.phase === 'stopped'
      ? view.candidates.filter(item => owner.followupCandidateGate?.(item) !== 'fail')
      : view.candidates;
    const selectedCandidateId = visibleCandidates.some(item => item.id === view.selectedCandidateId) ? view.selectedCandidateId : null;
    const activeRefreshing = step?.owner === owner && ['planning', 'experimenting', 'reviewing'].includes(view.phase) && !view.selectedCandidateId;
    const waitingForInput = !pending && !publishing && !kept && view.phase === 'needs-input' && view.question !== null;
    const activeWorking = !kept && !stoppedByKeep && ['planning', 'experimenting', 'reviewing'].includes(view.phase);
    const activeStopped = !kept && !stoppedByKeep && !pending && !publishing && view.phase === 'stopped';
    const fallback = !activeRefreshing && !waitingForInput && !activeWorking && !activeStopped && steps.length > 0
      && (step?.owner !== owner || !view.selectedCandidateId || ((view.phase === 'failed' || view.phase === 'unsupported') && notice === COPY.unsupported));
    const candidate = !activeRefreshing && step ? { ...step.candidate, pixels: step.candidate.pixels, measurement: { ...step.candidate.measurement, changedPixels: step.strength === 1 ? changed(step.candidate.pixels, step) : step.strength === 0 ? changed(original!.assets.find(asset => asset.role === 'source')!) : Math.max(1, step.candidate.measurement.changedPixels) } } : null;
    const originalCandidate = selected === 0 && steps.length > 0 && original ? { ...steps[0]!.candidate, id: 'followup-original', pixels: original.assets.find(asset => asset.role === 'source')!, measurement: { ...steps[0]!.candidate.measurement, changedPixels: changed(original.assets.find(asset => asset.role === 'source')!) } } : null;
    const showing = candidate ?? originalCandidate;
    const activeOwnsCandidates = showing !== null && step?.owner === owner && selected > 0 && selectedCandidateId === showing.id;
    const settled = !waitingForInput && !activeWorking && !activeStopped && !pending && !publishing && steps.length > 0 && !activeRefreshing && (fallback || selected === 0 || (!kept && (view.phase === 'published' || stoppedByKeep)));
    const priorImageMicros = sharedLedgerBacked || view.spendSnapshot != null ? 0 : spentImage;
    const combinedStopSettlement = view.stopSettlement && priorImageMicros > 0
      ? Object.freeze({ ...view.stopSettlement, totalSpentMicros: priorImageMicros + view.stopSettlement.totalSpentMicros })
      : view.stopSettlement;
    return { ...view, candidates: visibleCandidates, selectedCandidateId, ...(showing ? {
      candidates: picture ? steps.map(draft => draft === picture ? showing : draft.candidate)
        : activeOwnsCandidates ? visibleCandidates.map(item => item.id === showing.id ? showing : item) : [showing],
      selectedCandidateId: showing.id,
      selectedKeepCheck: step ? stepKeepCheck(step, view) : undefined,
      ...(activeOwnsCandidates ? {} : { humanCandidates: false }),
      source: picture?.source ?? original?.assets.find(asset => asset.role === 'source') ?? view.source,
      pendingDirection: activeOwnsCandidates ? view.pendingDirection : null,
    } : {}),
      ...(kept ? { phase: 'published' as const, terminalReason: 'accepted' as const, error: null } : publishing ? { phase: 'publishing' as const } : settled ? { phase: 'ready' as const, ...(stoppedByKeep ? { terminalReason: null } : {}) } : {}),
      ...(combinedStopSettlement !== undefined ? { stopSettlement: combinedStopSettlement } : {}),
      transitionPending: pending || publishing || strengthChanging || view.transitionPending, imageCostMicros: priorImageMicros + view.imageCostMicros, modelCostMicros: spentModel + view.modelCostMicros,
      modelAllowanceMicros: original?.maxModelCostMicros ?? view.modelAllowanceMicros, goal: original?.goal ?? view.goal,
      ...(noticeNow() ? { summary: noticeNow()! } : {}),
      ...(sourceChanged ? { phase: 'failed' as const, terminalReason: 'source-changed' as const, canContinue: false } : {}),
      ...(invalidReceipt ? { phase: 'failed' as const, terminalReason: 'invalid-receipt' as const, canContinue: false } : {}),
      ...(uncertain ? { phase: 'failed' as const, canContinue: false, notice: { kind: 'publication-uncertain' as const, text: COPY.uncertain } } : {}) };
  }
  /** `drafts`: what stays beside the request that begins now. */
  function clear(drafts: Step[] = []) {
    generation += 1; publishAbort?.abort(); publishAbort = null;
    unsubscribe(); for (const owner of owners) if (!drafts.some(draft => draft.owner === owner)) { owner.dispose(); owners.delete(owner); }
    missed = null; sourceChanged = false; original = null; publicationBase = null; retaken = null; changedCounts = new WeakMap(); retrySource = null; steps = drafts; selected = drafts.length; pending = false; kept = false; sinceKeep = false; everKept = false; stoppedByKeep = false; uncertain = false; invalidReceipt = false; keptPixels = null; keptSourceKey = null; notice = null; sharedAssignmentId = null; sharedLedgerBacked = false;
  }
  function matchesKeptCapture(capture: GeneralImageCapture | null): capture is GeneralImageCapture {
    if (!capture || capture.binding.documentId !== original?.binding?.documentId) return false;
    const framedKeep = steps.some(step => (step.candidate.frame || step.candidate.layerProgram) && step.candidate.pixels === keptPixels);
    if (keptSourceKey !== null && framedKeep) return capture.sourceKey === keptSourceKey;
    return (keptSourceKey !== null ? capture.sourceKey === keptSourceKey : capture.asset.rgbaBase64 === keptPixels?.rgbaBase64)
      && capture.asset.width === keptPixels?.width && capture.asset.height === keptPixels?.height;
  }
  function keptFrameStep(): Step | undefined {
    return kept ? steps.find(step => step.candidate.frame !== undefined && step.candidate.pixels === keptPixels) : undefined;
  }
  function frameRequiresFreshArea(step: Step | undefined): boolean {
    return step !== undefined && Boolean(step.areaEdit || step.mask || step.canonicalRegionKey
      || original?.areaEdit || original?.canonicalRegionKey || original?.assets.some(asset => asset.role === 'mask'));
  }
  async function send(text: string, oneCall = false) {
    const words = text.trim();
    const action = classifyGeneralImageFollowup(words);
    if (action.kind === 'refine') lastTyped.type(words);
    if (disposed || sourceChanged || uncertain || invalidReceipt || pending || publishing || !original || !words || words.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters) return;
    if ((action.kind === 'refine' || action.kind === 'retry') && keptRequestTaken(words)) return;
    const continuingAfterKeep = kept;
    const publishedFrame = keptFrameStep();
    if (frameRequiresFreshArea(publishedFrame)) { notice = COPY.frameAreaMoved; emit(); return; }
    if (action.kind === 'undo') { if (kept && isStrengthLocked(steps[selected - 2])) { notice = COPY.nativeUnavailable; emit(); return; } if (await prepareKept()) { selected = Math.max(0, selected - 1); notice = null; emit(); } return; }
    const step = chosen();
    if (step?.candidate.upscale && !kept) {
      if (parseGeneralImageUpscaleRequest(words)) {
        request = words;
        await active.correct(words);
      } else { notice = GENERAL_IMAGE_UPSCALE_COPY.first; emit(); }
      return;
    }
    if (action.kind === 'blend') {
      if (step) await setStrength(Math.max(0, Math.min(1, strengthOf(step) + action.delta)));
      return;
    }
    if (!step && selected !== 0) return;
    const stepGate = step?.owner.followupCandidateGate?.(step.candidate);
    if (stepGate && stepGate !== 'pass') return;
    const view = active.getSnapshot();
    const priorImageMicros = sharedLedgerBacked ? 0 : spentImage;
    const imageRemainder = original.maxImageCostMicros - priorImageMicros - view.imageCostMicros;
    const modelRemainder = original.maxModelCostMicros - spentModel - view.modelCostMicros;
    const limitReached: FollowupLimitReason | null = passes >= GENERAL_IMAGE_LIMITS.maxAssignmentTasks ? 'passes'
      : imageRemainder < 0 || modelRemainder < minimumModelCostMicros ? 'spending' : null;
    if (limitReached) { notice = FOLLOWUP_LIMIT_COPY[limitReached]; emit(); return; }
    const canLayerProgramDiff =
      !kept
      && action.kind === 'refine'
      && step !== null
      && step.owner === active
      && step.strength === 1
      && selected === steps.length
      && step.candidate.layerProgram === true
      && view.layerProgram != null;
    if (canLayerProgramDiff) {
      passPriorServiceFailure = view.imageServiceFailure ?? null;
      pending = true; notice = null; const ticket = ++generation; const prevCandidateId = step.candidate.id;
      passes += 1; request = words; stoppedByKeep = false; emit();
      try {
        await active.correct(words);
        if (disposed || ticket !== generation) return;
        const next = active.getSnapshot();
        if (next.phase === 'needs-input' && next.question !== null) notice = null;
        else if (next.phase === 'stopped') notice = null;
        // A refused regional repair re-delivers the unchanged draft; that is a failed pass, not a new step.
        else if (refusedFollowupRegionalRepair(next) || next.phase === 'failed' || next.phase === 'unsupported' || !next.candidates.some(item => item.id !== prevCandidateId && item.hardChecks === 'passed')) {
          failPass(active, words, next);
        }
      } catch { if (!disposed && ticket === generation) failPass(active, words, null); }
      finally { if (!disposed && ticket === generation) { pending = false; emit(); } }
      return;
    }
    const replanFrame = !kept && step?.candidate.operationPlan === true && step.candidate.frame !== undefined;
    const nextRequest = replanFrame && action.kind !== 'retry'
      ? COPY.replanFrame(step.request, words)
      : generalImageFollowupGoal(step?.request ?? original.goal, words, action.kind === 'retry');
    if (nextRequest.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters) { notice = COPY.unsupported; failureCause = 'unknown'; emit(); return; }
    passPriorServiceFailure = null; // the pass runs on a fresh owner
    pending = true; notice = null; const ticket = ++generation; emit();
    try {
      if (kept) {
        const capture = await canvas.capture(new AbortController().signal, { selection: 'ignore' });
        if (disposed || ticket !== generation) return;
        if (!matchesKeptCapture(capture)) { notice = COPY.closed; return; }
        publicationBase = capture.asset; retake(capture); changedCounts = new WeakMap();
        const candidateMask = capture.selectionMask ?? original.assets.find(asset => asset.role === 'mask') ?? null;
        const candidateRegion = capture.canonicalRegion ?? original.canonicalRegion;
        const candidateRegionKey = capture.canonicalRegionKey ?? original.canonicalRegionKey;
        const candidateOrigin = capture.areaOrigin ?? original.areaOrigin;
        // Decide whole-photo vs area once so nativeSourceSize, mask, region and areaEdit can never disagree.
        const keepArea = !coversWholePhoto(candidateMask, candidateRegion)
          && Boolean(capture.areaEdit || original.areaEdit || candidateRegionKey || candidateRegion || candidateMask);
        const { canonicalRegionKey: _oldKey, canonicalRegion: _oldRegion, areaEdit: _oldAreaEdit, areaOrigin: _oldOrigin, ...restOriginal } = original;
        const baseAssets = original.assets.filter(asset => asset.role !== 'mask').map(asset => asset.role === 'source' ? capture.asset : asset);
        const nextAssets = keepArea && candidateMask ? [...baseAssets, candidateMask] : baseAssets;
        const nextAreaEdit = capture.areaEdit ? true : original.areaEdit;
        original = {
          ...restOriginal, ...carriedMark(original, capture),
          binding: capture.binding,
          sourceKey: capture.sourceKey,
          // Omit nativeSourceSize only when an area crop keeps its canonicalRegion (which holds the photo's size);
          // when the 90% rule strips the area, keep the photo's full size so the next pass never runs at crop size.
          nativeSourceSize: keepArea && capture.areaEdit && candidateRegion
            ? undefined
            : capturePhotoSize(capture, original.canonicalRegion),
          ...(keepArea ? {
            ...(candidateRegionKey !== undefined ? { canonicalRegionKey: candidateRegionKey } : {}),
            ...(candidateRegion !== undefined ? { canonicalRegion: candidateRegion } : {}),
            ...(nextAreaEdit !== undefined ? { areaEdit: nextAreaEdit } : {}),
            ...(candidateOrigin !== undefined ? { areaOrigin: candidateOrigin } : {}),
          } : {}),
          assets: nextAssets,
        };
        steps = []; selected = 0; kept = false;
      }
      const baseline = original.assets.find(asset => asset.role === 'source')!;
      // The saved plan can replay against the bound original. A stretched draft cannot be used as that native source.
      const source = continuingAfterKeep || replanFrame ? baseline
        : action.kind === 'retry' ? step?.source ?? retrySource ?? baseline : step ? carryPhotoShare(baseline, { ...baseline, ...fullPixels(step) }) : baseline;
      sharedAssignmentId = sharedAssignmentId ?? view.assignmentId;
      spentImage = sharedLedgerBacked ? view.imageCostMicros : spentImage + view.imageCostMicros;
      spentModel += view.modelCostMicros;
      // Stop before replacing the subscription so a late review cannot extend the frozen step or its costs.
      const leftOut = continuingAfterKeep || action.kind === 'retry' ? undefined : step?.owner.getSnapshot().goalCoverage;
      const abandonedReplay = !continuingAfterKeep && step?.owner.rejectReplayedProgram?.(step.candidate.id);
      unsubscribe();
      if (!active.freezeForFollowup?.()) active.stop();
      steps = steps.slice(0, selected);
      active = create(oneCall ? { oneCall: true } : undefined); active.setPace(currentPace); owners.add(active); passes += 1; request = nextRequest; retrySource = source; stoppedByKeep = false;
      unsubscribe = active.subscribe(record);
      const pass = active;
      const rawPermission = step?.mask ?? original.assets.find(asset => asset.role === 'mask') ?? null;
      const rawRegion = original.canonicalRegion;
      const rawRegionKey = step?.canonicalRegionKey ?? original.canonicalRegionKey ?? null;
      const keepPassArea = !coversWholePhoto(rawPermission, rawRegion)
        && Boolean(step?.areaEdit || original.areaEdit || rawRegionKey || rawRegion || rawPermission);
      const permission = keepPassArea ? rawPermission : null;
      const inheritedAreaOrigin: GeneralImageAreaOrigin = resolveGeneralImageAreaOrigin(step?.areaOrigin ?? original.areaOrigin);
      const assets = [...original.assets.filter(asset => asset.role !== 'mask').map(asset => asset.role === 'source' ? source : asset), ...(permission ? [permission] : [])];
      const { canonicalRegionKey: _k, canonicalRegion: _r, areaEdit: _ae, areaOrigin: _ao,
        approvedImageReferences: _referenceApprovals, ...passBase } = original;
      const passNativeSourceSize = keepPassArea && rawRegion
        ? passBase.nativeSourceSize
        : passBase.nativeSourceSize ?? (rawRegion ? { width: rawRegion.width, height: rawRegion.height } : undefined);
      const effectiveAssignmentAllowance = view.spendSnapshot?.allowanceMicros ?? original.maxImageCostMicros;
      await pass.start({
        ...passBase, ...(startedForMarkedArea(original) ? { startedFromMarkedArea: true as const } : {}),
        ...(passNativeSourceSize !== undefined ? { nativeSourceSize: passNativeSourceSize } : {}),
        ...(abandonedReplay ? { skipProgramMemory: true } : {}),
        ...(leftOut ? { earlierRequest: { declined: carryNotAddressed(leftOut.declined, words, []), notAddressed: carryNotAddressed(leftOut.notAddressed, words, []) } } : {}),
        candidateCount: 1,
        ...(sharedAssignmentId ? { assignmentId: sharedAssignmentId, assignmentAllowanceMicros: effectiveAssignmentAllowance } : {}),
        goal: nextRequest,
        lastTyped: lastTyped.read,
        assets,
        ...(keepPassArea ? { areaEdit: true, canonicalRegionKey: rawRegionKey, ...(rawRegion ? { canonicalRegion: rawRegion } : {}), areaOrigin: inheritedAreaOrigin } : {}),
        maxImageCostMicros: imageRemainder,
        maxModelCostMicros: modelRemainder,
      });
      if (disposed || ticket !== generation) return;
      if (sharedAssignmentId && pass.refreshSpendLedger) {
        sharedLedgerBacked = await pass.refreshSpendLedger().catch(() => false);
      }
      if (disposed || ticket !== generation) return;
      const next = pass.getSnapshot();
      if (next.phase === 'needs-input' && next.question !== null) notice = null;
      else if (next.phase === 'stopped') notice = null;
      else if (refusedFollowupRegionalRepair(next) || !next.candidates.some(item => item.hardChecks === 'passed')) failPass(pass, words, next);
    } catch { if (!disposed && ticket === generation) failPass(active, words, null); }
    finally { if (!disposed && ticket === generation) { pending = false; emit(); } }
  }
  async function prepareKept(): Promise<boolean> {
    if (!kept) return !disposed;
    if (!original || uncertain || invalidReceipt || pending || publishing || disposed) return false;
    if (frameRequiresFreshArea(keptFrameStep())) { notice = COPY.frameAreaMoved; emit(); return false; }
    pending = true; const ticket = ++generation; emit();
    try {
      const capture = await canvas.capture(new AbortController().signal, { selection: 'ignore' });
      if (disposed || ticket !== generation) return false;
      if (!matchesKeptCapture(capture)) { notice = COPY.closed; return false; }
      publicationBase = capture.asset; retake(capture); changedCounts = new WeakMap();
      original = {
        ...original, ...carriedMark(original, capture),
        binding: capture.binding,
        sourceKey: capture.sourceKey,
        ...(capture.canonicalRegionKey !== undefined ? { canonicalRegionKey: capture.canonicalRegionKey } : {}),
        ...(capture.canonicalRegion !== undefined ? { canonicalRegion: capture.canonicalRegion } : {}),
        ...(capture.areaOrigin !== undefined ? { areaOrigin: capture.areaOrigin } : {}),
      };
      kept = false; notice = null; return true;
    } catch { if (!disposed && ticket === generation) notice = COPY.closed; return false; }
    finally { if (!disposed && ticket === generation) { pending = false; emit(); } }
  }
  function isNative(step: Step | null | undefined): boolean {
    return Boolean(step?.candidate.upscale || step?.candidate.frame || step?.candidate.composition || step?.candidate.nativeAdjustmentStep);
  }
  function isStrengthLocked(step: Step | null | undefined): boolean {
    return isNative(step) || hasCompositeProductPreview(step?.pixels);
  }
  function fullPixels(step: Step): GeneralImagePixels {
    if (hasCompositeProductPreview(step.pixels)) return step.pixels;
    if (step.full) return step.full;
    step.full = original ? blendGeneralImageResult(original.assets.find(asset => asset.role === 'source')!, step.candidate.pixels, step.strength) ?? step.candidate.pixels : step.candidate.pixels;
    return step.full;
  }
  async function setStrength(value: number) {
    const step = chosen();
    if (!step || disposed || strengthChanging || pending || publishing || !Number.isFinite(value) || value < 0 || value > 1) return;
    const owner = active;
    if (hasCompositeProductPreview(step.pixels)) { notice = COPY.native; emit(); return; }
    if (!kept && canSteerStrength(step) && owner.steerLayerProgram) {
      strengthChanging = true;
      notice = null;
      emit();
      try { await owner.steerLayerProgram({ kind: 'program-strength', factor: value }); }
      catch { if (!disposed && owner === active) notice = COPY.nativeUnavailable; }
      finally { strengthChanging = false; if (!disposed && owner === active) emit(); }
      return;
    }
    if (isNative(step) || (!kept && step.candidate.layerProgram)) { notice = COPY.native; emit(); return; }
    if (kept && !await prepareKept()) return;
    applyStrength(value);
  }
  function applyStrength(value: number) {
    const step = chosen();
    if (!step || uncertain || invalidReceipt || kept || pending || publishing || !original || !Number.isFinite(value) || value < 0 || value > 1) return;
    if (step.candidate.composition || step.candidate.nativeAdjustmentStep || hasCompositeProductPreview(step.pixels)) { notice = COPY.native; emit(); return; }
    const pixels = blendGeneralImageResult(original.assets.find(asset => asset.role === 'source')!, step.candidate.pixels, value);
    if (!pixels) return;
    notice = value === 1 && step.strength === 1 ? COPY.full : null;
    if (value !== step.strength) step.owner.rejectReplayedProgram?.(step.candidate.id);
    step.strength = value; step.pixels = pixels; step.full = pixels; emit();
  }
  const controller: GeneralImageTaskController = {
    getSnapshot: snapshot, subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    async start(input) {
      lastTyped.type(input.goal);
      if (disposed || uncertain || invalidReceipt || pending || publishing) return;
      // A picture of the photo as it was before an edit could not be kept any more.
      const drafts = input.directPicture && !kept && !sourceChanged && samePhoto(original?.binding, input.binding) ? steps.filter(isPictureDraft) : [];
      clear(drafts); active = create(); active.setPace(currentPace); owners.add(active); unsubscribe = active.subscribe(record);
      original = input; publicationBase = input.assets.find(asset => asset.role === 'source') ?? null; request = input.goal; spentImage = 0; spentModel = 0; passes = 1;
      const pass = active;
      await pass.start({ ...input, lastTyped: lastTyped.read });
      if (drafts.length > 0 && !disposed && active === pass && steps.at(-1)?.owner !== pass) { missed = pass; emit(); }
    },
    async keep(review): Promise<GeneralImagePublication> {
      const selectedStep = chosen();
      const step = selectedStep ?? (selected === 0 && steps[0] && original ? { ...steps[0], compositeKeep: undefined, candidate: { ...steps[0].candidate, composition: undefined, nativeAdjustmentStep: undefined, stagedCompositionId: undefined }, pixels: original.assets.find(asset => asset.role === 'source')!, full: original.assets.find(asset => asset.role === 'source')!, strength: 0 } : null);
      const activeView = active.getSnapshot();
      if (uncertain) return { status: 'uncertain' };
      if (publishing) return { status: 'running' };
      if (kept) return { status: 'already-kept' };
      if (sourceChanged) return { status: 'stale' };
      if (disposed || invalidReceipt || pending || strengthChanging || !step || !original?.binding || step.candidate.hardChecks !== 'passed' || (activeView.imageVariantsPending && !activeView.humanCandidates)) return { status: 'invalid' };
      if (selectedStep && stepKeepCheck(selectedStep, activeView) !== undefined) return { status: 'invalid' };
      if (keepViaOwner(step, activeView)) {
        publishing = true; const ticket = ++generation; emit();
        try {
          // Another picture that waits is no run to stop: should this Keep be refused, it is still there.
          if (step.owner !== active && (!isPictureDraft(step) || WORKING.has(activeView.phase))) active.stop();
          const retainedKeep = retainedKeepFor(step, step.owner.getSnapshot());
          if (!retainedKeep) {
            if (step.owner.getSnapshot().selectedCandidateId !== step.candidate.id) step.owner.selectCandidate(step.candidate.id);
            const ownerView = step.owner.getSnapshot();
            if (ownerView.selectedKeepCheck !== undefined || ownerView.selectedCandidateId !== step.candidate.id
              || !ownerView.candidates.some(candidate => candidate.id === step.candidate.id && candidate.pixels === step.candidate.pixels)) {
              return { status: 'invalid' };
            }
          }
          const rawResult = await (retainedKeep ? retainedKeep(review) : step.owner.keep(review));
          const result = rawResult.status === 'failed' && step.owner.getSnapshot().error === 'Publication failed.'
            ? ({ status: 'uncertain' } as const)
            : rawResult;
          if (result.status === 'uncertain') { uncertain = true; notice = COPY.uncertain; }
          if (!disposed && ticket === generation) {
            if (result.status === 'published') { kept = true; sinceKeep = true; everKept = true; keptSourceKey = result.sourceKey; keptPixels = step.candidate.pixels; notice = COPY.kept; }
            if (result.status === 'stale') { sourceChanged = true; notice = COPY.closed; }
          }
          return result;
        } catch {
          uncertain = true; notice = COPY.uncertain;
          return { status: 'uncertain' };
        } finally { publishing = false; if (!disposed && ticket === generation) emit(); }
      }
      if (hasCompositeProductPreview(step.pixels)) return { status: 'invalid' };
      const stepGate = step.owner.followupCandidateGate?.(step.candidate, 'keep');
      if (stepGate && stepGate !== 'pass' && !(review === 'human' && (stepGate === 'hold-people-unchecked' || stepGate === 'hold-paid-doubt'))) return { status: 'invalid' };
      const baseline = publicationBase;
      const output = fullPixels(step);
      if (!baseline || !countGeneralImageChangedPixels(baseline, output)) return { status: 'invalid' };
      publishing = true; publishAbort = new AbortController(); const ticket = ++generation; emit();
      try {
        stoppedByKeep = true; unsubscribe(); active.stop(); unsubscribe = active.subscribe(record);
        const overlay = deriveGeneralImageOverlay(baseline, output);
        const stepAreaEdit = Boolean(step.areaEdit || step.canonicalRegionKey || step.mask || original.areaEdit || original.canonicalRegionKey);
        const chainSteps = selected > 0 ? steps.slice(0, selected) : [];
        const chainHasImageModelLineage = chainSteps.some(
          entry => entry.isPaidImageCandidate || entry.isGenerativeDerived || entry.candidate.editScope !== undefined,
        );
        const directWholePhotoClick: GeneralImageWholePhotoFlag | null = extractGeneralImageWholePhotoFlag(step.candidate.editScope)
          ?? (isGeneralImageWholePhotoFlag(activeView.wholePhotoAuthorized) ? activeView.wholePhotoAuthorized : null)
          ?? (!step.isPaidImageCandidate
            ? [...chainSteps]
                .reverse()
                .map(entry => extractGeneralImageWholePhotoFlag(entry.candidate.editScope))
                .find((flag): flag is GeneralImageWholePhotoFlag => flag !== null) ?? null
            : null);
        const localProgramKeep = !stepAreaEdit && directWholePhotoClick === null && !chainHasImageModelLineage
          ? step.owner.followupLocalProgramKeep?.(step.candidate.id, {
              hasEffectiveMask: stepAreaEdit,
              isGenerativeDerived: chainHasImageModelLineage,
            }) ?? null
          : null;
        const result = await canvas.publish({
          binding: original.binding,
          pixels: overlay ?? output,
          form: overlay ? 'overlay' : 'replacement',
          name: request,
          ...([...chainSteps, step].some(entry => hasAiMadePixels(entry.candidate.pixels)) ? { aiMade: true as const } : {}),
          ...(stepAreaEdit
            ? { areaEdit: true, canonicalRegionKey: step.canonicalRegionKey ?? original.canonicalRegionKey ?? null }
            : directWholePhotoClick !== null
              ? { wholePhotoScope: directWholePhotoClick }
              : localProgramKeep !== null
                ? { wholePhotoScope: localProgramKeep.scope, localProgramKeep: localProgramKeep.conditions }
                : {}),
          signal: publishAbort.signal,
        });
        if (!disposed && ticket === generation && result.status === 'published') { kept = true; sinceKeep = true; everKept = true; keptSourceKey = result.sourceKey; keptPixels = output; notice = COPY.kept; }
        if (!disposed && ticket === generation && result.status === 'invalid' && result.reason) { notice = result.reason; }
        if (result.status === 'uncertain') { uncertain = true; notice = COPY.uncertain; }
        if (result.status === 'stale') { sourceChanged = true; notice = COPY.closed; }
        return result;
      } catch {
        uncertain = true; notice = COPY.uncertain;
        return { status: 'uncertain' };
      } finally { publishing = false; publishAbort = null; if (!disposed && ticket === generation) emit(); }
    },
    async authorizeWholePhoto() {
      const pass = active;
      if (disposed || !pass.authorizeWholePhoto) return;
      notice = null;
      passPriorServiceFailure = pass.getSnapshot().imageServiceFailure ?? null;
      const ticket = ++generation;
      emit();
      try {
        await pass.authorizeWholePhoto();
        if (disposed || ticket !== generation || pass !== active) return;
        const next = pass.getSnapshot();
        if (next.phase !== 'needs-input' && next.phase !== 'stopped' && !next.candidates.some(item => item.hardChecks === 'passed')) {
          failPass(pass, '', next);
        }
      } catch {
        if (!disposed && ticket === generation && pass === active) failPass(pass, '', null);
      } finally {
        if (!disposed && ticket === generation && pass === active) emit();
      }
    },
    steerLayerProgram: edit => active.steerLayerProgram?.(edit) ?? Promise.resolve(false),
    repairLayerProgramDoubt: doubt => active.repairLayerProgramDoubt?.(doubt) ?? Promise.resolve(),
    clearUnconfirmedHold: (reservationId, assignmentId) => active.clearUnconfirmedHold?.(reservationId, assignmentId) ?? Promise.resolve(false),
    setAssignmentAllowance: allowanceMicros => active.setAssignmentAllowance?.(allowanceMicros) ?? Promise.resolve(false),
    resetUnreadableSpendLedger: () => active.resetUnreadableSpendLedger?.() ?? Promise.resolve(false),
    refreshSpendLedger: assignmentId => active.refreshSpendLedger?.(assignmentId) ?? Promise.resolve(false),
    answer: async (text, references, area, grounding) => {
      const owner = active;
      const before = owner.getSnapshot().intentRevision;
      const completion = grounding ? owner.answer(text, references, area, grounding)
        : area ? owner.answer(text, references, area) : owner.answer(text, references);
      if (area) await completion;
      if (!disposed && owner === active && original && owner.getSnapshot().intentRevision !== before) {
        if (area) {
          const { capture } = area;
          original = { ...original, binding: capture.binding, sourceKey: capture.sourceKey,
            assets: [capture.asset, capture.selectionMask!, ...original.assets.filter(asset => asset.role === 'reference'), ...(references ?? [])],
            areaEdit: true, areaOrigin: 'person', canonicalRegion: capture.canonicalRegion, canonicalRegionKey: capture.canonicalRegionKey,
            nativeSourceSize: undefined };
          publicationBase = capture.asset;
          retake(capture);
          changedCounts = new WeakMap();
          steps = [];
          selected = 0;
          record();
        } else if (references?.length) original = { ...original, assets: [...original.assets, ...references] };
      }
      return completion;
    }, correct: text => { lastTyped.type(text); return active.correct(text); },
    steer: text => { lastTyped.steer(text); return active.steer(text); },
    withdrawDirection: () => { lastTyped.withdraw(); active.withdrawDirection(); },
    hold: () => active.hold(), resume: () => active.resume(), setPace: pace => { currentPace = pace; active.setPace(pace); },
    selectCandidate: id => {
      const draft = steps.findIndex(step => step.candidate.id === id && isPictureDraft(step));
      if (draft < 0) { active.selectCandidate(id); return; }
      if (kept || publishing || uncertain || selected === draft + 1) return;
      selected = draft + 1; notice = null; emit();
    },
    openLocalAlternatives: async id => {
      if (!disposed && !pending && !publishing && chosen()?.owner === active && snapshot().selectedCandidateId === id) {
        await active.openLocalAlternatives?.(id);
      }
    },
    proceed: () => active.proceed(),
    async continueAssignment(text) {
      if (text) lastTyped.type(text);
      if (disposed || sourceChanged || uncertain || invalidReceipt || pending || publishing) return;
      const view = active.getSnapshot();
      if (view.canContinue && ['published', 'stopped', 'expired'].includes(view.phase)) {
        if (keptRequestTaken(text)) return;
        steps = []; selected = 0; kept = false; stoppedByKeep = false; notice = null; passes += 1;
        await active.continueAssignment(text);
        const nextSource = active.getSnapshot().source;
        if (nextSource && original) {
          publicationBase = nextSource;
          retake(newestCapture());
          changedCounts = new WeakMap();
          original = { ...original, assets: original.assets.map(asset => asset.role === 'source' ? nextSource : asset) };
        }
        emit();
        return;
      }
      if (text) await send(text);
    },
    stop: () => active.stop(),
    prewarmPhoto: (source, signal) => active.prewarmPhoto?.(source, signal) ?? Promise.resolve(false),
    methodEvidence: (id, digest) => active.methodEvidence?.(id, digest) ?? null,
    inspectMethod: (id, digest) => active.inspectMethod?.(id, digest) ?? null,
    exportMethod: (id, digest) => active.exportMethod?.(id, digest) ?? Promise.resolve(null),
    dispose() { if (disposed) return; disposed = true; clear(); active = create(); active.dispose(); listeners.clear(); },
  };
  sessions.set(controller, { snapshot: () => ({ count: steps.length, selected, strength: strengthOf(chosen()), strengthAvailable: !hasCompositeProductPreview(chosen()?.pixels)
    && ((!kept && canSteerStrength(chosen())) || (!isNative(chosen()) && (kept || !chosen()?.candidate.layerProgram))), busy: pending || publishing || strengthChanging || uncertain || invalidReceipt, notice: noticeNow(), goal: chosen()?.request ?? original?.goal ?? '', remainingModelCostMicros: Math.max(0, (original?.maxModelCostMicros ?? 0) - spentModel - active.getSnapshot().modelCostMicros), remainingImageCostMicros: Math.max(0, (original?.maxImageCostMicros ?? 0) - (sharedLedgerBacked ? 0 : spentImage) - active.getSnapshot().imageCostMicros), imageRouteAvailable: !disposed && active.imageRouteAvailable?.() === true, failureCause: notice === COPY.unsupported ? failureCause : notice === FOLLOWUP_LIMIT_COPY.passes || notice === FOLLOWUP_LIMIT_COPY.spending ? 'limit' : null }), capture: newestCapture, pixels: () => { const step = chosen(); return step ? fullPixels(step) : original?.assets.find(asset => asset.role === 'source') ?? null; }, send, strength: setStrength,
    select(index) { if (uncertain || invalidReceipt || pending || publishing || !Number.isInteger(index) || index < 0 || index > steps.length) return;
      if (kept && isStrengthLocked(steps[index - 1])) { notice = COPY.nativeUnavailable; emit(); return; }
      void prepareKept().then(ready => { if (ready) { selected = index; notice = null; emit(); } });
    },
    discard() {
      const step = chosen();
      if (!kept && step) step.owner.rejectReplayedProgram?.(step.candidate.id);
      controller.dispose();
    },
    onKeptRequest(take) { takeKeptRequest = take; },
  });
  return controller;
}
