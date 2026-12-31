import { useState, useSyncExternalStore, type RefObject } from 'react';
import { useAutomationJobCoordinator } from '@/automationRuntime/automationJobCoordinatorStore';
import type { MethodSampleProof } from '@/lib/automation/generalImage/methodSampleProof';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { requireCurrentProjectLook } from '@/lib/automation/project/jobs/projectMethodPlan';
import { readValidPhotoPreps } from '@/lib/library/projectPhotoPrepStore';
import type { LibraryProject } from '@/lib/library/types';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { objectModelAllowed, subscribeObjectModelChoice } from '@/lib/segmentation/objectModelChoice';
import { projectMethodRunSubmission, startProjectMethodRun } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { noteLookApplied, noteRunWithoutObjectModel, objectModelNotNow, setObjectModelNotNow, subscribeObjectModelNotNow } from '@/ui/projects/away/objectModelNotNow';
import { savedLookDeleted } from '@/ui/projects/project-methods-lazy/projectMethodSavedLooks';
import { PROJECT_METHODS_COPY as COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { orderLookPhotos } from './orderLookPhotos';
import { methodSize, readSource, type ProjectLookSaved, type SizeScopeChoice } from './useProjectLookAuthoring';
import { bindPersonStartedRun } from '@/ui/projects/useRememberedChoices';
import { isProjectShopReadyRunning, SHOP_READY_RUNNING_REFUSAL } from '@/ui/projects/shop-ready-lazy/shopReadyRunState';

// Apply for one project: the saved Look a run is about to use, and the one function that starts that run. Lifted out
// of ProjectLooksDialog unchanged so the project page can start the same run with no dialog mounted. The host
// owns which photos the run covers and what happens after the run is submitted.
export type ProjectLookRunSizeChoice = { readonly photoIds: readonly string[]; readonly choice: NonNullable<SizeScopeChoice> };

export interface ProjectLookRunTarget {
  version: GeneralImageMethodVersion;
  proof: MethodSampleProof;
  newPhotoIds?: readonly string[];
  retryPhotoId?: string;
  undoneOperationId?: string;
  stale?: boolean;
  browserOnly?: true;
  offlineOnly?: true;
  sourceProjectName?: string;
  markLearningDocumentIds?: readonly string[];
  provedWithLearnedMarks?: true;
  sizeChoice?: ProjectLookRunSizeChoice;
}

/** The run target for a Look that was just saved. `reproofNewPhotoIds` is the dialog's new-photo scope, used by a re-proof only. */
export function savedLookRunTarget(saved: ProjectLookSaved, reproofNewPhotoIds?: readonly string[]): ProjectLookRunTarget {
  return { version: saved.version, proof: saved.proof, ...(saved.sourceProjectName ? { sourceProjectName: saved.sourceProjectName } : {}), ...(saved.reproof
    ? { browserOnly: true, newPhotoIds: reproofNewPhotoIds } : {}),
    ...(saved.sizeChoice ? { sizeChoice: saved.sizeChoice } : {}),
    ...(saved.proofMarkScope?.markLearningDocumentIds?.length ? { markLearningDocumentIds: saved.proofMarkScope.markLearningDocumentIds } : {}),
    ...(saved.proofMarkScope?.provedWithLearnedMarks ? { provedWithLearnedMarks: true } : {}) };
}

export interface ProjectLookApplyScope {
  /** The host was opened on a fixed set of photos: the run stays on this device. */
  readonly fixedScope: boolean;
  /** The run covers photos the Look has not been applied to yet (new or waiting). */
  readonly applyingUncoveredPhotos: boolean;
  /** A reason this one-photo retry cannot start, shown instead of starting. */
  readonly retryMessage?: () => string | null;
  /** Called once every check has passed, just before the photos are read. */
  readonly onSubmitting?: () => void;
}

export interface ProjectLookApplyHost {
  readonly project: LibraryProject;
  /** False once the host has gone away; nothing is set after that. */
  readonly live: RefObject<boolean>;
  readonly setMessage: (message: string | null) => void;
}

export function useProjectLookApply({ project, live, setMessage }: ProjectLookApplyHost) {
  // The suggested-look card is a small lazy chunk and the coordinator is published by the much larger lazy automation
  // root, so the card can mount first. The hook throws then, and a seat with no Close hands that to the application
  // boundary. Both hooks it uses have already run when it throws, so catching keeps the hook order and the card still
  // re-renders when the coordinator is published. Applying before that refuses instead of taking the page down.
  let coordinator = null as ReturnType<typeof useAutomationJobCoordinator> | null;
  // eslint-disable-next-line react-hooks/rules-of-hooks -- the hook calls every hook it uses before it throws, so the order never changes
  try { coordinator = useAutomationJobCoordinator(); } catch { /* not published yet */ }
  const [runTarget, setRunTarget] = useState<ProjectLookRunTarget | null>(null);
  // Kept with the target it was asked for, so choosing another look or leaving the step drops the question with it.
  const [modelAskedFor, setModelAskedFor] = useState<ProjectLookRunTarget | null>(null);
  const [notNowFor, setNotNowFor] = useState<ProjectLookRunTarget | null>(null);
  const notNow = useSyncExternalStore(subscribeObjectModelNotNow, () => objectModelNotNow(project.id), () => false);
  // A yes given since (another line on the page, another tab) makes the next Apply use the model again.
  const allowed = useSyncExternalStore(subscribeObjectModelChoice, objectModelAllowed, () => false);
  /**
   * Starts the run of `target` on `ids`. Resolves with the run-start outcome, or null when nothing was started
   * (the Look went stale, the retry is refused, or a start is already reading photos).
   */
  const applyLook = async (target: ProjectLookRunTarget, ids: readonly string[], scope: ProjectLookApplyScope) => {
    if (!ids.length) return null;
    if (isProjectShopReadyRunning(project.id)) { setMessage(SHOP_READY_RUNNING_REFUSAL); return null; }
    if (!coordinator) { setMessage(COPY.runFailed); return null; }
    try {
      await requireCurrentProjectLook(target.version);
    } catch (error) {
      if (error instanceof Error && error.message === COPY.staleLook) setRunTarget({ ...target, stale: true });
      else setMessage(COPY.runFailed);
      return null;
    }
    if (await savedLookDeleted(project.id, target.version.methodId)) {
      if (live.current) setMessage(COPY.lookDeleted);
      return null;
    }
    if (!live.current) return null;
    // A run never starts the look model's 176 MB download itself. The first run of a look that needs the model asks,
    // and the host shows the question with its Download button. Either answer then calls this again: the person has
    // already pressed Apply. After Not Now the run goes on without the model: its
    // worker has no yes and refuses the download, and a photo that needed the model is held for a check. A run whose
    // every photo the plain-background step answers never reaches the model, so there is nothing to ask.
    const model = await import('@/ui/projects/away/objectModelAsk');
    const mayNeedModel = await model.lookNeedsObjectModel(target.version.definition) && !(await model.objectModelReady());
    const withoutModel = mayNeedModel && !target.markLearningDocumentIds?.length && !target.provedWithLearnedMarks
      ? !(await import('@/ui/projects/away/plainPhotoCheck').then(check => check.lookRunsWithoutObjectModel(project, target.version, ids)).catch(() => false))
      : mayNeedModel;
    if (withoutModel && !objectModelNotNow(project.id)) {
      if (live.current) { setMessage(null); setModelAskedFor(target); }
      return null;
    }
    if (!live.current) return null;
    if (isProjectShopReadyRunning(project.id)) { setMessage(SHOP_READY_RUNNING_REFUSAL); return null; }
    const retryMessage = scope.retryMessage?.() ?? null;
    if (retryMessage) { setMessage(retryMessage); return null; }
    setMessage(null);
    const offlineOnly = scope.fixedScope || target.offlineOnly ? true : undefined;
    const browserOnly = offlineOnly || scope.applyingUncoveredPhotos || target.version.provenance.model === 'on-device' ? true : target.browserOnly;
    noteLookApplied(project.id);
    scope.onSubmitting?.();
    return startProjectMethodRun(project.id, ids.length, async (progress, signal) => {
      const ordered = await orderLookPhotos(project.documents, ids, methodSize(target.version));
      const { submission, unreadable } = await projectMethodRunSubmission(project, target.version, target.proof, ordered, readSource, progress,
        {
          browserOnly,
          offlineOnly,
          reviewDrafts: true,
          ...(target.markLearningDocumentIds?.length ? { markLearningDocumentIds: target.markLearningDocumentIds } : {}),
          ...(target.provedWithLearnedMarks ? { provedWithLearnedMarks: true } : {}),
        }, signal, readValidPhotoPreps, ensureReadPermission);
      signal.throwIfAborted();
      if (await savedLookDeleted(project.id, target.version.methodId)) throw new Error(COPY.lookDeleted);
      const result = await coordinator.submitProjectMethod(submission);
      if (result.status === 'conflict') throw new Error('conflict');
      if (mayNeedModel) noteRunWithoutObjectModel(project.id, result.job.id, !withoutModel);
      // A run the person started here, on this device, may use their remembered choices; any other run binds none.
      await bindPersonStartedRun(project, result.job.id, browserOnly === true);
      return { jobId: result.job.id, unreadable };
    });
  };
  return {
    runTarget, setRunTarget, applyLook,
    /** The last Apply of this target started nothing because the look model is not here: draw `ObjectModelAsk`. */
    asksForModel: modelAskedFor !== null && modelAskedFor === runTarget,
    dismissModelAsk: () => setModelAskedFor(null),
    /** The person's Not Now to that question: until they leave the project page, Apply runs without the model. */
    applyWithoutModel: () => {
      setObjectModelNotNow(project.id, true);
      setNotNowFor(runTarget);
      setModelAskedFor(null);
    },
    /** Not Now was just pressed for this target: say what Apply does now (`OBJECT_MODEL_ASK_COPY.applyWithout`). */
    appliesWithoutModel: notNow && !allowed && notNowFor !== null && notNowFor === runTarget,
  };
}
