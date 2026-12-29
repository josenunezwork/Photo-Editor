import { PhotoArches } from '@/ui/primitives/PhotoArches';
import { WaitRows } from '@/ui/primitives/Waiting';
import type { ExportReviewedSelection } from './projectMethodGroupDecisions';
import { lazy, Suspense, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Check } from 'lucide-react';
import { ProjectRoleMethods } from './ProjectRoleMethods';
import { programMemoryStorageKeyForProject } from '@/lib/automation/generalImage/programMemoryStorage';
import { PROJECT_ROLE_METHOD_COPY as ROLE_COPY } from './projectRoleMethodCopy';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { gridArrowIndex } from '@/ui/projects/projectGridViewState';
import { BRAND_MARK_RULES } from '@/lib/automation/generalImage/methodBrandMarks';
import {
  buildCapabilitySetRasters,
  openMethodCapabilitySessions,
  resolveBrowserCapabilitySandboxFactory,
} from '@/lib/automation/generalImage/methodCapabilitySessions';
import { isMethodCapabilityBindingEnabled } from '@/lib/automation/generalImage/methodRecipeTypes';
import type { GeneralImageMethodCapabilityBinding } from '@/lib/automation/generalImage/methodRecipeTypes';
import { methodSampleSelectionView } from '@/lib/automation/generalImage/methodSampleSelection';
import type { MethodSampleProof } from '@/lib/automation/generalImage/methodSampleProof';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { projectMethodArrivalPhotoIds, projectMethodJobs, projectMethodPhotos } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { projectPhotoExceedsEditableLimit } from '@/lib/library/projectSnapshotHostLimits';
import { readProjectMethodKeptPhotoIds } from '@/lib/automation/project/jobs/projectMethodKeptReads';
import { savedLookOnlyRenamed } from '@/lib/automation/project/jobs/projectMethodKeep';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { readProjectMethodPlan } from '@/lib/automation/project/jobs/projectMethodPlan';
import { selectProjectReviewPhotos } from '@/lib/library/projectPhotoSelection';
import { isTransparentLookBackground } from '@/lib/library/transparentLookBackground';
import { subscribeLibraryChanges } from '@/lib/library/libraryNotifications';
import type { Size } from '@/lib/marketplace/types';
import type { LibraryProject } from '@/lib/library/types';
import { saveTextFile } from '@/lib/export/exportFormats';
import { useAutomationJobCoordinator } from '@/automationRuntime/automationJobCoordinatorStore';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ChevronLeft, Play, SwatchBook, X } from 'lucide-react';
import { Trash2 } from '@/ui/icons/startupIcons';
import { Dialog } from '@/ui/primitives/Dialog';
import { CONFIRM_CANCEL_BUTTON_CLASS, CONFIRM_DANGER_BUTTON_CLASS } from '@/ui/primitives/ConfirmDialog';
import { DRAFT_ACTIVE_ATTRIBUTE } from '@/ui/primitives/draftInput';
import { RadioGroup } from '@/ui/primitives/RadioGroup';
import { PROJECT_CARD_COPY } from '@/ui/projects/projectCardCopy';
import { PROJECT_METHODS_LAUNCH, rememberClosedProjectMethodRun, rememberProjectMethodReturn, takeProjectMethodReturn, type ProjectMethodNewPhotoScope, type ProjectMethodReviewSection, type ProjectStartLook } from '@/ui/projects/projectMethodsRequest';
import { resolveProjectWaitingReview } from '@/ui/projects/projectWaitingModel';
import { useProjectMethodCoverage } from '@/ui/projects/useProjectMethodCoverage';
import type { ProjectMethodFixKind } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { consumeProjectMethodRunStart, deleteProjectMethodVersion, projectMethodRunStart, readSavedProjectMethods, stopProjectMethodRunIntake, subscribeProjectMethodRunStarts, successorProjectMethod, type SavedProjectMethod } from './projectMethodFlow';
import { handBuiltSettingsOf, newProjectMethodVersion, withPersonSizeChoice, type HandBuiltMethodSettings } from './projectMethodHandBuilt';
import { FIELD_CLASS, TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import {
  removeApprovedMarginMarkFromLook,
  removeCapabilityFromLook,
  saveToggledCapabilityToLook,
} from './projectMethodReviewResolve';
import { ProjectMethodCapabilitySteps } from './ProjectMethodCapabilitySteps';
import { editableLookSettings, ProjectMethodRequest, projectMethodSettingsSummary } from './ProjectMethodRequest';
import { ProjectMethodLiveStage } from './ProjectMethodLiveStage';
import { ProjectMethodDetectedMarks } from './ProjectMethodLogoControl';
import { clearLastProjectMethodRun, ProjectMethodRecoveredReceipt, readLastProjectMethodRun, type LastProjectMethodRun } from './ProjectMethodRecoveredReceipt';
import { readConfirmedProjectMethodSource } from './projectMethodAuthoringPreviews';
import { browserProjectMethodSubjectEvidence } from './projectMethodBrowserSubject';
import { prepareProjectLookReproof } from './projectMethodReproof';
import { ProjectMethodBackupLooksBar } from './ProjectMethodBackupLooksBar';
import { ProjectMethodBrandKitBar } from './ProjectMethodBrandKitBar';
import { hasOtherProjectMethods, importOtherProjectLook, openProjectLookFile, projectLookFileName, readOtherProjectMethods, readProjectStartLook, serializeProjectLookFile, type ImportedProjectLook, type OtherProjectSavedLook } from './projectMethodShare';
import { LooksFromOtherProjects } from './LooksFromOtherProjects';
import { ProjectMethodImportedBanner, ProjectMethodOtherProjectsView } from './ProjectMethodShareList';
import { ProjectMethodSampleCard, type ProjectMethodSampleMaskInspector } from './ProjectMethodProof';
import { LookResultsReview } from './LookResultsReview';
import { LookChangeLine } from '@/ui/projects/look-versions/LookChangeLine';
import { keptHandEditedAmong, keptToRedo, keptToRedoAmong, readApplyKeptSnapshot, readLookKeptPhotos, readLookKeptPublications, readLookVersionUse, type ApplyKeptSnapshot, type LookVersionUse } from '@/ui/projects/look-versions/lookVersionUse';
import { DELETE_LOOK_COPY, LOOK_VERSION_FACTS, lookVersionDeleteText } from '@/ui/projects/look-versions/lookVersionCopy';
import { DeleteLookDialog } from '@/ui/projects/look-versions/DeleteLookDialog';
import { readDeletedLooks } from '@/ui/projects/look-versions/lookTrash';
import { DeletedLooks } from '@/ui/projects/look-versions/DeletedLooks';
import { UnreadableLooks } from '@/ui/projects/look-versions/UnreadableLooks';
import type { ProjectMethodNeedCheckGroup } from './projectMethodNeedCheckModel';

const LazyProjectMethodTeachStep = __AGENTIC_PROVIDERS__
  ? lazy(() => import('./ProjectMethodTeachStep'))
  : null;
import { ProjectMethodMixedSizesPrompt, ProjectMethodUncoveredSizeGroups } from './ProjectMethodSizeGroups';
import { projectMethodRepeatEditorState, projectMethodSourceHasUnsavedEdit } from './projectMethodKeepHost';
import { matchingProjectMethodSizeGroup, muchSmallerProjectMethodPhotos, representativeProjectMethodSize, sameProjectMethodSize, smallerProjectMethodPhotos, type ProjectMethodSizeGroup } from './projectMethodSizing';
import { PROJECT_METHOD_EDIT_COPY as EDIT_COPY } from './projectMethodEditCopy';
import { filterSampleOptionsByTitle } from './projectMethodSampleFilter';
import { PROJECT_METHOD_SAMPLE_FILTER_COPY as FIND_COPY } from './projectMethodSampleFilterCopy';
import { ProjectMethodMiddleName } from './ProjectMethodMiddleName';
import { PROJECT_METHODS_COPY as COPY, projectMethodReasonText } from './projectMethodsCopy';
import { ProjectMethodVersionQuotaNotice, useLookVersionSlotBlocked } from './ProjectMethodVersionQuotaNotice';
import { PROJECT_METHOD_STEP_TRAIL_COPY as TRAIL_COPY } from './projectMethodStepTrailCopy';
import { sampleReadinessText, sharedSampleReason } from './projectMethodSampleNotes';
import { affectedRunIds, defaultRunScope } from './projectMethodAffectedScope';
import { PROJECT_METHODS_RUN_SCOPE_COPY as SCOPE_COPY } from './projectMethodsRunScopeCopy';
import { PROJECT_METHOD_TEACH_STEP_COPY as TEACH_COPY } from './projectMethodTeachStepCopy';
import { lookKeptCounts } from './lookKeptCounts';
import { ProjectMethodProofSheetDialog } from './ProjectMethodProofSheetDialog';
import { PROJECT_METHOD_PROOF_SHEET_COPY as PROOF_SHEET_COPY } from './projectMethodProofSheetCopy';
import { LookResultsReviewMenu, type LookResultsReviewMenuItem } from './ProjectMethodUndoAll';
import { BUTTON, GHOST, PRIMARY, SECTION, TINTED } from './projectMethodsStyles';
import { DANGER_GHOST } from '@/ui/projects/projectButtonStyles';
import { SavedLookThumbnail } from '@/ui/projects/SavedLookThumbnail';
import { ObjectModelAsk } from '@/ui/projects/away/ObjectModelAskLine';
import { useObjectModelAsk } from '@/ui/projects/away/objectModelAsk';
import { OBJECT_MODEL_ASK_COPY } from '@/ui/projects/away/objectModelAskCopy';
import { ObjectModelNeedLine } from '@/ui/projects/away/ObjectModelNeedLine';
import { PROJECT_METHOD_RUNNING_COPY as RUNNING_COPY } from './projectMethodRunningCopy';
import { savedLookRunTarget, useProjectLookApply } from '@/ui/projects/catalogue-flow/useProjectLookApply';
import type { ProjectLookProposalHandoff } from '@/ui/projects/catalogue-flow/useProjectLookAuthoring';
import type { LookSettingsHandBack } from '@/ui/projects/catalogue-flow/useCatalogueLookProposal';
import { methodSize, NEW_LOOK_SETTINGS, proofSampleFix, readSource, readSourceWithoutPrompt, sameHandSettings, sizeMixText, useProjectLookAuthoring, withAuthoredSettings, type ProjectLookSaved } from '@/ui/projects/catalogue-flow/useProjectLookAuthoring';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Props, limits and helpers — Dialog props, step trail, notices and run-scope types (authoring helpers live in catalogue-flow/useProjectLookAuthoring.ts).
//   2. Looks dialog — The Looks dialog: looks, samples, runs and review.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Props, limits and helpers ────────────────────────────────────────

export interface ProjectLooksDialogProps {
  readonly project: LibraryProject;
  readonly selectedIds: readonly string[];
  readonly actions: CanvasActions | null;
  readonly reviewJobId?: string | null;
  readonly repeatGoal?: string;
  /** With repeatGoal: the recipe-batch recorded automation Run Automation… chose, by id. */
  readonly recipeAutomationId?: string;
  readonly reviewSection?: ProjectMethodReviewSection;
  /** Review's Need a check opens on this photo's card. */
  readonly reviewPhotoId?: string;
  /** Review opens its results in Storefront Grid, Most Different First. */
  readonly reviewTogether?: boolean;
  readonly newPhotos?: ProjectMethodNewPhotoScope;
  readonly staleLookId?: string;
  readonly targetPhotoIds?: readonly string[];
  /** Opened from a Make These Consistent entry: titled by that name rather than the header's Looks. */
  readonly makeConsistent?: boolean;
  /** Change… on the project page's suggested look: open on the settings step with its samples, size and settings. */
  readonly lookProposal?: ProjectLookProposalHandoff;
  /** Try Look… on a project started from a template: open on its samples with that look's settings. */
  readonly startLook?: ProjectStartLook;
  /**
   * Called as the dialog closes without saving, only when the person changed a look setting the suggestion shows (size,
   * margin, background, shadow), so the suggestion can adopt that change. `marginSetByPerson` says whether the margin
   * is theirs or the dialog's own automatic one.
   */
  readonly onLookSettings?: (settings: LookSettingsHandBack) => void;
  readonly onLooksChanged?: () => void;
  /** The page's answers that settle each photo; Review counts kept photos by them. */
  readonly fixKinds?: ReadonlyMap<string, ProjectMethodFixKind>;
  readonly onOpenInAsk?: (documentRefId: string) => void;
  readonly onOpenInEditor?: (documentRefId: string, opener: HTMLButtonElement) => void;
  readonly onExportReviewed?: ExportReviewedSelection;
  readonly onExportKept?: (photoIds: readonly string[], lookName: string, hasTransparency: boolean) => void;
  readonly onSelectPhotos?: (photoIds: readonly string[]) => void;
  /** Records the reviewed run so a remounted project page reopens it. */
  readonly onReviewJob?: (jobId: string | null, nextTargetPhotoIds?: readonly string[] | null) => void;
  /**
   * The photos the person left out of a look on the project page: chosen under `lookId`, or before any look exists
   * (`lookId` null). A run of that look (any look, for a choice made before one existed) leaves them out of its
   * whole-project, new and waiting scopes and its label says so; `onLookUsed` then writes a choice made before the look
   * existed under the look it was used with, as the page's own suggested look does.
   */
  readonly leftAlone?: { readonly lookId: string | null; readonly ids: ReadonlySet<string>; readonly onLookUsed?: (lookId: string) => void };
  readonly onClose: () => void;
}
const NO_LEFT_ALONE: ReadonlySet<string> = new Set();
type View = 'list' | 'role' | 'other-projects' | 'samples' | 'request' | 'proof' | 'run' | 'review' | 'teach-step';

/**
 * Every step view shares one frame: the outline holds still while the step inside it changes (W2-1). The saved-looks
 * list is the one exception: it opens compact, sized by its rows, because a few rows in a full workspace sheet leave it
 * almost empty; the dialog grows to the full frame when a look is opened or tried. Short windows keep the dialog's
 * own 12 px margin (not 24 px) so Review's body keeps its height at 1280 × 720, where one full row of pairs and the
 * top of the next show by decision.
 */
const FRAME_SIZE_CLASS = 'w-[min(1120px,calc(100vw-32px))] h-[min(820px,calc(100vh-24px))]';
/** The Dialog body (its second child) fills the fixed frame, so the footer stays on the bottom edge and the body scrolls. */
const FRAME_BODY_FILL_CLASS = '[&>div:nth-child(2)]:flex-1 [overflow:clip]';
/**
 * The list's frame: narrower, sized by its content with no artificial floor so one row leaves no empty space.
 * Its body is `flex-auto` (grow, shrink, content basis) rather than `flex-1`: a zero basis in a column whose height
 * comes from its content would collapse the body to nothing. Many looks make the body scroll inside 70% of the window
 * height. `min(70vh,calc(100vh-24px))` rather than bare `70vh` also sorts after `DIALOG_SURFACE_BASE`'s
 * `max-h-[calc(100vh-24px)]` in Tailwind's utility order, so the 70% cap always wins.
 */
const LIST_FRAME_SIZE_CLASS = 'w-[min(720px,calc(100vw-32px))] max-h-[min(70vh,calc(100vh-24px))]';
const LIST_FRAME_BODY_FILL_CLASS = '[&>div:nth-child(2)]:flex-auto [overflow:clip]';
/** Review trims the body's vertical padding to 8 px; every pixel there is a pixel of photo. */
const FRAME_BODY_TIGHT_CLASS = '[&>div:nth-child(2)]:py-2';
/**
 * Short views centre one column instead of stretching a single row across the frame: Apply at 560 px; Saved Looks at
 * 720 px, so its header actions stay on one row and each look's full status line fits beside Apply… and More without
 * wrapping. Apply narrows everything but its step header, so the stepper keeps the full width its four captions need.
 */
const NARROW_COLUMN_CLASS: Partial<Record<View, string>> = { run: '[&>*:not([data-project-method-step-header])]:mx-auto [&>*:not([data-project-method-step-header])]:w-full [&>*:not([data-project-method-step-header])]:max-w-[560px]', list: 'mx-auto w-full max-w-[720px]' };
/** Where each authoring view sits on the Samples · Look · Check · Apply trail. */
const STEP_TRAIL_INDEX: Partial<Record<View, number>> = { samples: 0, request: 1, proof: 2, run: 3 };

/**
 * The step's lead element: a full-width, read-only stepper under the step title. Each step shows its number (a check
 * once done), its name and one line on what it does, so the steps still to come are visible before they start.
 */
function ProjectMethodStepTrail({ current }: { current: number }) {
  return <ol aria-label={COPY.stepTrailLabel} className="grid w-full basis-full grid-cols-4 gap-1 rounded-floating bg-control-fill p-1 ring-1 ring-inset ring-hairline" data-project-method-step-trail="true">
    {COPY.stepTrail.map((step, index) => {
      const state = index < current ? 'done' : index === current ? 'current' : 'upcoming';
      return <li aria-current={state === 'current' ? 'step' : undefined}
        className={`flex min-w-0 items-center gap-2.5 rounded px-3 py-2 ${state === 'current' ? 'bg-elevated shadow-sm ring-1 ring-inset ring-accent' : ''}`}
        data-project-method-step-state={state} key={step}>
        <span aria-hidden="true" className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[12px] font-semibold tabular-nums ${
          state === 'current' ? 'bg-action text-on-action' : state === 'done' ? 'bg-accent-surface text-accent' : 'bg-elevated text-secondary ring-1 ring-inset ring-hairline'}`}
          data-project-method-step-number={state === 'done' ? undefined : 'true'}>
          {state === 'done' ? <Check className="h-3.5 w-3.5" /> : index + 1}
        </span>
        <span className="grid min-w-0">
          <span className={`truncate text-[13px] ${state === 'upcoming' ? 'font-medium text-secondary' : 'font-semibold text-primary'}`} data-project-method-step-label="true">{step}</span>
          <span className="text-[11px] text-muted">{TRAIL_COPY.captions[index]}</span>
        </span>
        {state === 'done' ? <span className="sr-only">{` (${COPY.stepDone})`}</span> : null}
      </li>;
    })}
  </ol>;
}
/**
 * Sample grid columns that fill every row the same: 6 photos as two rows of 3, 8 as two rows of 4, 10 as two of 5.
 * Small sets keep tiles at most ~200 px so two rows and the stepper fit the fixed frame; larger sets use 5 columns
 * and scroll.
 */
function sampleGridClass(count: number): string {
  if (count === 4 || count === 8) return 'grid-cols-4';
  if (count === 5 || count >= 9) return 'grid-cols-5';
  return 'mx-auto w-full max-w-[624px] grid-cols-3';
}
type RunScope = 'affected' | 'new' | 'waiting' | 'size-choice' | 'group' | 'selection' | 'project';

function SmallerPhotosNotice({ photos, size, onSelect }: {
  readonly photos: readonly string[];
  readonly size: Size | undefined;
  readonly onSelect: (ids: readonly string[]) => void;
}) {
  return size && photos.length ? <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
    <p className="text-[12px] text-secondary">{COPY.smallerPhotos(photos.length, size.width, size.height)}</p>
    <button className={BUTTON} onClick={() => onSelect(photos)} type="button">{COPY.selectSmallerPhotos}</button>
  </div> : null;
}

function MuchSmallerResultNotice({ photos, size, onSelect }: {
  readonly photos: readonly LibraryProject['documents'][number][];
  readonly size: Size | undefined;
  readonly onSelect: (ids: readonly string[]) => void;
}) {
  const origin = representativeProjectMethodSize(photos);
  return size && origin && photos.length ? <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
    <p className="text-[12px] text-secondary">{COPY.smallerThanOriginalPhotos(photos.length, origin.width, origin.height, size.width, size.height)}</p>
    <button className={BUTTON} onClick={() => onSelect(photos.map(photo => photo.id))} type="button">{COPY.selectLargerPhotos}</button>
  </div> : null;
}

/** The arches beside a step's own count. The count next to them is the live text, so they add no second announcement. */
function StepProgressBar({ done, total, label }: { readonly done: number; readonly total: number; readonly label: string }) {
  return <div aria-label={label} aria-valuemax={total} aria-valuemin={0} aria-valuenow={done}
    className="flex items-center" data-project-method-step-progress="true" role="progressbar">
    <PhotoArches className="max-w-44" done={done} total={total} />
  </div>;
}

/** One row of the notes list on Choose Samples and Apply: a small dot, then the note. */
function SampleNote({ children, warn = false }: { readonly children: ReactNode; readonly warn?: boolean }) {
  return <li className="flex min-w-0 items-center gap-2 text-[12px] text-secondary">
    <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${warn ? 'bg-ask' : 'bg-secondary'}`} />
    <div className="min-w-0">{children}</div>
  </li>;
}

/** A saved look row's More button, where focus returns after something it opened goes away. */
function savedLookMenuTrigger(methodId: string): HTMLButtonElement | null {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('[data-project-method-saved-menu="true"]'))
    .find(trigger => trigger.closest('[data-project-method-saved]')?.getAttribute('data-project-method-saved') === methodId) ?? null;
}

/** A ref for a field that opens in place. Module-level so its identity is stable: an inline ref would take focus on every render. */
const focusAndSelect = (input: HTMLInputElement | null) => { input?.focus(); input?.select(); };

function engineLookName(request: string): string {
  return request.trim().split(/\s+/).slice(0, 7).join(' ').slice(0, 80).trim() || COPY.engineNameFallback;
}

async function isRenameEquivalentVersion(earlier: GeneralImageMethodVersion, later: GeneralImageMethodVersion): Promise<boolean> {
  if (earlier.contentDigest === later.contentDigest) return true;
  const before = earlier.definition;
  const after = later.definition;
  const nameChanged = before.name !== after.name
    || (before.schema === 'general-image-method-v6' && after.schema === 'general-image-method-v6'
      && before.artifact.recipe.name !== after.artifact.recipe.name);
  return nameChanged && await savedLookOnlyRenamed(earlier, later);
}

function pickGroupSamples(ids: readonly string[]): readonly string[] {
  const count = Math.min(ids.length, Math.min(5, 3 + Math.floor(ids.length / 8)));
  if (ids.length <= count) return ids;
  const picked: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < count; i++) {
    const id = ids[Math.floor((i * (ids.length - 1)) / Math.max(1, count - 1))]!;
    if (!seen.has(id)) {
      seen.add(id);
      picked.push(id);
    }
  }
  for (const id of ids) {
    if (picked.length >= count) break;
    if (!seen.has(id)) {
      seen.add(id);
      picked.push(id);
    }
  }
  return picked;
}

// ── 2. Looks dialog ────────────────────────────────────────

/**
 * Where focus lands after Apply Look returns to the page, in priority order: the run status when the page has one,
 * else the launcher. Tried one by one, because one comma-joined selector returns the first in page order, and the
 * header launcher sits above the band.
 */
const RUN_STATUS_TARGETS = ['[data-project-method-run-status]', '[data-project-method-band]', '[data-project-methods-open]'] as const;

/**
 * Where a closed review leaves focus when the button that opened it was redrawn while it was open: the button that opens
 * a review now, else Looks…, which brings this review back, else Back.
 */
function reviewReturnFocus(): HTMLElement | null {
  for (const opener of ['[data-project-method-review-open="true"]', '[data-project-methods-open]', '[data-project-detail-back]']) {
    const control = document.querySelector<HTMLElement>(opener);
    if (control && !control.closest('[hidden], [inert]')) return control;
  }
  return null;
}

const NO_FIX_KINDS: ReadonlyMap<string, ProjectMethodFixKind> = new Map();

export function ProjectLooksDialog({ project, fixKinds = NO_FIX_KINDS, selectedIds, actions, reviewJobId = null, repeatGoal, recipeAutomationId, reviewSection, reviewPhotoId, reviewTogether, newPhotos, staleLookId, targetPhotoIds, makeConsistent = false, lookProposal, startLook, onLookSettings, onLooksChanged, onOpenInAsk, onOpenInEditor, onExportKept, onExportReviewed, onSelectPhotos, onReviewJob, leftAlone, onClose }: ProjectLooksDialogProps) {
  const coordinator = useAutomationJobCoordinator();
  const start = useSyncExternalStore(subscribeProjectMethodRunStarts, () => projectMethodRunStart(project.id));
  const [view, setView] = useState<View>(() => repeatGoal ? 'role' : start?.state === 'reading' ? 'run' : reviewJobId ? 'review' : newPhotos?.methodId ? 'run' : 'list');
  const [message, setMessage] = useState<string | null>(null);
  const {
    reproof,
    setReproof,
    importedLook,
    setImportedLook,
    groupTargetIds,
    setGroupTargetIds,
    documentById,
    projectPhotos,
    projectPhotoIds,
    eligibleIds,
    selectedRunIds,
    sizeChoice,
    setSizeChoice,
    base,
    setBase,
    replacing,
    setReplacing,
    fixedScope,
    sizeSplit,
    projectSizeSplit,
    hasMixedSizes,
    scopeIds,
    sourcePhotos,
    setInventory,
    manualSamples,
    setManualSamples,
    setSettings,
    marginEdited,
    setMarginEdited,
    setLogosEdited,
    currentInventory,
    options,
    handSettingsEdited,
    setAuthoredSettings,
    version,
    setVersion,
    trials,
    setTrials,
    previousTrials,
    engineBusy,
    setEngineBusy,
    engineSpend,
    trialProgress,
    decisions,
    proof,
    lookName,
    setLookName,
    accepting,
    saving,
    startingTrial,
    waitingForLogos,
    quotaBlocked,
    setQuotaBlocked,
    savingNow,
    live,
    brandMarksReady,
    markSet,
    livePreview,
    previewNeed,
    trialNeed,
    tryWithModel,
    markScopeLabel,
    samplesScopeText,
    sampleSizeMix,
    sampleOtherSizeCount,
    choosingSizeGroup,
    automaticSettings,
    selectedSamples,
    failedSuggestedTrials,
    exactSubjects,
    suggested,
    substituteId,
    assessedOptions,
    usableOptions,
    samples,
    sampleChangeLabel,
    allChosenChecked,
    sampleCheckStatus,
    sampleTitle,
    suggestionNotice,
    tooFewPassed,
    checkedSubstitute,
    photoDefaults,
    settings,
    size,
    resetProof,
    acceptedCount,
    failedTrialIds,
    allAccepted,
    remaining,
    tryVersion,
    stopTrial,
    cancelPendingTrial,
    measuringMargin,
    requestBlockedReason,
    usePhotoSize: followPhotoSize,
    updateSettings,
    applyAuthoredSettings,
    mappedSettings,
    liveStageShown,
    canTryImportedDirectly,
    tryOnSamples,
    refused,
    sizingFix,
    retryWithSizingFix,
    markOverlapRefused,
    retryWithRemovedLogo,
    logoUncertainRefused,
    retryWithLogosKept,
    acceptSamples,
    rejectSample,
    replaceSample,
    keptTrials,
    newSampleCount,
    pinSamples,
    continueFromSamples,
    trySubstitute,
    tryNewSamples,
    canFindSamples,
    findSamples,
    save,
    startWithGroup,
    chooseOneSizeForAll,
  } = useProjectLookAuthoring({
    project, selectedIds, targetPhotoIds, view, setView, setMessage,
    rereadSaved: passive => rereadSaved(passive),
    onLookSaved: saved => openSavedLookRun(saved),
  });
  const [settingsFromTeach, setSettingsFromTeach] = useState(false);
  const [reviewReturn, setReviewReturn] = useState<ReturnType<typeof takeProjectMethodReturn>>(null);
  useLayoutEffect(() => {
    const slot = takeProjectMethodReturn(project.id, reviewJobId);
    if (slot) setReviewReturn(slot);
  }, [project.id, reviewJobId]);
  const stepContent = useRef<HTMLDivElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const proofAcceptedCount = useRef<HTMLParagraphElement>(null);
  const [focusedSampleId, setFocusedSampleId] = useState<string | null>(null);
  const [sampleQuery, setSampleQuery] = useState('');
  const sampleFind = useRef<HTMLInputElement>(null);
  useEffect(() => { setSampleQuery(''); }, [view, replacing]);
  const [reviewFooterHost, setReviewFooterHost] = useState<HTMLDivElement | null>(null);
  const [requestFooterHost, setRequestFooterHost] = useState<HTMLDivElement | null>(null);
  const [saved, setSaved] = useState<readonly SavedProjectMethod[] | null>(null);
  const [unavailableCount, setUnavailableCount] = useState(0);
  const [unreadableCount, setUnreadableCount] = useState(0);
  const [roleReturnView, setRoleReturnView] = useState<'list' | 'samples' | null>(null);
  const coverage = useProjectMethodCoverage(project, saved, view === 'list' || view === 'run');
  const allJobs = useAutomationJobsStore(state => state.jobs);
  const methodJobs = useMemo(() => projectMethodJobs(allJobs, project), [allJobs, project]);
  const arrivalIdsByMethod = useMemo(() => new Map([...new Set(methodJobs.map(job => job.plan.recipeId))].map(id =>
    [id, projectMethodArrivalPhotoIds(projectPhotos, methodJobs, id)])), [methodJobs, projectPhotos]);
  const noticeArrivalIds = useMemo(
    () => newPhotos && !newPhotos.waitingToTry ? projectMethodArrivalPhotoIds(projectPhotos, methodJobs, newPhotos.methodId) : undefined,
    [methodJobs, newPhotos, projectPhotos],
  );
  const arrivalsFor = useCallback((methodId: string) => noticeArrivalIds ?? arrivalIdsByMethod.get(methodId), [arrivalIdsByMethod, noticeArrivalIds]);
  const newPhotoLimit = useMemo(() => newPhotos && new Set(newPhotos.photoIds), [newPhotos]);
  const initialMethodId = useRef(newPhotos?.methodId);
  const initialStaleLookId = useRef(staleLookId);
  const initialLookProposal = useRef(lookProposal);
  const initialStartLook = useRef(startLook);
  // What the person changed by hand among the settings the page's suggestion shows; only that is handed back on close.
  const lookEdits = useRef({ knobs: false, margin: false });
  const [loadMessage, setLoadMessage] = useState<string | null>(null);
  // The saved-edit store is only worth a button once this project has remembered or saved something to repeat.
  // Both stores are read through the role runner, which shares the image task's code; it loads on demand so
  // the Project Methods closure stays free of it. Re-read when the step changes: remembered edits live outside React.
  const [hasSavedRoleMethods, setHasSavedRoleMethods] = useState(false);
  // The remembered-edit key is a plain localStorage entry, so its presence is known on first paint and the button
  // does not push the step down a moment later; the on-demand read below then confirms it.
  const [hasRememberedEdits, setHasRememberedEdits] = useState(() => {
    try { return globalThis.localStorage?.getItem(programMemoryStorageKeyForProject(project.id, project.createdAt)) != null; } catch { return false; }
  });
  const hasRoleEdits = hasSavedRoleMethods || hasRememberedEdits;
  useEffect(() => {
    let active = true;
    const scope = { id: project.id, createdAt: project.createdAt };
    void import('@/lib/automation/generalImage/projectRoleMethodMemory').then(({ listRememberedProjectEdits }) => {
      if (active) setHasRememberedEdits(listRememberedProjectEdits(scope).length > 0);
    }).catch(() => undefined);
    if (typeof indexedDB !== 'undefined') {
      void import('@/lib/automation/generalImage/projectRoleMethodLibrary')
        .then(({ listProjectRoleMethods }) => listProjectRoleMethods(scope))
        .then(stored => { if (active) setHasSavedRoleMethods((stored?.methods.length ?? 0) > 0); }).catch(() => undefined);
    }
    return () => { active = false; };
  }, [project.id, project.createdAt, view]);
  const [teachStepContext, setTeachStepContext] = useState<{
    readonly savedMethod: SavedProjectMethod;
    readonly readyPhotoIds: readonly string[];
  } & ({ readonly returnTo: 'list'; readonly editingStep?: GeneralImageMethodCapabilityBinding }
    | { readonly returnTo: 'review'; readonly group: ProjectMethodNeedCheckGroup }) | null>(null);
  const teachStepOpener = useRef<HTMLButtonElement | null>(null);
  const [reviewRevision, setReviewRevision] = useState(0);
  useLayoutEffect(() => {
    if ((view !== 'review' && view !== 'list') || !teachStepOpener.current) return;
    const opener = teachStepOpener.current;
    teachStepOpener.current = null;
    // Wait for the dialog layout, including Review’s pinned footer, before restoring focus.
    const frame = window.requestAnimationFrame(() => {
      if (!opener.isConnected) return;
      opener.scrollIntoView?.({ block: 'center' });
      opener.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [view]);
  const openTeachFromSaved = (savedMethod: SavedProjectMethod, opener: HTMLButtonElement | null, capabilityId?: string) => {
    const latest = savedMethod.versions.at(-1);
    if (!latest || latest.stale || projectPhotoIds.length < 6 || latest.version.definition.schema !== 'general-image-method-v6') return;
    const editingStep = latest.version.definition.artifact.capabilities?.find(step => step.capabilityId === capabilityId);
    if (capabilityId && (!editingStep || editingStep.outputKind === 'measurement')) return;
    teachStepOpener.current = opener;
    setTeachStepContext({ returnTo: 'list', savedMethod, editingStep, readyPhotoIds: latest.proof.trials.map(trial => trial.sample.id) });
    setMessage(null);
    setView('teach-step');
  };
  const [engineReceipt, setEngineReceipt] = useState(() => ({ projectId: project.id, run: __AGENTIC_PROVIDERS__ ? readLastProjectMethodRun(project.id) : null }));
  const lastEngineRun = engineReceipt.projectId === project.id ? engineReceipt.run : null;
  const setLastEngineRun = useCallback((run: LastProjectMethodRun | null) => setEngineReceipt({ projectId: project.id, run }), [project.id]);
  const { runTarget, setRunTarget, applyLook, asksForModel, dismissModelAsk, applyWithoutModel, appliesWithoutModel } = useProjectLookApply({ project, live, setMessage });
  const modelQuestion = useRef<HTMLDivElement | null>(null);
  const applyButton = useRef<HTMLButtonElement | null>(null);
  // Focus goes to the question, never to its Download: a second press of the key that pressed Apply must not say yes.
  useEffect(() => { if (asksForModel) modelQuestion.current?.focus(); }, [asksForModel]);
  const [runScope, setRunScope] = useState<RunScope>(selectedRunIds.length ? 'selection' : 'project');
  const pendingAutoNewScope = useRef(false);
  const newPhotoIdsFor = useCallback((methodId: string): readonly string[] | undefined => {
    if (fixedScope || newPhotos?.waitingToTry) return undefined;
    const raw = coverage?.get(methodId)?.newPhotoIds;
    if (!raw?.length) return undefined;
    const arrivals = arrivalsFor(methodId);
    const ids = raw.filter(id => arrivals?.has(id) && (!newPhotoLimit || newPhotoLimit.has(id)));
    return ids.length ? ids : undefined;
  }, [arrivalsFor, coverage, fixedScope, newPhotoLimit, newPhotos?.waitingToTry]);
  // The photos this run leaves alone, as the project page counts them (see `leftAlone`).
  const runLeftAlone = useMemo((): ReadonlySet<string> => leftAlone && leftAlone.ids.size && runTarget
    && (leftAlone.lookId === null || leftAlone.lookId === runTarget.version.methodId) ? leftAlone.ids : NO_LEFT_ALONE, [leftAlone, runTarget]);
  const withoutLeftAlone = useCallback((ids: readonly string[]) => runLeftAlone.size ? ids.filter(id => !runLeftAlone.has(id)) : ids, [runLeftAlone]);
  const runNewPhotoIds = useMemo(() => {
    const ids = runTarget ? newPhotoIdsFor(runTarget.version.methodId) : undefined;
    const kept = ids && withoutLeftAlone(ids);
    return kept?.length ? kept : undefined;
  }, [newPhotoIdsFor, runTarget, withoutLeftAlone]);
  const runProjectIds = useMemo(() => withoutLeftAlone(projectPhotoIds), [projectPhotoIds, withoutLeftAlone]);
  const waitingPhotoIdsFor = useCallback((methodId: string): readonly string[] => {
    if (fixedScope) return [];
    const arrivals = arrivalsFor(methodId);
    return coverage?.get(methodId)?.newPhotoIds.filter(id => (newPhotos?.waitingToTry || !arrivals?.has(id)) && (!newPhotoLimit || newPhotoLimit.has(id))) ?? [];
  }, [arrivalsFor, coverage, fixedScope, newPhotoLimit, newPhotos?.waitingToTry]);
  const runWaitingIds = useMemo(
    () => runTarget ? withoutLeftAlone(waitingPhotoIdsFor(runTarget.version.methodId)) : [],
    [waitingPhotoIdsFor, runTarget, withoutLeftAlone],
  );
  useEffect(() => {
    if (!pendingAutoNewScope.current || !coverage || !runTarget) return;
    pendingAutoNewScope.current = false;
    if (runNewPhotoIds?.length) setRunScope('new');
    else if (runWaitingIds.length > 0) setRunScope('waiting');
  }, [coverage, runNewPhotoIds, runTarget, runWaitingIds]);
  const runMatchingGroup = useMemo(() => {
    if (fixedScope || !runTarget || runTarget.sizeChoice || projectSizeSplit.groups.length < 2) return undefined;
    return matchingProjectMethodSizeGroup(
      methodSize(runTarget.version),
      runTarget.proof.trials.map(trial => trial.sample.id),
      projectSizeSplit.groups,
    );
  }, [fixedScope, runTarget, projectSizeSplit.groups]);
  const runMatchingGroupIds = useMemo(
    () => runMatchingGroup?.photoIds.filter(id => documentById.has(id)),
    [runMatchingGroup, documentById],
  );
  const [affectedPhotoIds, setAffectedPhotoIds] = useState<readonly string[] | null>(null);
  const runAffectedIds = useMemo(() => fixedScope ? [] : affectedRunIds(affectedPhotoIds, projectPhotoIds), [fixedScope, affectedPhotoIds, projectPhotoIds]);
  const defaultRunScopeFor = (methodId: string, entry: { readonly version: GeneralImageMethodVersion; readonly proof: MethodSampleProof }): RunScope => defaultRunScope({
    affectedCount: runAffectedIds.length,
    hasNew: Boolean(newPhotoIdsFor(methodId)?.length),
    hasWaiting: waitingPhotoIdsFor(methodId).length > 0,
    hasMatchingGroup: !fixedScope && projectSizeSplit.groups.length >= 2 && Boolean(matchingProjectMethodSizeGroup(
      methodSize(entry.version),
      entry.proof.trials.map(trial => trial.sample.id),
      projectSizeSplit.groups,
    )?.photoIds.some(id => documentById.has(id))),
    hasSelection: selectedRunIds.length > 0,
  });
  const openRun = (methodId: string, entry: SavedProjectMethod['versions'][number], preferredScope?: RunScope) => {
    pendingAutoNewScope.current = !preferredScope && coverage === null;
    setRunScope(preferredScope ?? defaultRunScopeFor(methodId, entry));
    setRunTarget(entry);
    setView('run');
  };
  const runSizeChoice = runTarget?.sizeChoice;
  const runSizeChoiceIds = useMemo(() => runSizeChoice?.photoIds.filter(id => eligibleIds.has(id)), [runSizeChoice, eligibleIds]);
  const runOutsideSizeChoice = runSizeChoiceIds ? projectPhotoIds.length - runSizeChoiceIds.length : 0;
  const effectiveRunScope: RunScope = runScope === 'affected' && runAffectedIds.length ? 'affected'
    : runScope === 'new' && runNewPhotoIds?.length ? 'new'
    : runScope === 'waiting' && runWaitingIds.length > 0 ? 'waiting'
    : runScope === 'size-choice' && runSizeChoiceIds ? 'size-choice'
    : runScope === 'project' && runSizeChoiceIds && runOutsideSizeChoice === 0 ? 'size-choice'
    : runScope === 'group' && runMatchingGroup && runMatchingGroupIds?.length ? 'group'
    : runScope === 'selection' && selectedRunIds.length ? 'selection'
    : runScope === 'project' ? 'project'
    : runAffectedIds.length ? 'affected'
    : runNewPhotoIds?.length ? 'new'
    : runWaitingIds.length ? 'waiting'
    : runMatchingGroup && runMatchingGroupIds?.length ? 'group'
    : selectedRunIds.length ? 'selection'
    : 'project';
  const scopedRunIds = useMemo(() => {
    const ids = runTarget?.retryPhotoId ? [runTarget.retryPhotoId] : runTarget?.newPhotoIds;
    if (!ids) return fixedScope;
    const requested = new Set(ids);
    return projectPhotoIds.filter(id => requested.has(id));
  }, [fixedScope, projectPhotoIds, runTarget]);
  const scopedArrivals = !newPhotos?.waitingToTry && runTarget?.newPhotoIds && scopedRunIds
    ? scopedRunIds.filter(id => arrivalsFor(runTarget.version.methodId)?.has(id)).length : 0;
  const runIds = useMemo(() => {
    if (scopedRunIds) return scopedRunIds;
    if (effectiveRunScope === 'affected') return runAffectedIds;
    if (effectiveRunScope === 'new' && runNewPhotoIds?.length) return runNewPhotoIds;
    if (effectiveRunScope === 'waiting') return runWaitingIds;
    if (effectiveRunScope === 'size-choice' && runSizeChoiceIds) return runSizeChoiceIds;
    if (effectiveRunScope === 'group' && runMatchingGroupIds?.length) return runMatchingGroupIds;
    if (effectiveRunScope === 'selection' && selectedRunIds.length) return selectedRunIds;
    return runProjectIds;
  }, [scopedRunIds, effectiveRunScope, runAffectedIds, runNewPhotoIds, runWaitingIds, runSizeChoiceIds, runMatchingGroupIds, selectedRunIds, runProjectIds]);
  const runProgress = start?.state === 'reading' ? start : null;
  const runScopeOptions: { scope: RunScope; label: string }[] = [];
  if (view === 'run' && runTarget && !runProgress && !scopedRunIds) {
    if (runAffectedIds.length) runScopeOptions.push({ scope: 'affected', label: SCOPE_COPY.runAffected(runAffectedIds.length) });
    if (runNewPhotoIds?.length) runScopeOptions.push({ scope: 'new', label: COPY.runNew(runNewPhotoIds.length) });
    if (runWaitingIds.length && !runSizeChoiceIds) runScopeOptions.push({ scope: 'waiting', label: COPY.runWaiting(runWaitingIds.length) });
    if (runSizeChoice && runSizeChoiceIds) {
      const label = runSizeChoice.choice.kind === 'group'
        ? COPY.runSizeGroup(runSizeChoiceIds.length, runSizeChoice.choice.group.displaySize.width, runSizeChoice.choice.group.displaySize.height)
        : COPY.runSizeChoice(runSizeChoiceIds.length);
      runScopeOptions.push({ scope: 'size-choice', label });
    }
    if (runMatchingGroup && runMatchingGroupIds?.length) {
      runScopeOptions.push({ scope: 'group', label: COPY.runSizeGroup(runMatchingGroupIds.length, runMatchingGroup.displaySize.width, runMatchingGroup.displaySize.height) });
    }
    if (selectedRunIds.length) runScopeOptions.push({ scope: 'selection', label: COPY.runSelection(selectedRunIds.length) });
    if (!runSizeChoiceIds || runOutsideSizeChoice > 0) {
      const leftOut = projectPhotoIds.length - runProjectIds.length;
      const label = runSizeChoiceIds ? COPY.runProjectIncludingOutside(projectPhotoIds.length, runOutsideSizeChoice)
        : leftOut > 0 ? COPY.runProjectLeavingAlone(runProjectIds.length, leftOut) : COPY.runProject(projectPhotoIds.length);
      runScopeOptions.push({ scope: 'project', label });
    }
  }
  const [jobId, setJobId] = useState<string | null>(reviewJobId);
  const methodJobsKey = methodJobs.map(job => `${job.id}:${job.status}:${job.updatedAt}`).join('|');
  const projectHeadsKey = useMemo(() => project.documents.map(ref => `${ref.id}:${ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : 'h'}:${ref.revisionAtAdd ?? ''}:${ref.versions?.length ?? 0}`).join('|'), [project.documents]);
  const reviewSelectionKey = `${methodJobsKey}#${projectHeadsKey}`;
  const [reviewLookupAttempt, setReviewLookupAttempt] = useState(0);
  const [resolvedReview, setResolvedReview] = useState<
    | { readonly key: string; readonly attempt: number; readonly status: 'ready'; readonly jobId: string | undefined }
    | { readonly key: string; readonly attempt: number; readonly status: 'failed' }
    | null
  >(null);
  useEffect(() => {
    if (!methodJobs.length) {
      setResolvedReview(null);
      return;
    }
    let current = true;
    void resolveProjectWaitingReview(
      methodJobs,
      id => automationJobsDatabase.listItems(id),
      undefined,
      project,
    ).then(resolved => {
      if (current) setResolvedReview({ key: reviewSelectionKey, attempt: reviewLookupAttempt, status: 'ready', jobId: resolved.job?.id });
    }).catch(() => {
      // Leave selection unresolved on a failed ledger read so Review Results stays disabled instead of opening a fallback run.
      if (current) setResolvedReview({ key: reviewSelectionKey, attempt: reviewLookupAttempt, status: 'failed' });
    });
    return () => { current = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by reviewSelectionKey and reviewLookupAttempt so equivalent job/head lists do not re-trigger reads.
  }, [reviewSelectionKey, reviewLookupAttempt]);
  const currentReviewLookup = resolvedReview?.key === reviewSelectionKey && resolvedReview.attempt === reviewLookupAttempt
    ? resolvedReview
    : null;
  const reviewSelectionReady = currentReviewLookup?.status === 'ready';
  const reviewSelectionFailed = currentReviewLookup?.status === 'failed';
  const recentReviewId = reviewSelectionReady ? currentReviewLookup.jobId : undefined;
  const reviewedPlan = useAutomationJobsStore(state => state.jobs.find(job => job.id === jobId)?.plan);
  const scoped = newPhotos || fixedScope || scopedRunIds || (view === 'review' && reviewedPlan?.projectMethod?.browserOnly);
  const reviewedMethod = saved?.find(method => method.methodId === reviewedPlan?.recipeId);
  const reviewedVersion = reviewedMethod?.versions.find(entry => String(entry.version.version) === reviewedPlan?.recipeVersion);
  const runMethod = saved?.find(method => method.methodId === runTarget?.version.methodId);
  const runEntry = runMethod?.versions.find(entry => entry.version.contentDigest === runTarget?.version.contentDigest);
  const savedLooks = staleLookId && saved ? [...saved].sort((a, b) => Number(b.methodId === staleLookId) - Number(a.methodId === staleLookId)) : saved;
  // One filled button in the saved-looks list: the first look that can be applied here owns it, and New Look steps back.
  const primaryApplyId = newPhotoLimit || (fixedScope && fixedScope.length === 0) ? undefined
    : savedLooks?.find(method => !method.versions.at(-1)!.stale)?.methodId;
  const savedGroupState = useMemo(() => {
    if (newPhotoLimit || fixedScope || projectSizeSplit.groups.length < 2 || !savedLooks?.length) return null;
    const covered = new Set<ProjectMethodSizeGroup>();
    let donor: { name: string; settings: HandBuiltMethodSettings; size: Size } | null = null;
    let fallbackDonor: { name: string; settings: HandBuiltMethodSettings; size: Size } | null = null;
    for (const method of savedLooks) {
      const latest = method.versions.at(-1);
      if (!latest || latest.stale) continue;
      const matched = matchingProjectMethodSizeGroup(
        methodSize(latest.version),
        latest.proof.trials.map(trial => trial.sample.id),
        projectSizeSplit.groups,
      );
      if (matched) covered.add(matched);
      const parsed = handBuiltSettingsOf(latest.version);
      if (parsed?.size) {
        if (matched && !donor) donor = { name: method.name, settings: parsed, size: parsed.size };
        else if (!fallbackDonor) fallbackDonor = { name: method.name, settings: parsed, size: parsed.size };
      }
    }
    const chosenDonor = donor ?? fallbackDonor;
    const uncovered = projectSizeSplit.groups.filter(group => !covered.has(group));
    return chosenDonor && uncovered.length ? { donor: chosenDonor, uncovered } : null;
  }, [fixedScope, newPhotoLimit, projectSizeSplit.groups, savedLooks]);
  const [renaming, setRenaming] = useState<{ method: SavedProjectMethod; name: string } | null>(null);
  const [deleting, setDeleting] = useState<GeneralImageMethodVersion | null>(null);
  const [deletingLook, setDeletingLook] = useState<SavedProjectMethod | null>(null);
  // The look just deleted: its line above the list offers Undo.
  const [undoDeletion, setUndoDeletion] = useState<string | null>(null);
  // The pre-trial room warning shows only when saving a new version would really be refused for room.
  const versionSlotBlocked = useLookVersionSlotBlocked(project.id, base);
  // What deleting the version would cost: undefined while it is read, null when the runs could not be read.
  const [deleteUse, setDeleteUse] = useState<LookVersionUse | null | undefined>(undefined);
  // A newer saved version with other content (not rename-only) already makes Keep refuse this version's drafts.
  const [deletingNewestContent, setDeletingNewestContent] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    if (!deleting) { setDeleteUse(undefined); setDeletingNewestContent(undefined); return undefined; }
    let active = true;
    setDeleteUse(undefined);
    setDeletingNewestContent(undefined);
    const newerCandidates = (saved ?? [])
      .filter(method => method.methodId === deleting.methodId)
      .flatMap(method => method.versions)
      .filter(entry => entry.version.version > deleting.version && entry.version.contentDigest !== deleting.contentDigest);
    void Promise.all([
      readLookVersionUse(project.id, deleting.methodId),
      Promise.all(newerCandidates.map(entry => isRenameEquivalentVersion(deleting, entry.version))),
    ]).then(([use, equivalents]) => {
      if (!active) return;
      setDeleteUse(use ? use.get(deleting.contentDigest) ?? { kept: 0, drafts: 0, running: false } : null);
      setDeletingNewestContent(equivalents.every(Boolean));
    });
    return () => { active = false; };
  }, [deleting, project.id, saved]);
  const deleteNote = deleting && deleteUse !== undefined && deletingNewestContent !== undefined
    ? lookVersionDeleteText(deleting.definition.name, deleting.version, deleteUse, LOOK_VERSION_FACTS, deletingNewestContent) : null;
  // Delete reads the runs again at the press: a run started while the confirmation was open refuses it.
  const deletedFrom = useRef<{ readonly methodId: string; readonly lookRemains: boolean } | null>(null);
  // The pressed Delete… goes with its version, so focus moves to the look's More, or to the list once the look is gone.
  const focusAfterDelete = (): HTMLElement | null => {
    const from = deletedFrom.current;
    deletedFrom.current = null;
    if (!from) return null;
    return (from.lookRemains ? savedLookMenuTrigger(from.methodId) : document.getElementById('project-methods-saved')) ?? stepContent.current;
  };
  const confirmDelete = (target: GeneralImageMethodVersion) => {
    void readLookVersionUse(project.id, target.methodId).then(use => {
      const now = use?.get(target.contentDigest);
      if (now?.running) { setDeleteUse(now); return undefined; }
      deletedFrom.current = { methodId: target.methodId,
        lookRemains: (saved?.find(method => method.methodId === target.methodId)?.versions.length ?? 0) > 1 };
      setDeleting(null);
      return deleteProjectMethodVersion(project.id, target).then(async () => {
        onLooksChanged?.();
        if (view === 'list') {
          await reload();
          return;
        }
        const refreshed = await rereadSaved(true);
        if (!live.current || !base || target.methodId !== base.methodId) return;
        const updatedBase = refreshed?.methods.find(method => method.methodId === base.methodId) ?? null;
        setBase(updatedBase);
        setQuotaBlocked(false);
        setMessage(current => current === COPY.saveQuota ? null : current);
      });
    });
  };
  // Per saved look: kept photos made with a version other than the newest (rename-only versions count as the newest).
  // Read from the same runs as the delete confirmation, so the two never disagree; re-read whenever the list shows.
  const [keptToRedoByLook, setKeptToRedoByLook] = useState<ReadonlyMap<string, number>>(() => new Map());
  useEffect(() => {
    if (view !== 'list' || !saved?.length) { setKeptToRedoByLook(new Map()); return undefined; }
    let active = true;
    void Promise.all(saved.map(async method => {
      const latest = method.versions.at(-1);
      if (!latest || latest.stale) return [method.methodId, 0] as const;
      const [use, renameOnly] = await Promise.all([
        readLookVersionUse(project.id, method.methodId),
        Promise.all(method.versions.slice(0, -1).map(async entry =>
          await isRenameEquivalentVersion(entry.version, latest.version) ? entry.version.contentDigest : null)),
      ]);
      const sameButName = new Set(renameOnly.filter((digest): digest is string => digest !== null));
      return [method.methodId, use ? keptToRedo(use, latest.version.contentDigest, sameButName) : 0] as const;
    })).then(entries => { if (active) setKeptToRedoByLook(new Map(entries)); }, () => undefined);
    return () => { active = false; };
  }, [project.id, saved, view]);
  // Apply step: which version made each kept photo, so the line under the scope counts only photos this run redoes.
  const [applyKept, setApplyKept] = useState<ApplyKeptSnapshot | null>(null);
  useEffect(() => {
    if (view !== 'run' || !runTarget || runTarget.stale) { setApplyKept(null); return undefined; }
    let active = true;
    const applied = runTarget.version;
    const others = (runMethod?.versions ?? []).filter(entry => entry.version.contentDigest !== applied.contentDigest).map(entry => entry.version);
    void readApplyKeptSnapshot(project.id, applied, others, isRenameEquivalentVersion, readLookKeptPhotos, readLookKeptPublications)
      .then(snapshot => { if (active) setApplyKept(snapshot); }, () => undefined);
    return () => { active = false; };
  }, [project.id, runMethod, runTarget, view]);
  const runSourceProject = runTarget?.sourceProjectName ?? runMethod?.sourceProjectName;
  const applyKeptMatches = applyKept && applyKept.digest === runTarget?.version.contentDigest ? applyKept : null;
  const applyKeptToRedo = applyKeptMatches ? keptToRedoAmong(applyKeptMatches.keptWith, runIds, applyKeptMatches.digest, applyKeptMatches.sameButName) : 0;
  const applyKeptHandEdited = applyKeptMatches ? keptHandEditedAmong(applyKeptMatches.keptWith, applyKeptMatches.keptPublications, documentById, runIds, applyKeptMatches.digest, applyKeptMatches.sameButName) : 0;
  const [proofSheetMethod, setProofSheetMethod] = useState<SavedProjectMethod | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [pendingCandidate, setPendingCandidate] = useState<{
    readonly next: GeneralImageMethodVersion;
    readonly fromSamples: boolean;
  } | null>(null);
  const exportingLook = useRef(false);
  const [hasOtherLooks, setHasOtherLooks] = useState(false);
  const [otherLooks, setOtherLooks] = useState<readonly OtherProjectSavedLook[] | null>(null);
  const [otherLooksFailed, setOtherLooksFailed] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const otherRead = useRef(0);
  const otherReadController = useRef<AbortController | null>(null);
  const savedRead = useRef(0);
  const initialLoad = useRef<Promise<void> | null>(null);
  const startingReproof = useRef(false);
  useEffect(() => () => { otherReadController.current?.abort(); }, [project.id]);
  useEffect(() => {
    if (__AGENTIC_PROVIDERS__) setEngineReceipt(current => current.projectId === project.id
      ? current : { projectId: project.id, run: readLastProjectMethodRun(project.id) });
  }, [project.id]);

  const rereadSaved = useCallback(async (passive = false) => {
    const read = ++savedRead.current;
    const result = await readSavedProjectMethods(project.id);
    if (!live.current || read !== savedRead.current) return undefined;
    if (result) {
      setSaved(result.methods);
      setUnavailableCount(result.unavailableCount ?? 0);
      setUnreadableCount(result.unreadableMethodIds?.length ?? 0);
      setLoadMessage(message => message === COPY.loadFailed ? null : message);
    } else if (!passive || result === null) {
      setSaved([]);
      setUnavailableCount(0);
      setUnreadableCount(0);
      setDeleting(null);
      setLoadMessage(COPY.loadFailed);
    }
    return result;
  }, [project.id, live]);
  // The line belongs to the try it stopped; back in the list or the samples it is over.
  const { clear: clearTrialNeed, leave: leaveTrialNeed } = trialNeed;
  const modelAsk = useObjectModelAsk();
  const downloadPromptOpen = trialNeed.photos > 0
    && modelAsk.state !== 'on-device'
    && modelAsk.state !== 'allowed'
    && (!trialNeed.skipped || modelAsk.state === 'downloading');
  useEffect(() => {
    if (view === 'list' || view === 'samples') clearTrialNeed();
    return leaveTrialNeed;
  }, [view, clearTrialNeed, leaveTrialNeed]);
  const [removingMarginMark, setRemovingMarginMark] = useState<{ readonly methodId: string; readonly sha256: string } | null>(null);
  const [removeMarginMarkError, setRemoveMarginMarkError] = useState<{ readonly methodId: string; readonly message: string } | null>(null);
  const [updatingStep, setUpdatingStep] = useState<{ readonly methodId: string; readonly key: string; readonly capabilityId: string } | null>(null);
  const [stepUpdateError, setStepUpdateError] = useState<{ readonly methodId: string; readonly message: string } | null>(null);
  const removeSavedApprovedMarginMark = async (method: SavedProjectMethod, markSha256: string) => {
    if (removingMarginMark || updatingStep) return;
    setRemovingMarginMark({ methodId: method.methodId, sha256: markSha256 });
    setRemoveMarginMarkError(current => current?.methodId === method.methodId ? null : current);
    trialNeed.clear();
    const needToken = trialNeed.start();
    try {
      const outcome = await removeApprovedMarginMarkFromLook({
        project,
        savedMethod: method,
        markSha256,
        readSource,
        subjectEvidence: trialNeed.watch(browserProjectMethodSubjectEvidence),
        signal: trialNeed.signal(),
      });
      if (!live.current) return;
      if (outcome.status === 'saved' || outcome.status === 'already-set') {
        await rereadSaved(true);
      } else {
        setRemoveMarginMarkError({ methodId: method.methodId, message: COPY.removeApprovedMarginMarkFailed });
      }
    } catch {
      if (live.current) {
        setRemoveMarginMarkError({ methodId: method.methodId, message: COPY.removeApprovedMarginMarkFailed });
      }
    } finally {
      if (live.current) { setRemovingMarginMark(null); trialNeed.finish(needToken); }
    }
  };
  const updateSavedCapability = async (
    method: SavedProjectMethod,
    capabilityId: string,
    mode: { readonly kind: 'toggle'; readonly enabled: boolean } | { readonly kind: 'remove' },
  ) => {
    if (updatingStep || removingMarginMark) return;
    const key = mode.kind === 'toggle' ? `toggle:${capabilityId}` : `remove-cap:${capabilityId}`;
    setUpdatingStep({ methodId: method.methodId, key, capabilityId });
    setStepUpdateError(current => current?.methodId === method.methodId ? null : current);
    trialNeed.clear();
    const needToken = trialNeed.start();
    try {
      const outcome = mode.kind === 'toggle'
        ? await saveToggledCapabilityToLook({
            project,
            savedMethod: method,
            capabilityId,
            enabled: mode.enabled,
            readSource,
            subjectEvidence: trialNeed.watch(browserProjectMethodSubjectEvidence),
            signal: trialNeed.signal(),
          })
        : await removeCapabilityFromLook({
            project,
            savedMethod: method,
            capabilityId,
            readSource,
            subjectEvidence: trialNeed.watch(browserProjectMethodSubjectEvidence),
            signal: trialNeed.signal(),
          });
      if (!live.current) return;
      if (outcome.status === 'saved') {
        onLooksChanged?.();
        await rereadSaved(true);
        if (!live.current) return;
        setMessage(
          mode.kind === 'remove'
            ? COPY.stepRemovedNotice(outcome.stepName, outcome.name, outcome.version)
            : mode.enabled
              ? COPY.stepTurnedOnNotice(outcome.stepName, outcome.name, outcome.version)
              : COPY.stepTurnedOffNotice(outcome.stepName, outcome.name, outcome.version),
        );
      } else if (outcome.status === 'needs-sample-check') {
        // Never force-save an unproven look when disabling/removing a step causes a sample to fail checks.
        resetProof();
        setBase(method);
        setReproof(null);
        setImportedLook(null);
        setVersion(outcome.nextVersion);
        setLookName(outcome.nextVersion.definition.name);
        setManualSamples(outcome.trials.map(t => t.refId));
        setTrials([...outcome.trials]);
        setMessage(
          mode.kind === 'remove'
            ? COPY.stepRemoveNeedsSampleCheck(outcome.stepName, outcome.failedCount)
            : COPY.stepToggleNeedsSampleCheck(outcome.stepName, outcome.failedCount),
        );
        if (view === 'review') onReviewJob?.(null);
        if (view === 'teach-step') setTeachStepContext(null);
        setView('proof');
      } else if (outcome.status !== 'already-set') {
        setStepUpdateError({
          methodId: method.methodId,
          message: outcome.status === 'quota' ? COPY.saveQuota : COPY.updateStepFailed,
        });
      }
    } catch {
      if (live.current) {
        setStepUpdateError({ methodId: method.methodId, message: COPY.updateStepFailed });
      }
    } finally {
      if (live.current) { setUpdatingStep(null); trialNeed.finish(needToken); }
    }
  };
  const reload = async () => {
    const result = await rereadSaved();
    if (result === undefined) return;
    const directMethodId = initialMethodId.current;
    initialMethodId.current = undefined;
    const retryMethodId = initialStaleLookId.current;
    initialStaleLookId.current = undefined;
    if (!result) {
      if (directMethodId && !start) setView('list');
      return;
    }
    if (directMethodId && newPhotos && !start) {
      const latest = result.methods.find(method => method.methodId === directMethodId)?.versions.at(-1);
      if (latest) { setRunTarget({ ...latest, newPhotoIds: newPhotos.photoIds }); setView('run'); }
      else { setLoadMessage(COPY.newScopeUnavailable); setView('list'); }
    } else if (retryMethodId && !start) {
      const method = result.methods.find(entry => entry.methodId === retryMethodId);
      const latest = method?.versions.at(-1);
      if (method && latest?.stale) await retryStale(method, latest);
    } else if (initialStartLook.current && !start) {
      const wanted = initialStartLook.current;
      initialStartLook.current = undefined;
      const imported = await readProjectStartLook(wanted).catch(() => null);
      if (!live.current) return;
      if (imported) applyImportedLook(imported, 'list'); else setLoadMessage(COPY.retryUnavailable);
    } else if (!result.methods.length && !result.unavailableCount && !result.unreadableMethodIds && view === 'list' && !repeatGoal && !newPhotos && (!fixedScope || fixedScope.length >= 3)) {
      const proposal = initialLookProposal.current;
      initialLookProposal.current = undefined;
      if (proposal) {
        // The page already chose these; settings stay as tried, so the logo and margin choices are not re-derived.
        setSizeChoice(proposal.sizeChoice); setManualSamples(proposal.samples);
        handSettingsEdited.current = true; setMarginEdited(true); setLogosEdited(true); setSettings(proposal.settings);
        setView('request');
        return;
      }
      const [otherAvailable, deletedLooks] = await Promise.all([hasOtherProjectMethods(project.id), readDeletedLooks(project.id)]);
      if (!live.current) return;
      setHasOtherLooks(otherAvailable);
      // The list is the only place that shows Recently deleted, so it stays reachable when every look was deleted.
      if (!otherAvailable && !deletedLooks?.length) setView('samples');
    }
  };
  useEffect(() => {
    initialLoad.current = reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initial routing only runs for a new project.
  }, [project.id]);
  useEffect(() => subscribeLibraryChanges(change => {
    if (!change || change.kind === 'looks-changed' && change.projectId === project.id) {
      const initial = initialLoad.current;
      void initial?.then(() => { if (live.current && initialLoad.current === initial) return rereadSaved(true); });
    }
  }), [project.id, rereadSaved, live]);

  const pickerSize = replacing ? methodSize(version) ?? size : size;
  const pickerSmaller = view === 'samples' ? smallerProjectMethodPhotos(sourcePhotos, pickerSize).map(photo => photo.id) : [];
  const pickerShrunk = view === 'samples' ? muchSmallerProjectMethodPhotos(sourcePhotos, pickerSize) : [];
  const runSize = methodSize(runTarget?.version);
  const runHasShadow = runTarget?.version.definition.schema === 'general-image-method-v6' && (runTarget.version.definition.artifact.targetProfile.shadow === 'keep' || runTarget.version.definition.artifact.targetProfile.shadow === 'add');
  const runPhotos = useMemo(() => runIds.flatMap(id => documentById.get(id) ?? []), [runIds, documentById]);
  const runTooLarge = view === 'run' && runSize ? runPhotos.filter(photo => projectPhotoExceedsEditableLimit(photo, runSize, runHasShadow)) : [];
  // Their result could never be kept, so they stay out of the run; the note under the scope says so.
  const goingIds = runTooLarge.length > 0 ? runIds.filter(id => !runTooLarge.some(photo => photo.id === id)) : runIds;
  const showingCombinedSizeChoice = view === 'run' && effectiveRunScope === 'size-choice' && runSizeChoice?.choice.kind === 'all';
  const runSizeMix = showingCombinedSizeChoice ? sizeMixText(runPhotos) : undefined;
  const runOtherSizeCount = showingCombinedSizeChoice ? runSizeChoice.choice.otherPhotoIds.filter(id => eligibleIds.has(id)).length : 0;
  const runSmaller = view === 'run' && runSize ? smallerProjectMethodPhotos(runPhotos, runSize).map(photo => photo.id) : [];
  const runShrunk = view === 'run' && runSize ? muchSmallerProjectMethodPhotos(runPhotos, runSize) : [];
  const selectSmaller = (ids: readonly string[]) => {
    if (onSelectPhotos) onSelectPhotos(ids);
    else { selectProjectReviewPhotos(project.id, ids); onClose(); }
  };
  const alternative = manualSamples && (replacing || assessedOptions?.some(option => option.subjectRefusal && samples.includes(option.sample.id)))
    && suggested.every(id => samples.includes(id))
    ? usableOptions.find(option => option.sample.id !== replacing && !samples.includes(option.sample.id))?.sample.id : undefined;
  const visibleOptions = assessedOptions ?? [];
  const pickerOptions = replacing ? visibleOptions.filter(option => option.sample.id !== replacing) : visibleOptions;
  const suggestedIds = new Set([...suggested, alternative]);
  const orderedSampleOptions = view === 'samples'
    ? [...pickerOptions].sort((a, b) => Number(suggestedIds.has(b.sample.id)) - Number(suggestedIds.has(a.sample.id)))
    : visibleOptions;
  const shownSampleOptions = filterSampleOptionsByTitle(orderedSampleOptions, sampleQuery, option => documentById.get(option.sample.id)?.title ?? option.sample.id);
  const sampleTabStop = shownSampleOptions.find(option => option.sample.id === focusedSampleId)?.sample.id ?? shownSampleOptions[0]?.sample.id;
  const selection = pickerOptions.length ? methodSampleSelectionView(pickerOptions, samples) : null;
  const definitelyRefused = brandMarksReady
    ? (assessedOptions?.filter(option => option.subjectRefusal || exactSubjects?.get(option.sample.id) === null).length ?? 0)
    : 0;
  // Each tile's check state: a short mark on the tile, the whole reason as its description and hover text.
  const sampleNotes = new Map(shownSampleOptions.map(option => {
    const id = option.sample.id, chosen = samples.includes(id), exact = exactSubjects?.get(id), refusal = option.subjectRefusal;
    const stillChecking = (!brandMarksReady && (chosen || Boolean(refusal)))
      || (brandMarksReady && chosen && options !== null && exact === undefined);
    const reason = !stillChecking && refusal ? projectMethodReasonText([refusal.reason], refusal.route) : null;
    const note = stillChecking ? { kind: 'checking' as const, text: COPY.sampleChecking, reason }
      : reason ? { kind: 'needs-check' as const, text: COPY.sampleNeedsCheck(reason), reason }
        : exact === null ? { kind: 'unchecked' as const, text: COPY.sampleCheckUnavailable, reason } : null;
    return [id, note] as const;
  }));
  const sharedReason = view === 'samples' ? sharedSampleReason([...sampleNotes.values()].map(note => note?.reason ?? null)) : null;
  const logosNotChecked = !markSet?.templates.length && Boolean(markSet && markSet.photos > 0
    && (markSet.distinctPhotos ?? markSet.photos) < BRAND_MARK_RULES.minimumWitnesses);
  const runSmallerShown = Boolean(runTarget && runSize && runSmaller.length);
  const runShrunkShown = Boolean(runTarget && runSize && representativeProjectMethodSize(runShrunk));
  const smallerShown = Boolean(pickerSize && pickerSmaller.length);
  const shrunkShown = Boolean(pickerSize && pickerShrunk.length && representativeProjectMethodSize(pickerShrunk));
  const fewFindable = scopeIds.length >= 3 && currentInventory?.pending.length === 0 && Boolean(assessedOptions)
    && (assessedOptions?.length ?? 0) - definitelyRefused < 3;
  const retryStale = async (method: SavedProjectMethod, entry: SavedProjectMethod['versions'][number]) => {
    if (startingReproof.current) return;
    startingReproof.current = true;
    try {
      const retry = await prepareProjectLookReproof(method, entry);
      if (!live.current) return;
      if (!retry) { setMessage(COPY.retryUnavailable); return; }
      if (retry.existing) {
        pendingAutoNewScope.current = false;
        setRunScope('project');
        setRunTarget({ ...retry.existing, browserOnly: true, newPhotoIds: newPhotos?.photoIds });
        setMessage(COPY.retryAlreadyProved); setView('run');
        if (view === 'review') onReviewJob?.(null);
        return;
      }
      const photoIds = new Set(projectMethodPhotos(project).map(ref => ref.id));
      const previousSamples = entry.proof.trials.map(trial => trial.sample.id).filter(id => photoIds.has(id));
      resetProof(); setPendingCandidate(null); setReproof(retry); setImportedLook(null); setBase(method); setSizeChoice(null); setVersion(null); setSettings(retry.settings);
      setAuthoredSettings(null); setInventory(null); setRenaming(null);
      setManualSamples(previousSamples.length ? previousSamples : null);
      setView('samples');
      if (view === 'review') onReviewJob?.(null);
    } catch { if (live.current) setMessage(COPY.saveRefused); }
    finally { startingReproof.current = false; }
  };
  const applyImportedLook = (imported: ImportedProjectLook, returnView: 'list' | 'other-projects') => {
    resetProof();
    setPendingCandidate(null);
    setReproof(null);
    setBase(null);
    setSizeChoice(null);
    setInventory(null);
    setVersion(null);
    setImportedLook({ ...imported, returnView, editedSettings: false });
    handSettingsEdited.current = true;
    setMarginEdited(false);
    setAuthoredSettings(null);
    setSettings(imported.settings);
    setLookName(imported.name);
    setManualSamples(null);
    setRenaming(null);
    setView('samples');
  };
  const openOtherProjects = () => {
    otherReadController.current?.abort();
    const controller = new AbortController();
    otherReadController.current = controller;
    setMessage(null);
    setOtherLooks(null);
    setOtherLooksFailed(false);
    setView('other-projects');
    const read = ++otherRead.current;
    void readOtherProjectMethods(project.id, undefined, controller.signal).then(items => {
      if (!controller.signal.aborted && live.current && read === otherRead.current) setOtherLooks(items);
    }).catch(() => {
      if (!controller.signal.aborted && live.current && read === otherRead.current) setOtherLooksFailed(true);
    });
  };
  const chooseOtherProjectLook = async (look: OtherProjectSavedLook) => {
    if (startingReproof.current) return;
    startingReproof.current = true;
    try {
      const imported = await importOtherProjectLook(look);
      if (!live.current) return;
      if (!imported) { setMessage(COPY.retryUnavailable); return; }
      applyImportedLook(imported, 'other-projects');
    } catch {
      if (live.current) setMessage(COPY.otherProjectsFailed);
    } finally {
      startingReproof.current = false;
    }
  };
  const saveLookToFile = async (method: SavedProjectMethod, entry: SavedProjectMethod['versions'][number]) => {
    try {
      const json = await serializeProjectLookFile(method, entry);
      if (!live.current) return;
      const fileName = projectLookFileName(method.name);
      saveTextFile(fileName, json, 'application/json;charset=utf-8');
      setMessage(COPY.lookFileSaved(fileName, handBuiltSettingsOf(entry.version)?.referenceTone !== undefined));
    } catch {
      if (live.current) setMessage(COPY.lookFileSaveFailed);
    }
  };
  const pickLookFile = () => {
    setMessage(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };
  const handleLookFilePicked = async (file: File | undefined) => {
    if (!file) return;
    const result = await openProjectLookFile(file);
    if (!live.current) return;
    if (result.status !== 'ready') {
      setMessage(result.status === 'too-large' ? COPY.lookFileTooLarge
        : result.status === 'read-failed' ? COPY.lookFileReadFailed
          : COPY.lookFileInvalid);
      return;
    }
    applyImportedLook(result.look, 'list');
  };
  /** A saved Look opens Apply with the scope it was proved for. */
  const openSavedLookRun = (saved: ProjectLookSaved) => {
    setPendingCandidate(null);
    pendingAutoNewScope.current = false;
    if (saved.sizeChoice) setRunScope('size-choice');
    else if (saved.reproof) setRunScope('project');
    else setRunScope(selectedRunIds.length ? 'selection' : 'project');
    setRunTarget(savedLookRunTarget(saved, newPhotos?.photoIds));
    setView('run');
    onLooksChanged?.();
    void reload();
  };
  const retryPhotoMessage = (documentRefId: string, undoneOperationId?: string): string | null => {
    const ref = documentById.get(documentRefId);
    if (!ref) return null;
    const editor = undoneOperationId ? projectMethodRepeatEditorState(project.id, ref, undoneOperationId) : null;
    if (editor === 'redone' || editor === 'redone-undo-first') return COPY.keepOutcome['redone-undo-first'];
    if (editor === 'rekeep-fresh') return COPY.keepOutcome['rekeep-fresh'];
    return projectMethodSourceHasUnsavedEdit(project.id, ref) ? COPY.saveBeforeApplyAgain : null;
  };
  /** A whole-project run hands the person back to the grid; scoped runs keep their in-dialog review. */
  const leavesAfterApply = Boolean(runTarget) && !scopedRunIds && !newPhotos && effectiveRunScope === 'project';
  const leaveAfterSubmit = useRef(false), watchAsked = useRef(false);
  const run = async (watchHere = false) => {
    if (!runTarget || runTarget.stale || runProgress) return;
    watchAsked.current = watchHere;
    // A choice made on the page before any look existed now belongs to this look, as when the page's own look is used.
    if (leftAlone?.lookId === null && runLeftAlone.size) leftAlone.onLookUsed?.(runTarget.version.methodId);
    await applyLook(runTarget, goingIds, {
      fixedScope: Boolean(fixedScope),
      applyingUncoveredPhotos: Boolean(runTarget.newPhotoIds || (!scopedRunIds && (effectiveRunScope === 'new' || effectiveRunScope === 'waiting'))),
      retryMessage: () => runTarget.retryPhotoId ? retryPhotoMessage(runTarget.retryPhotoId, runTarget.undoneOperationId) : null,
      onSubmitting: () => { leaveAfterSubmit.current = leavesAfterApply && !watchHere; },
    });
  };
  useEffect(() => {
    if (!start || start.state === 'reading') return;
    consumeProjectMethodRunStart(project.id, start);
    const leave = leaveAfterSubmit.current;
    leaveAfterSubmit.current = false;
    if (start.state === 'submitted' && leave) {
      rememberClosedProjectMethodRun(project.id, start.jobId);
      onClose();
      window.setTimeout(() => {
        for (const selector of RUN_STATUS_TARGETS) {
          const target = document.querySelector<HTMLElement>(selector);
          if (target) { target.focus(); break; }
        }
      }, 100);
    } else if (start.state === 'submitted') {
      setMessage(start.unreadable.length ? COPY.runSkipped(start.unreadable.length) : null);
      setJobId(start.jobId); setAffectedPhotoIds(null); setView('review'); onReviewJob?.(start.jobId);
    } else {
      setMessage(start.state === 'stopped' ? COPY.runIntakeStopped : COPY.runFailed);
      if (!runTarget) setView('list');
    }
  }, [onClose, onReviewJob, project.id, runTarget, start]);
  const applyAgain = async (documentRefId: string, undoneOperationId?: string) => {
    if (!reviewedPlan?.projectMethod?.targets.some(target => target.documentRefId === documentRefId)
      || !projectPhotoIds.includes(documentRefId)) return;
    const retryMessage = retryPhotoMessage(documentRefId, undoneOperationId);
    if (retryMessage) { setMessage(retryMessage); return; }
    try {
      const { version, proof, scope } = await readProjectMethodPlan(reviewedPlan);
      if (!live.current) return;
      setMessage(null);
      pendingAutoNewScope.current = false;
      setRunTarget({
        version,
        proof,
        retryPhotoId: documentRefId,
        undoneOperationId,
        browserOnly: scope.browserOnly,
        offlineOnly: scope.offlineOnly,
        ...(scope.markLearningDocumentIds?.length ? { markLearningDocumentIds: scope.markLearningDocumentIds } : {}),
        ...(scope.provedWithLearnedMarks ? { provedWithLearnedMarks: true } : {}),
      });
      setView('run');
    } catch { if (live.current) setMessage(COPY.runFailed); }
  };
  const editLookSettings = (method: SavedProjectMethod, entry: SavedProjectMethod['versions'][number], fromTeach = false) => {
    const previous = handBuiltSettingsOf(entry.version);
    if (!previous) return;
    setSettingsFromTeach(fromTeach);
    setPendingCandidate(null);
    resetProof(); setImportedLook(null); setBase(method); setSizeChoice(null); setAuthoredSettings(null);
    setSettings(editableLookSettings(previous, entry.proof.parameters?.margin, fromTeach));
    const ids = entry.proof.trials.map(trial => trial.sample.id).filter(id => scopeIds.includes(id));
    setManualSamples(ids.length ? ids : null); setInventory(null);
    setView(ids.length >= 3 ? 'request' : 'samples');
  };
  const editReviewedSettings = () => {
    if (reviewedMethod && reviewedVersion) editLookSettings(reviewedMethod, reviewedVersion);
  };
  const teachLook = teachStepContext?.savedMethod.versions.at(-1);
  const canEditTeachLook = teachLook && !teachLook.stale && teachLook.version.definition.schema === 'general-image-method-v6';
  const editTeachLookSettings = () => {
    if (!teachStepContext || !teachLook || !canEditTeachLook) return;
    editLookSettings(teachStepContext.savedMethod, teachLook, true);
    setTeachStepContext(null);
    teachStepOpener.current = null;
  };
  const tryGroupWithOtherSettings = (ids: readonly string[]) => {
    const requested = new Set(ids);
    const validIds = projectMethodPhotos(project).filter(ref => requested.has(ref.id)).map(ref => ref.id);
    if (validIds.length < 3) return;
    const previous = reviewedVersion ? handBuiltSettingsOf(reviewedVersion.version) : null;
    resetProof();
    setPendingCandidate(null);
    setReproof(null);
    setImportedLook(null);
    setBase(null);
    setVersion(null);
    setAuthoredSettings(null);
    handSettingsEdited.current = false;
    lookEdits.current = { knobs: false, margin: false };
    setMarginEdited(false);
    setSettings({
      ...NEW_LOOK_SETTINGS,
      ...(previous ? {
        request: previous.request,
        background: previous.background,
        shadow: previous.shadow,
        ...(previous.referenceTone ? { referenceTone: previous.referenceTone } : {}),
        margin: previous.margin,
        ...(previous.anchorClipped ? { anchorClipped: true } : {}),
        ...(previous.logos ? { logos: previous.logos } : {}),
        ...(previous.maxEnlargement !== undefined ? { maxEnlargement: previous.maxEnlargement } : {}),
        ...(previous.whenTooSmall !== undefined ? { whenTooSmall: previous.whenTooSmall } : {}),
        ...(previous.keepSizeMinFill !== undefined ? { keepSizeMinFill: previous.keepSizeMinFill } : {}),
        ...(previous.marginText !== undefined ? { marginText: previous.marginText } : {}),
      } : {}),
      name: '',
      size: undefined,
    });
    setGroupTargetIds(validIds);
    setAffectedPhotoIds(validIds);
    setManualSamples(pickGroupSamples(validIds));
    setInventory(null);
    setRenaming(null);
    onReviewJob?.(null, validIds);
    setView('request');
  };
  // A hand change on the settings step. Automatic writes through the same path (reference tone, approved margin marks,
  // capability toggles) leave the four settings the page's suggestion shows alone, so they never count as an edit.
  const editSettings = (next: HandBuiltMethodSettings) => {
    const marginChanged = next.margin !== settings.margin;
    const sizeChanged = next.size?.width !== settings.size?.width || next.size?.height !== settings.size?.height;
    if (marginChanged || sizeChanged || next.background !== settings.background || next.shadow !== settings.shadow) lookEdits.current.knobs = true;
    if (marginChanged) lookEdits.current.margin = true;
    updateSettings(next);
  };
  const startRename = async () => {
    if (!renaming) return;
    const trimmedName = renaming.name.trim();
    if (!trimmedName) return;
    const method = renaming.method;
    const latest = method.versions.at(-1);
    if (!latest) return;
    setSettingsFromTeach(false);
    const prevDef = latest.version.definition;
    const definition = prevDef.schema === 'general-image-method-v6'
      ? { ...prevDef, name: trimmedName, artifact: { ...prevDef.artifact, recipe: { ...prevDef.artifact.recipe, name: trimmedName } } }
      : { ...prevDef, name: trimmedName };
    const renamed = await newProjectMethodVersion(definition, latest.version.provenance.model);
    const next = await successorProjectMethod(latest.version, method.versions.map(v => v.version), renamed);
    if (!live.current) return;
    if (!next) { setMessage(COPY.saveRefused); return; }
    const photoIds = new Set(projectMethodPhotos(project).map(ref => ref.id));
    const sampleIds = [...new Set(latest.proof.trials.map(trial => trial.sample.id).filter(id => photoIds.has(id)))];
    setImportedLook(null);
    setReproof(null);
    setBase(method);
    setSizeChoice(null);
    setAuthoredSettings(null);
    setRenaming(null);
    setLookName(next.definition.name);
    // Proof-step retries rebuild from these settings, so they must carry the new name.
    const renamedSettings = handBuiltSettingsOf(next);
    if (renamedSettings) setSettings(renamedSettings);
    if (sampleIds.length >= 3) {
      setManualSamples(sampleIds);
      setPendingCandidate({ next, fromSamples: false });
      await tryVersion(next, sampleIds);
    } else {
      resetProof();
      setInventory(null);
      setManualSamples(sampleIds.length ? sampleIds : null);
      setPendingCandidate({ next, fromSamples: true });
      setMessage(null);
      setView('samples');
    }
  };
  // Focus goes back to the row's More first: the field it leaves is about to unmount.
  const cancelRename = () => {
    if (renaming) savedLookMenuTrigger(renaming.method.methodId)?.focus();
    setRenaming(null);
  };
  const renameForm = (lookExists: boolean) => renaming ? <form className="grid gap-2" onSubmit={event => { event.preventDefault(); void startRename(); }}>
    <label className="grid gap-1 text-[12px] text-primary">{COPY.renameTo}
      <input className={FIELD_CLASS.dialog} maxLength={80} ref={focusAndSelect}
        {...{ [DRAFT_ACTIVE_ATTRIBUTE]: 'true' }}
        onKeyDown={event => {
          // Esc leaves the name, not the dialog: the attribute above keeps the dialog from closing on it.
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
          event.stopPropagation();
          cancelRename();
        }}
        onChange={event => setRenaming({ ...renaming, name: event.currentTarget.value })} value={renaming.name} /></label>
    <p className="text-[11px] text-secondary">{lookExists ? COPY.renameHelp : COPY.renameUnavailable}</p>
    <div className="flex gap-2">
      <button className={PRIMARY} disabled={!lookExists || !renaming.name.trim() || renaming.name.trim() === renaming.method.name}
        type="submit">{COPY.renameContinue}</button>
      <button className={BUTTON} onClick={cancelRename} type="button">{COPY.cancel}</button>
    </div>
  </form> : null;

  const tryPendingCandidate = async () => {
    if (!pendingCandidate) return;
    pinSamples();
    setLookName(pendingCandidate.next.definition.name);
    await tryVersion(pendingCandidate.next, samples);
  };
  const startGroupFromDonor = (group: ProjectMethodSizeGroup, donor: HandBuiltMethodSettings) => {
    setPendingCandidate(null);
    setImportedLook(null);
    setBase(null);
    setReproof(null);
    setAuthoredSettings(null);
    handSettingsEdited.current = true;
    setMarginEdited(true);
    setSettings({
      name: '',
      request: COPY.requestDefault,
      margin: donor.margin,
      background: donor.background,
      shadow: donor.shadow,
      ...(donor.referenceTone ? { referenceTone: donor.referenceTone } : {}),
      ...(donor.anchorClipped ? { anchorClipped: true } : {}),
      ...(donor.logos ? { logos: donor.logos } : {}),
      ...(donor.maxEnlargement !== undefined ? { maxEnlargement: donor.maxEnlargement } : {}),
      ...(donor.whenTooSmall !== undefined ? { whenTooSmall: donor.whenTooSmall } : {}),
      ...(donor.keepSizeMinFill !== undefined ? { keepSizeMinFill: donor.keepSizeMinFill } : {}),
      ...(donor.marginText !== undefined ? { marginText: donor.marginText } : {}),
      size: group.size,
    });
    setInventory(null);
    setManualSamples(null);
    resetProof();
    setSizeChoice({ kind: 'group', group, fromSavedList: true });
    setView('samples');
  };
  const backToSizeGroups = view === 'samples' && !choosingSizeGroup && sizeChoice !== null
    && !(sizeChoice.kind === 'group' && sizeChoice.fromSavedList) && hasMixedSizes;
  const focusAfterRefId = view === 'review' && reviewRevision === 0 && reviewReturn?.jobId === jobId
    ? reviewReturn.afterRefId : undefined;
  const back = view === 'teach-step' ? teachStepContext?.returnTo
    : view === 'other-projects' ? 'list'
    : backToSizeGroups ? 'samples'
    : view === 'request' ? 'samples'
    : view === 'proof' ? pendingCandidate ? (pendingCandidate.fromSamples ? 'samples' : 'list') : reproof?.next || (importedLook && !importedLook.editedSettings) ? 'samples' : 'request'
    : view === 'samples' ? importedLook ? importedLook.returnView : (saved?.length || hasOtherLooks ? 'list' : null)
    : (view === 'run' && (runTarget || runProgress)) || view === 'review' ? 'list' : null;
  const proofBusy = accepting || saving;
  const noSpareSample = view === 'proof' && !sampleChangeLabel && trials.some(trial => !previousTrials.includes(trial.refId)
    && (trial.trial?.result.status !== 'checks-passed' || decisions.get(trial.refId) === 'rejected'));
  const stepKey = `${view}:${choosingSizeGroup}:${runProgress !== null}`;
  const previousStep = useRef(stepKey);
  useLayoutEffect(() => {
    if (previousStep.current === stepKey) return;
    previousStep.current = stepKey;
    const content = stepContent.current;
    if (!content) return;
    const owner = content.ownerDocument;
    const active = owner.activeElement;
    const dialog = content.closest('[role="dialog"]');
    // A mounted Back button or initial focus seat also belongs to the departing step.
    if (active === owner.body || active === owner.documentElement || active === dialog
      || active === content || active === backButton.current) {
      const heading = Array.from(content.querySelectorAll<HTMLElement>('[data-project-method-step-heading]'))
        .find(node => !node.closest('[hidden]'));
      (heading ?? content).focus();
    }
  }, [stepKey]);
  const focusAcceptedCount = (button: HTMLButtonElement) => {
    if (button.ownerDocument.activeElement === button) proofAcceptedCount.current?.focus({ preventScroll: true });
  };
  const saveBlocked = !lookName.trim() ? COPY.saveNameNeeded : !allAccepted ? COPY.saveAcceptNeeded : !proof ? COPY.saveChecking : null;
  const leftOutCount = samples.filter(id => failedTrialIds.includes(id)).length;
  const proofStatus = saving ? COPY.saving : accepting ? COPY.accepting
    : message ?? saveBlocked ?? (leftOutCount && trialProgress === null ? COPY.failedSamplesLeftOut(leftOutCount) : null);
  const proofFooter = <div className="flex w-full flex-wrap items-end justify-between gap-3">
    <div className="flex flex-wrap items-center gap-3">
      <p className="focus-ring rounded text-[12px] tabular-nums text-primary" ref={proofAcceptedCount} role="status" tabIndex={-1}>{COPY.acceptedCount(acceptedCount, samples.length)}</p>
      <button aria-describedby="project-method-accept-help" className={BUTTON} disabled={proofBusy || !remaining.length}
        onClick={event => { focusAcceptedCount(event.currentTarget); void acceptSamples(remaining); }} type="button">{COPY.acceptRemaining}</button>
      {canFindSamples ? <button className={PRIMARY} disabled={proofBusy} onClick={() => void findSamples()} type="button">{COPY.findSamples}</button> : null}
      <span className={remaining.length || proofBusy ? 'sr-only' : 'text-[11px] text-secondary'} id="project-method-accept-help">
        {proofBusy ? proofStatus : remaining.length ? COPY.acceptRemainingHelp : COPY.acceptRemainingNone}
      </span>
    </div>
    <div className="flex flex-wrap items-end gap-2">
      <label className="grid gap-1 text-[12px] text-primary">{COPY.nameLabel}
        <input className={FIELD_CLASS.dialog + ' w-72 max-w-full'} disabled={saving} readOnly={Boolean(reproof)}
          maxLength={80} onChange={event => setLookName(event.currentTarget.value)} value={lookName} />
      </label>
      <button aria-describedby={saveBlocked || proofBusy ? 'project-method-save-help' : undefined} className={PRIMARY}
        disabled={Boolean(saveBlocked) || proofBusy} onClick={event => { focusAcceptedCount(event.currentTarget); void save(); }} type="button">{base ? COPY.saveVersion : COPY.saveLook}</button>
    </div>
    {proofStatus ? <p className="w-full text-[11px] text-secondary" id="project-method-save-help"
      data-project-methods-message={message ? 'true' : undefined} role="status">{proofStatus}</p> : null}
    {quotaBlocked && base ? (
      <ProjectMethodVersionQuotaNotice
        base={base}
        disabled={proofBusy}
        mode="quota-blocked"
        onDeleteVersion={setDeleting}
        protectedDigest={version?.parentDigest ?? base.versions.at(-1)?.version.contentDigest}
      />
    ) : null}
  </div>;

  const samplesFooter = view === 'samples' && !choosingSizeGroup && scopeIds.length >= 3 ? <div className="flex w-full flex-wrap items-center justify-between gap-3">
    <div className="grid gap-0.5" data-project-method-sample-readiness="true" id="project-method-sample-readiness" role="status">
      <p className="text-[13px] font-medium tabular-nums text-primary" data-project-method-sample-count="true">
        {sampleReadinessText(samples.length, selection ? selection.canTry : undefined, tooFewPassed && selection && !selection.canTry ? suggested.length : null)}
      </p>
      {sampleCheckStatus || suggestionNotice ? <p className="text-[11px] tabular-nums text-secondary">
        {sampleCheckStatus ? <span>{sampleCheckStatus}{!allChosenChecked && !selectedSamples ? ` ${COPY.sampleSuggestionsProvisional}` : ''}</span> : null}
        {sampleCheckStatus && suggestionNotice ? ' ' : null}
        {suggestionNotice ? <span>{suggestionNotice}</span> : null}
      </p> : null}
      {usableOptions.some(option => selection?.uncoveredGroups.includes(option.group)) ? <p className="text-[11px] text-secondary">{selection?.coverageMessage}</p> : null}
      {keptTrials.length && version ? <p className="text-[11px] text-secondary">{COPY.replacingHelp}</p> : null}
    </div>
    {keptTrials.length && version ? <button aria-describedby="project-method-sample-readiness" className={`${PRIMARY} w-fit`} data-project-method-try-new="true" disabled={!selection?.canTry} type="button"
      onClick={tryNewSamples}>{newSampleCount ? COPY.tryNewSample(newSampleCount) : COPY.continue}</button>
      : !reproof && !importedLook && !pendingCandidate ? <button aria-describedby="project-method-sample-readiness" className={`${PRIMARY} w-fit`} disabled={!selection?.canTry}
        onClick={continueFromSamples} type="button">{COPY.continue}</button> : null}
  </div> : undefined;

  const runFooter = view === 'run' && runTarget && !runProgress && !runTarget.stale ? <div className="flex w-full flex-wrap items-center justify-between gap-3">
    <p className="min-w-0 flex-1 text-[11px] text-secondary">{leavesAfterApply ? COPY.runHelpOnPage : COPY.runHelp}</p>
    {leavesAfterApply ? <button className={`${BUTTON} w-fit`} disabled={goingIds.length === 0 || asksForModel} onClick={() => void run(true)} type="button">{RUNNING_COPY.watchHere}</button> : null}
    <button className={`${PRIMARY} w-fit`} disabled={goingIds.length === 0 || asksForModel} onClick={() => void run()} ref={applyButton} type="button">{COPY.run(goingIds.length)}</button>
  </div> : undefined;

  if (view === 'role') return <Dialog open icon={Play} title={ROLE_COPY.heading} description={recipeAutomationId ? ROLE_COPY.recipeDescription : ROLE_COPY.description}
    initialFocusRef={stepContent} surfaceClassName={FRAME_BODY_FILL_CLASS} surfaceWidthClass={FRAME_SIZE_CLASS} onOpenChange={open => { if (!open) onClose(); }}>
    <div className="grid gap-3 py-3 outline-none" ref={stepContent} tabIndex={-1}>
      {roleReturnView ? <button className={GHOST} type="button" onClick={() => setView(roleReturnView)}>
        <ChevronLeft aria-hidden="true" className="h-4 w-4" />{COPY.back}</button> : null}
      <ProjectRoleMethods key={`${project.id}:${project.createdAt}:${repeatGoal ?? ''}:${recipeAutomationId ?? ''}`} project={project}
        selectedIds={repeatGoal && !recipeAutomationId ? [] : selectedIds} repeatGoal={repeatGoal} recipeAutomationId={recipeAutomationId} readSource={readSource}
        onOpenInAsk={onOpenInAsk} onOpenInEditor={onOpenInEditor} />
    </div>
  </Dialog>;

  // The description introduces the flow once, on its first screen; later steps carry the trail instead.
  const firstScreen = view === 'list' || (!back && view !== 'review');
  // Apply reached from Saved Looks (no samples tried this visit) keeps the list's compact frame and no trail: the person did
  // none of Samples, Look or Check now. Apply right after Save Look still has its trials and keeps the full frame and trail.
  const compactApply = view === 'run' && back === 'list' && trials.length === 0;
  // Looks from another project are a short list too, so the frame stays the list's.
  const compactFrame = view === 'list' || view === 'other-projects' || compactApply;
  const stepTrailIndex = compactApply ? undefined : STEP_TRAIL_INDEX[view];
  const narrowColumn = NARROW_COLUMN_CLASS[view] ?? '';
  // The visible step title shares the header row with Back and the trail; each step's own heading stays for focus and screen readers.
  const stepTitle = view === 'samples' ? COPY.samplesTitle : view === 'request' ? (base && settingsFromTeach ? COPY.handTitle : COPY.requestTitle)
    : view === 'proof' ? COPY.proofTitle : view === 'run' ? COPY.runTitle : view === 'other-projects' ? COPY.otherProjectsTitle : null;
  // Review needs its height for photo pairs, so its Back joins the dialog title bar instead of taking a row.
  // Review keeps the plain one-row title bar (Back, title, close): no tile, so the pairs keep that height too.
  const backInTitleBar = view === 'review';
  const backControl = back ? <button aria-describedby={noSpareSample ? 'project-method-no-spare-sample' : undefined} className={GHOST}
        disabled={engineBusy || proofBusy || trialProgress !== null || runProgress !== null} ref={backButton} onClick={() => {
        cancelPendingTrial();
        otherReadController.current?.abort();
        setMessage(null);
        setReplacing(null);
        if (backToSizeGroups) {
          setInventory(null);
          setManualSamples(null);
          setSizeChoice(null);
          return;
        }
        if (view === 'review') {
          setReviewReturn(null);
          onReviewJob?.(null);
        }
        if (view === 'teach-step') setTeachStepContext(null);
        if (view === 'samples' && importedLook) {
          setImportedLook(null);
          setInventory(null);
          setSizeChoice(null);
        }
        if (back === 'list') {
          setSettingsFromTeach(false);
          pendingAutoNewScope.current = false;
          setPendingCandidate(null);
          setReproof(null);
          setImportedLook(null);
          setRunTarget(null);
          setInventory(null);
          setSizeChoice(null);
          if (groupTargetIds) { setGroupTargetIds(null); setAffectedPhotoIds(null); onReviewJob?.(null, null); }
        }
        setView(back);
      }} type="button"><ChevronLeft aria-hidden="true" className="h-4 w-4" />{noSpareSample && back === 'request' ? COPY.editLookSettings : COPY.back}</button> : null;
  return <Dialog open icon={backInTitleBar ? undefined : SwatchBook} title={makeConsistent ? PROJECT_METHODS_LAUNCH : COPY.title} subtitle={scoped || !firstScreen ? undefined : COPY.description} initialFocusRef={stepContent}
    surfaceClassName={compactFrame ? LIST_FRAME_BODY_FILL_CLASS : backInTitleBar ? `${FRAME_BODY_FILL_CLASS} ${FRAME_BODY_TIGHT_CLASS}` : FRAME_BODY_FILL_CLASS} surfaceWidthClass={compactFrame ? LIST_FRAME_SIZE_CLASS : FRAME_SIZE_CLASS} titleLeading={backInTitleBar ? backControl : undefined}
    returnFocusFallback={reviewSection ? reviewReturnFocus : undefined}
    footer={view === 'proof' ? proofFooter : view === 'review' ? <div className="w-full" ref={setReviewFooterHost} /> : view === 'request' ? <div className="w-full" ref={setRequestFooterHost} /> : view === 'run' ? runFooter : samplesFooter} dismissable={!engineBusy && !saving} showCloseButton={!engineBusy && !saving}
    onOpenChange={open => { if (!open && !engineBusy && !savingNow.current) { cancelPendingTrial(); otherReadController.current?.abort(); if (lookProposal && lookEdits.current.knobs) onLookSettings?.({ ...settings, marginSetByPerson: lookEdits.current.margin }); onClose(); } }}>
    <div className={`grid min-w-0 outline-none grid-cols-1 gap-3 rounded ${backInTitleBar ? '' : 'py-3'} ${narrowColumn}`}
      data-project-methods-view={view} ref={stepContent} tabIndex={-1}>
      {__AGENTIC_PROVIDERS__ && lastEngineRun && !staleLookId && !reproof && !runTarget?.stale && !runTarget?.browserOnly && view !== 'review' && !scoped ? <ProjectMethodRecoveredReceipt key={`${project.id}:${lastEngineRun.runId}`} offerConnection={view !== 'request'} projectId={project.id} run={lastEngineRun}
        showSettled={view === 'request'} onRecovered={setLastEngineRun} onDismiss={() => { clearLastProjectMethodRun(project.id, lastEngineRun.runId); setLastEngineRun(null); }} /> : null}
      {(view === 'list' || view === 'samples') && !scoped && hasRoleEdits ? <button className={`${BUTTON} w-fit`} type="button"
        onClick={() => { setRoleReturnView(view); setView('role'); }}>{ROLE_COPY.open}</button> : null}
      <input accept=".json,application/json" className="hidden" data-project-method-file-input="true"
        onChange={event => void handleLookFilePicked(event.currentTarget.files?.[0])} ref={fileInputRef} tabIndex={-1} type="file" />
      {(back && !backInTitleBar) || stepTrailIndex !== undefined ? <div className="flex min-h-7 flex-wrap items-center gap-x-5 gap-y-2" data-project-method-step-header="true">
      {back && !backInTitleBar ? backControl : null}
      {stepTitle ? <span aria-hidden="true" className="min-w-0 truncate text-[15px] font-semibold text-primary" data-project-method-step-title="true">{stepTitle}</span> : null}
      {stepTrailIndex !== undefined ? <ProjectMethodStepTrail current={stepTrailIndex} /> : null}
      <span className="flex-1" />
      </div> : null}

      {/* Over the step, not under it: below a long list or a sample grid nobody would see it. Check says it in its footer. */}
      {message && view !== 'proof' ? <p aria-live="polite" className="text-[12px] text-primary" data-project-methods-message="true" role="status">{message}</p> : null}
      {view === 'list' || view === 'proof' || view === 'teach-step' ? <ObjectModelNeedLine need={trialNeed}
        onAgain={view === 'proof' ? tryWithModel : undefined} /> : null}

      {view === 'list' || (view === 'teach-step' && teachStepContext?.returnTo === 'list') ? <div hidden={view !== 'list'}><section aria-labelledby="project-methods-saved" className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="focus-ring rounded text-[13px] font-semibold text-primary" data-project-method-step-heading id="project-methods-saved" tabIndex={-1}>{COPY.savedTitle}</h3>
          {!newPhotoLimit ? <div className="flex flex-wrap gap-2">
            {methodJobs.length > 0 && !fixedScope ? <button className={BUTTON} disabled={!reviewSelectionReady || !recentReviewId} onClick={() => {
              if (!recentReviewId) return;
              setJobId(recentReviewId); setView('review'); onReviewJob?.(recentReviewId);
            }} type="button">{COPY.reviewTitle}</button> : null}
            <LookResultsReviewMenu side="bottom" triggerClassName={GHOST} triggerDataAttribute="data-project-method-import-menu" triggerLabel={COPY.importMenu} items={[
              { key: 'other-projects', label: COPY.useOtherProjectLook, dataAttribute: 'data-project-method-other-projects', onSelect: openOtherProjects },
              { key: 'look-file', label: COPY.openLookFile, dataAttribute: 'data-project-method-open-look-file', opensDialog: false, onSelect: pickLookFile },
            ]} />
            <button className={primaryApplyId ? BUTTON : PRIMARY} disabled={!!fixedScope && fixedScope.length < 3} onClick={() => { setPendingCandidate(null); setImportedLook(null); setReproof(null); setBase(null); setAuthoredSettings(null); setInventory(null); setSizeChoice(null); handSettingsEdited.current = false; lookEdits.current = { knobs: false, margin: false }; setMarginEdited(false); setSettings(NEW_LOOK_SETTINGS); setManualSamples(null); resetProof(); setView('samples'); }} type="button">{COPY.newMethod}</button>
          </div> : null}
        </div>
        {fixedScope ? <p className="text-[12px] text-secondary">{COPY.runSelection(fixedScope.length)}{fixedScope.length < 3 ? ` · ${COPY.tooFewInGroup}` : ''}</p> : null}
        {methodJobs.length > 0 && !fixedScope && reviewSelectionFailed ? (
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-secondary" data-project-method-review-lookup-failed="true" role="status">
            <span>{COPY.reviewLookupFailed}</span>
            <button className={BUTTON} onClick={() => setReviewLookupAttempt(count => count + 1)} type="button">
              {COPY.retryReviewLookup}
            </button>
          </div>
        ) : null}
        {loadMessage ? <p className="text-[12px] text-primary" role="status">{loadMessage}</p> : null}
        {unavailableCount > 0 ? <p className="text-[12px] text-primary" role="status">{COPY.newerVersionLooks(unavailableCount)}</p> : null}
        {unreadableCount > 0 ? <p className="text-[12px] text-primary" role="status">{COPY.unreadableLooks(unreadableCount)}</p> : null}
        {saved && !saved.length && !unavailableCount && !unreadableCount && !loadMessage ? <LooksFromOtherProjects offered={!newPhotoLimit && !fixedScope} busy={proofBusy} onSelect={look => void chooseOtherProjectLook(look)} projectId={project.id} /> : null}
        <DeletedLooks offered={!newPhotoLimit && !fixedScope} onRestored={async () => { onLooksChanged?.(); await rereadSaved(true); }}
          onUndoDone={() => setUndoDeletion(null)} projectId={project.id} savedLook={savedLookMenuTrigger} undoDeletion={undoDeletion}>
        {unavailableCount + unreadableCount > 0 && !newPhotoLimit && !fixedScope ? <UnreadableLooks project={project}
          onRemoved={deletionId => { setUndoDeletion(deletionId); onLooksChanged?.(); void rereadSaved(true); }} /> : null}
        <ul className="grid gap-2">
          {(savedLooks ?? []).map(method => {
            const latest = method.versions.at(-1)!;
            const applyIsPrimary = method.methodId === primaryApplyId;
            const progress = coverage?.get(method.methodId);
            const newPhotoIds = newPhotoIdsFor(method.methodId);
            const waitingCount = waitingPhotoIdsFor(method.methodId).length;
            const uncoveredInNotice = newPhotoLimit ? progress?.newPhotoIds.filter(id => newPhotoLimit.has(id)) : undefined;
            const titleId = `project-method-saved-title-${method.methodId}`;
            const savedSettingsRaw = handBuiltSettingsOf(latest.version);
            const proofMargin = latest.proof.parameters?.margin;
            const savedSettings = savedSettingsRaw
              ? (typeof proofMargin === 'number' ? { ...savedSettingsRaw, margin: proofMargin } : savedSettingsRaw)
              : null;
            const rowMenuItems: LookResultsReviewMenuItem[] = !newPhotoLimit && !fixedScope ? [
              ...(!latest.stale && savedSettings && latest.version.definition.schema === 'general-image-method-v6' ? [{
                key: 'edit-look',
                label: EDIT_COPY.editLook,
                title: EDIT_COPY.editLookHelp,
                dataAttribute: 'data-project-method-edit-look',
                onSelect: () => editLookSettings(method, latest, true),
              }] : []),
              ...(!latest.stale ? [{
                key: 'rename',
                label: COPY.rename,
                dataAttribute: 'data-project-method-rename',
                onSelect: () => setRenaming({ method, name: method.name }),
              }] : []),
              ...(!latest.stale && __AGENTIC_PROVIDERS__ && projectPhotoIds.length >= 6 && latest.version.definition.schema === 'general-image-method-v6' ? [{
                key: 'teach-step',
                label: TEACH_COPY.teachStepAction,
                disabled: Boolean(updatingStep || removingMarginMark),
                dataAttribute: 'data-project-method-teach-step',
                onSelect: () => {
                  openTeachFromSaved(method, savedLookMenuTrigger(method.methodId));
                },
              }] : []),
              {
                key: 'versions',
                label: expanded === method.methodId ? COPY.manageVersionsHide : COPY.manageVersions,
                dataAttribute: 'data-project-method-versions',
                opensDialog: false,
                onSelect: () => setExpanded(expanded === method.methodId ? null : method.methodId),
              },
              ...(progress && (progress.kept > 0 || progress.prepared > 0) ? [{
                key: 'proof-sheet',
                label: PROOF_SHEET_COPY.launch,
                dataAttribute: 'data-project-method-proof-sheet',
                onSelect: () => setProofSheetMethod(method),
              }] : []),
              ...(progress && progress.kept > 0 && onExportKept ? [{
                key: 'export-kept',
                label: COPY.exportKept,
                dataAttribute: 'data-project-method-export-kept',
                onSelect: () => {
                  if (exportingLook.current) return;
                  exportingLook.current = true;
                  void readProjectMethodKeptPhotoIds(project, method.methodId, automationJobsDatabase)
                    .then(ids => {
                      if (!live.current || ids.length === 0) return;
                      const definition = latest.version.definition;
                      const hasTransparency = isTransparentLookBackground(
                        definition.schema === 'general-image-method-v6' ? definition.artifact.targetProfile.background : undefined,
                      );
                      onExportKept(ids, method.name, hasTransparency);
                    })
                    .finally(() => { exportingLook.current = false; });
                },
              }] : []),
              {
                key: 'save-file',
                label: COPY.saveLookFile,
                dataAttribute: 'data-project-method-save-file',
                opensDialog: false,
                onSelect: () => void saveLookToFile(method, latest),
              },
              { key: 'delete-look', label: DELETE_LOOK_COPY.launch, danger: true, dataAttribute: 'data-project-look-delete', onSelect: () => setDeletingLook(method) },
            ] : [];
            // An "Apply to N …" button already says how many photos are new or waiting, so the status line leaves them out.
            const rowApplyCounts = !latest.stale && !fixedScope
              && (newPhotoLimit ? coverage !== null && Boolean(uncoveredInNotice?.length) : Boolean(newPhotoIds?.length));
            const shown = progress?.keptPhotoIds && progress.runPhotoIds
              ? lookKeptCounts({ documents: project.documents, keptPhotoIds: progress.keptPhotoIds, runPhotoIds: progress.runPhotoIds, fixKinds })
              : { kept: progress?.kept ?? 0, leftOut: 0 };
            const metaParts = [
              COPY.version(latest.version.version),
              progress ? COPY.coverage(shown.kept, progress.total, progress.prepared,
                rowApplyCounts ? 0 : newPhotoIds?.length ?? 0, rowApplyCounts ? 0 : waitingCount, shown.leftOut) : '',
            ].filter(Boolean);
            const settingsLine = [
              method.sourceProjectName ? COPY.fromProject(method.sourceProjectName) : '',
              savedSettings ? projectMethodSettingsSummary(savedSettings) : '',
            ].filter(Boolean).join(' · ');
            return <li className="group grid gap-2 rounded bg-panel-raised p-3" data-project-method-saved={method.methodId} key={method.methodId}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <SavedLookThumbnail parameters={latest.proof.parameters} src={latest.samplePreviewDataUrl} version={latest.version} />
                <div className="min-w-[12rem] flex-1">
                  <p className="truncate text-[13px] font-medium text-primary" id={titleId}>{method.name}</p>
                  <p className="truncate text-[11px] tabular-nums text-secondary" data-project-method-saved-meta="true">
                    {metaParts.map((part, index) => <span key={part}>{index > 0 ? ' · ' : ''}<span>{part}</span></span>)}</p>
                  {/* Always one line, never a hover reveal: a row that grows on hover makes the rows below it jump. */}
                  <div className="grid min-w-0" data-project-method-saved-details="true">
                    {settingsLine ? <p className="truncate text-[11px] text-secondary" data-project-method-saved-summary="true" title={settingsLine}>{settingsLine}</p> : null}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {latest.stale ? !fixedScope && <button aria-describedby={titleId} className={TINTED} onClick={() => void retryStale(method, latest)} type="button">{COPY.retryStaleLook}</button> : fixedScope ? (
                    !newPhotoLimit && fixedScope.length > 0 ? <button aria-describedby={titleId} className={applyIsPrimary ? PRIMARY : TINTED} onClick={() => { pendingAutoNewScope.current = false; setRunScope('selection'); setRunTarget(latest); setView('run'); }} type="button">{COPY.applySelected}</button> : null
                  ) : newPhotoLimit ? (
                    coverage === null ? (
                      <span className="text-[12px] text-secondary" data-project-method-coverage-loading="true" role="status">
                        {COPY.checkingLookCoverage}
                      </span>
                    ) : uncoveredInNotice?.length ? <button aria-describedby={titleId} className={PRIMARY} onClick={() => {
                      pendingAutoNewScope.current = false;
                      setRunTarget({ ...latest, newPhotoIds: uncoveredInNotice });
                      setView('run');
                    }} type="button">
                      {uncoveredInNotice.length === newPhotoIds?.length ? COPY.applyNew(uncoveredInNotice.length) : COPY.applyWaiting(uncoveredInNotice.length)}
                    </button> : (
                      <span className="text-[12px] text-secondary" data-project-method-already-covered="true">
                        {COPY.alreadyCoversNewPhotos}
                      </span>
                    )
                  ) : <>
                    {!latest.stale && savedSettings && latest.version.definition.schema === 'general-image-method-v6'
                      ? <button aria-describedby={titleId} className={BUTTON} data-project-method-edit-look-button="true" onClick={() => editLookSettings(method, latest, true)} title={EDIT_COPY.editLookHelp} type="button">{EDIT_COPY.editLook}</button> : null}
                    {newPhotoIds?.length ? <button aria-describedby={titleId} className={applyIsPrimary ? PRIMARY : TINTED} onClick={() => openRun(method.methodId, latest, 'new')} type="button">
                      {COPY.applyNew(newPhotoIds.length)}
                    </button> : null}
                    <button aria-describedby={titleId} className={newPhotoIds?.length ? BUTTON : applyIsPrimary ? PRIMARY : TINTED} onClick={() => openRun(method.methodId, latest)} type="button">{COPY.apply}</button>
                  </>}
                  <LookResultsReviewMenu ariaDescribedBy={titleId} triggerClassName={GHOST} items={rowMenuItems} side="bottom" triggerDataAttribute="data-project-method-saved-menu" />
                </div>
              </div>
              {renaming?.method.methodId === method.methodId ? renameForm(true) : null}
              {/* No Go Back: making an earlier version current saves a successor and runs a new proof; nothing here may start that. */}
              <LookChangeLine kept={keptToRedoByLook.get(method.methodId) ?? 0} />
              {latest.stale ? <p className="text-[12px] text-secondary">{COPY.editorUpdatedLook}</p> : null}
              {latest.version.definition.schema === 'general-image-method-v6' ? (
                <ProjectMethodCapabilitySteps
                  approvedMarginMarks={
                    typeof latest.version.definition.artifact.marginText === 'object'
                      ? latest.version.definition.artifact.marginText.marks
                      : []
                  }
                  busyKey={
                    updatingStep?.methodId === method.methodId
                      ? updatingStep.key
                      : removingMarginMark?.methodId === method.methodId
                        ? `remove-mark:${removingMarginMark.sha256}`
                        : updatingStep || removingMarginMark
                          ? 'other'
                          : null
                  }
                  capabilities={latest.version.definition.artifact.capabilities ?? []}
                  capabilityProofs={latest.capabilityProofs}
                  capabilityUpdatedAt={latest.capabilityUpdatedAt}
                  error={
                    stepUpdateError?.methodId === method.methodId
                      ? stepUpdateError.message
                      : removeMarginMarkError?.methodId === method.methodId
                        ? removeMarginMarkError.message
                        : null
                  }
                  lookVersion={latest.version.version}
                  marginMarksScope="saved"
                  methodId={method.methodId}
                  onEditCapability={__AGENTIC_PROVIDERS__ && !newPhotoLimit && !fixedScope && projectPhotoIds.length >= 6
                    ? (capabilityId, opener) => openTeachFromSaved(method, opener, capabilityId) : undefined}
                  onRemoveCapability={capabilityId => void updateSavedCapability(method, capabilityId, { kind: 'remove' })}
                  onRemoveMarginMark={sha256 => void removeSavedApprovedMarginMark(method, sha256)}
                  onToggleCapability={(capabilityId, enabled) => void updateSavedCapability(method, capabilityId, { kind: 'toggle', enabled })}
                  proofSampleCount={latest.proof.trials.length}
                  readOnly={latest.stale}
                />
              ) : null}
              {expanded === method.methodId ? <div className="grid gap-1 border-t border-hairline pt-2" data-project-method-versions-list="true">
              <p className="text-[11px] font-medium text-secondary">{COPY.versions}</p>
              <ul className="grid gap-1">
                {/* Newest first: the current version leads and the ones to go back to follow it. */}
                {[...method.versions].reverse().map(entry => <li className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-primary" key={entry.version.contentDigest}>
                  {/* The name shows only when this version was saved under another name than the look's current one. */}
                  <span>{entry.version.definition.name !== method.name ? `${entry.version.definition.name} · ` : ''}{COPY.version(entry.version.version)} · {COPY.provenOn(entry.proof.trials.length)}
                    {entry.stale ? ` · ${COPY.earlierVersion}` : ''}</span>
                  <span className="flex items-center gap-1.5">
                    {/* The newest version is the row's own Apply…, so its line says Current instead of a second Apply. */}
                    {entry === latest ? <span className="text-[12px] text-secondary">{COPY.currentVersion}</span>
                      : !latest.stale || !entry.stale ? <button className={BUTTON} onClick={() => {
                      if (entry.stale) void retryStale(method, entry);
                      else openRun(method.methodId, entry);
                    }} type="button">
                      {entry.stale ? COPY.retryStaleLook : COPY.applyVersion(entry.version.version)}
                    </button> : null}
                    {/* The only version is the look itself, so it goes to Recently deleted like any deleted look. */}
                    <button className={DANGER_GHOST} onClick={() => { if (method.versions.length > 1) setDeleting(entry.version); else setDeletingLook(method); }} type="button">{COPY.deleteVersion}</button>
                  </span>
                </li>)}
              </ul></div> : null}
            </li>;
          })}
        </ul>
        </DeletedLooks>
        {savedGroupState ? <ProjectMethodUncoveredSizeGroups documentById={documentById} donorName={savedGroupState.donor.name}
          donorSize={savedGroupState.donor.size} groups={savedGroupState.uncovered}
          onStartGroup={group => startGroupFromDonor(group, savedGroupState.donor.settings)} /> : null}
        {renaming && !savedLooks?.some(method => method.methodId === renaming.method.methodId) ? renameForm(false) : null}
      </section></div> : null}

      {view === 'other-projects' ? <ProjectMethodOtherProjectsView busy={proofBusy} failed={otherLooksFailed} looks={otherLooks}
        onSelect={look => void chooseOtherProjectLook(look)} /> : null}

      {/* Tiles sit on the dialog tone: no section box around the picker (one border level). */}
      {view === 'samples' ? <section aria-labelledby="project-methods-samples" className="grid gap-3">
        {/* One toolbar row: the instruction on the left, Find and Open a Look File on the right. */}
        <div className="flex flex-wrap items-center justify-between gap-2" data-project-method-sample-toolbar="true">
          <h3 className="focus-ring sr-only" data-project-method-step-heading id="project-methods-samples" tabIndex={-1}>{COPY.samplesTitle}</h3>
          {!choosingSizeGroup ? <p className="min-w-0 text-[13px] text-primary">{COPY.samplesHelp} <span className="text-secondary">{samplesScopeText}.</span></p> : null}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {orderedSampleOptions.length > 0 && scopeIds.length >= 3 && !choosingSizeGroup ? <>
              {sampleQuery.trim() ? <span className="text-[11px] text-secondary" role="status">
                {shownSampleOptions.length ? FIND_COPY.matches(shownSampleOptions.length, orderedSampleOptions.length) : FIND_COPY.noMatch}
              </span> : null}
              {/* Clear sits inside the field, so typing never moves the toolbar. */}
              <div className="relative w-[280px] max-w-full">
              <input aria-label={FIND_COPY.label} autoComplete="off" className={TEXT_FIELD_CLASS.dialog + ' pl-2 pr-8'}
                id="project-method-sample-find" onChange={event => setSampleQuery(event.target.value)} placeholder={FIND_COPY.placeholder}
                {...(sampleQuery ? { [DRAFT_ACTIVE_ATTRIBUTE]: 'true' } : {})}
                onKeyDown={event => {
                  // The first Esc empties the field; with nothing typed it reaches the dialog.
                  if (event.key !== 'Escape' || !sampleQuery || event.nativeEvent.isComposing) return;
                  event.stopPropagation();
                  setSampleQuery('');
                }}
                ref={sampleFind} type="text" value={sampleQuery} />
              {sampleQuery ? <button aria-label={FIND_COPY.clear} className="focus-ring absolute right-1 top-1 grid h-6 w-6 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
                onClick={() => { setSampleQuery(''); sampleFind.current?.focus(); }} type="button"><X aria-hidden="true" className="h-3.5 w-3.5" /></button> : null}
              </div>
            </> : null}
            {!reproof && !importedLook && !pendingCandidate && !keptTrials.length && !newPhotoLimit ? <button className={BUTTON} onClick={pickLookFile} type="button">{COPY.openLookFile}</button> : null}
          </div>
        </div>
        {saved && !reproof && !importedLook && !pendingCandidate && !keptTrials.length && !newPhotoLimit ? <ProjectMethodBackupLooksBar key={project.id}
          disabled={proofBusy || trialProgress !== null} onStart={look => applyImportedLook(look, 'list')} projectId={project.id}
          savedNames={saved.map(method => method.name)} /> : null}
        {!reproof && !importedLook && !pendingCandidate && !keptTrials.length && !newPhotoLimit ? <ProjectMethodBrandKitBar disabled={proofBusy || trialProgress !== null}
          onStart={look => applyImportedLook(look, 'list')} projectCreatedAt={project.createdAt} projectId={project.id} /> : null}
        {choosingSizeGroup ? <ProjectMethodMixedSizesPrompt documentById={documentById} onChooseGroup={startWithGroup}
          onUseOneSize={chooseOneSizeForAll} split={sizeSplit} /> : <>
          {sizeChoice?.kind === 'group' && sizeChoice.fromSavedList ? <p className="text-[12px] text-primary">
            {projectMethodSettingsSummary(settings)}
          </p> : null}
          {importedLook ? <ProjectMethodImportedBanner canShowActions={!keptTrials.length && scopeIds.length >= 3}
            canTry={Boolean(selection?.canTry) && !startingTrial} canTryDirectly={canTryImportedDirectly}
            lightingLeftOut={importedLook.lightingLeftOut} partsLeftOut={importedLook.partsLeftOut} maxEnlargementDefaulted={importedLook.maxEnlargementDefaulted} name={importedLook.name}
            onChangeSettings={() => { pinSamples(); setImportedLook({ ...importedLook, editedSettings: true }); setView('request'); }}
            onTry={continueFromSamples} settingsSummary={projectMethodSettingsSummary(settings)}
            sourceProjectName={importedLook.sourceProjectName} /> : null}
          {pendingCandidate ? <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12px] text-primary">
              {COPY.chooseSamplesToRename}
            </p>
            {!keptTrials.length && scopeIds.length >= 3 ? <button className={PRIMARY} disabled={!selection?.canTry || startingTrial}
              onClick={() => void tryPendingCandidate()} type="button">{waitingForLogos ? COPY.checkingLogosBeforeTry : COPY.tryOnSamples}</button> : null}
          </div> : null}
          {reproof ? <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12px] text-primary">{reproof.next
              ? reproof.next.provenance.model === 'on-device' ? projectMethodSettingsSummary(reproof.settings) : COPY.retrySavedSettings(reproof.settings.name)
              : COPY.retryNeedsSetup}</p>
            {!keptTrials.length && scopeIds.length >= 3 ? <button className={PRIMARY} disabled={!selection?.canTry || startingTrial}
              onClick={continueFromSamples} type="button">{reproof.next ? (waitingForLogos ? COPY.checkingLogosBeforeTry : COPY.tryOnSamples) : COPY.retrySetUp}</button> : null}
          </div> : null}
          {base && versionSlotBlocked ? (
            <ProjectMethodVersionQuotaNotice
              base={base}
              disabled={proofBusy || startingTrial}
              mode="before-trial"
              onDeleteVersion={setDeleting}
            />
          ) : null}
          {sampleSizeMix || logosNotChecked || smallerShown || shrunkShown || sizeChoice?.kind === 'all' || fewFindable || sharedReason
            ? <ul aria-label={COPY.sampleNotesLabel} className="grid gap-1.5" data-project-method-sample-notes="true">
              {sampleSizeMix ? <SampleNote>{sampleSizeMix}</SampleNote> : null}
              {sharedReason ? <SampleNote warn><span data-project-method-sample-shared-reason="true">{COPY.sampleSharedNeedsCheck(sharedReason.count, sharedReason.reason)}</span></SampleNote> : null}
              {fewFindable ? <SampleNote>{COPY.fewFindableSamples}</SampleNote> : null}
              {logosNotChecked ? <SampleNote><span data-project-method-brand-marks="not-checked">{COPY.logosNotCheckedTooFew}</span></SampleNote> : null}
              {smallerShown ? <SampleNote><SmallerPhotosNotice onSelect={selectSmaller} photos={pickerSmaller} size={pickerSize} /></SampleNote> : null}
              {shrunkShown ? <SampleNote><MuchSmallerResultNotice onSelect={selectSmaller} photos={pickerShrunk} size={pickerSize} /></SampleNote> : null}
              {sizeChoice?.kind === 'all' ? <SampleNote><div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {sampleOtherSizeCount ? <span>{COPY.mixedSizesOthers(sampleOtherSizeCount)}</span> : null}
                <button className={BUTTON} onClick={() => { setInventory(null); setManualSamples(null); setSizeChoice(null); }} type="button">
                  {COPY.makeLookForEachSize}
                </button>
              </div></SampleNote> : null}
            </ul> : null}
          {markSet?.templates.length ? (
            <ProjectMethodDetectedMarks
              forecast="match"
              markSet={markSet}
              scopeLabel={markScopeLabel}
            />
          ) : null}
          {scopeIds.length < 3 ? <p className="text-[12px] text-primary">{COPY.tooFewPhotos}</p> : <>
            {(!currentInventory || currentInventory.pending.length > 0) ? <p className="text-[12px] text-secondary" role="status">{COPY.reading(options?.length ?? 0, scopeIds.length)}</p> : null}
            <ul className={`grid gap-3 ${sampleGridClass(shownSampleOptions.length)}`} onKeyDown={event => {
              if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
              const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-project-method-sample-option]'));
              const index = buttons.findIndex(button => button === event.target);
              if (index < 0) return;
              const key = event.key;
              if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return;
              event.preventDefault();
              const columns = getComputedStyle(event.currentTarget).gridTemplateColumns.trim().split(/\s+/).length;
              const next = key === 'Home' ? 0 : key === 'End' ? buttons.length - 1 : gridArrowIndex(index, key, columns, buttons.length);
              buttons[next]?.focus();
            }}>
              {shownSampleOptions.map(option => {
                const id = option.sample.id, chosen = samples.includes(id), ref = documentById.get(id);
                const { hasPreview } = option;
                const note = sampleNotes.get(id) ?? null;
                const noteId = `project-method-sample-note-${id}`;
                const suggestedHere = suggestedIds.has(id);
                const unavailable = !hasPreview;
                const title = ref?.title ?? id;
                // Every flagged tile says the same short word; a shared reason is spelled out once above the grid.
                const markWord = note?.kind === 'checking' ? COPY.sampleChecking
                  : note?.kind === 'unchecked' ? COPY.sampleCheckUnavailableShort
                    : note ? COPY.sampleNeedsCheckShort : null;
                return <li className="min-w-0" key={id}><button aria-describedby={note ? noteId : undefined} aria-label={COPY.chooseSample(title)} aria-pressed={chosen}
                  className="focus-ring group grid h-full w-full min-w-0 content-start gap-1.5 rounded-floating p-1 text-left transition-colors duration-150 ease-pro hover:bg-control-fill-hover"
                  data-project-method-sample-option={id}
                  onFocus={() => setFocusedSampleId(id)} tabIndex={id === sampleTabStop ? 0 : -1}
                  onClick={() => setManualSamples(chosen ? samples.filter(item => item !== id) : [...samples, id])} type="button">
                  <span className={`relative grid aspect-square w-full place-items-center overflow-hidden rounded-floating bg-control-fill ${chosen ? 'ring-[3px] ring-accent ring-offset-2 ring-offset-elevated' : 'ring-1 ring-hairline group-hover:ring-control-track'}`}>
                    {hasPreview ? <LibraryThumbnailImage className="max-h-full max-w-full object-contain" fallback={null} value={ref?.thumbnail} wrapperClassName="flex h-full w-full items-center justify-center" /> : null}
                    {unavailable ? <span className="px-1 text-center text-[11px] text-secondary">{COPY.samplePreviewUnavailable}</span> : null}
                    {/* The check sits top-left like the project grid's: filled when chosen, an empty ring on hover or focus. */}
                    <span aria-hidden="true" className={`absolute left-2 top-2 grid h-6 w-6 place-items-center rounded-full transition-opacity duration-150 ${chosen
                      ? 'bg-action text-on-action shadow-sm ring-2 ring-white'
                      : 'border-2 border-white bg-black/25 opacity-0 shadow-sm group-hover:opacity-100 group-focus-visible:opacity-100'}`}
                      data-project-method-sample-check={chosen ? 'chosen' : 'available'}>
                      {chosen ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : null}
                    </span>
                  </span>
                  <ProjectMethodMiddleName className={`text-[12px] ${chosen ? 'font-medium text-primary' : 'text-secondary'}`} name={title} />
                  {/* Every tile reserves this line so rows are even; the whole note stays the button's description. */}
                  <span className="flex min-h-4 min-w-0 items-center gap-2 text-[11px] text-secondary">
                    {/* A suggestion is a word on the caption line, not a badge over the photo. */}
                    {suggestedHere ? <span className="shrink-0 font-medium text-accent">{COPY.suggested}</span> : null}
                    {note ? <span className="flex min-w-0 items-center gap-1" data-project-method-sample-status={note.kind} title={note.text}>
                      <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${note.kind === 'needs-check' ? 'bg-ask' : 'bg-secondary'}`} />
                      {/* When the short word is the whole note (Checking…), it is the description itself. */}
                      {markWord === note.text ? <span className="min-w-0 truncate" id={noteId}>{markWord}</span>
                        : markWord ? <span aria-hidden="true" className="min-w-0 truncate">{markWord}</span> : null}
                    </span> : null}
                    {note && markWord !== note.text ? <span className="sr-only" id={noteId}>{note.text}</span> : null}
                  </span>
                </button></li>;
              })}
            </ul>
          </>}
        </>}
      </section> : null}

      {view === 'request' ? <div className={liveStageShown ? 'grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(320px,440px)]' : 'contents'}>
      {base && versionSlotBlocked ? (
        <ProjectMethodVersionQuotaNotice
          base={base}
          className={liveStageShown ? 'lg:col-span-2' : ''}
          disabled={engineBusy || startingTrial}
          mode="before-trial"
          onDeleteVersion={setDeleting}
        />
      ) : null}
      <ProjectMethodRequest project={project} samples={samples} readSource={readSource} readSourceQuietly={readSourceWithoutPrompt}
        settings={settings} engineBusy={engineBusy} startingTrial={startingTrial} waitingForLogos={waitingForLogos} blockedReason={requestBlockedReason} localOnly={Boolean(reproof || fixedScope || (base && settingsFromTeach))}
        showLogoSettings={Boolean(base && settingsFromTeach)}
        capabilityProofs={reproof?.capabilityProofs ?? importedLook?.capabilityProofs ?? base?.versions.at(-1)?.capabilityProofs}
        capabilityUpdatedAt={base?.versions.at(-1)?.capabilityUpdatedAt}
        lookVersion={base?.versions.at(-1)?.version.version}
        proofSampleCount={base?.versions.at(-1)?.proof.trials.length}
        photoSize={photoDefaults.size} exactPhotoSize={Boolean(photoDefaults.size && sourcePhotos.length > 0 && sourcePhotos.every(photo => sameProjectMethodSize(photo, photoDefaults.size!)))}
        measuredMargin={automaticSettings && !marginEdited && photoDefaults.measured && Boolean(photoDefaults.size && sameProjectMethodSize(size, photoDefaults.size))}
        measuringMargin={measuringMargin}
        sampleCheckStatus={sampleCheckStatus}
        markScopeLabel={markScopeLabel}
        markSet={markSet}
        firstSample={documentById.get(samples[0] ?? '')}
        onUsePhotoSize={() => { lookEdits.current.knobs = true; followPhotoSize(); }} onLogosEdited={() => setLogosEdited(true)} sizeScope={sourcePhotos}
        onSettingsChange={editSettings} onTry={() => void tryOnSamples()} footerHost={requestFooterHost} onBusy={setEngineBusy} onRunChange={setLastEngineRun}
        lastRun={lastEngineRun} canUseAuthoredSettings={!sameHandSettings(settings, mappedSettings)}
        onUseOnDevice={() => applyAuthoredSettings(mappedSettings)}
        onReturnToResults={version && trials.length === samples.length && trials.length > 0 && trials.every(trial => samples.includes(trial.refId))
          ? () => setView('proof') : undefined}
        onAuthored={async (result, previews) => {
          // The engine is sent only the description: the person's size choices are written over its Look here.
          const authored = await newProjectMethodVersion(withPersonSizeChoice(result.method, settings), result.model);
          setAuthoredSettings(authored);
          if (!handSettingsEdited.current && !base && !reproof) {
            applyAuthoredSettings(withAuthoredSettings(settings, authored));
          }
          const current = base?.versions.at(-1)?.version;
          if (current?.contentDigest === authored.contentDigest) return 'matches-current';
          const next = current && base ? await successorProjectMethod(current, base.versions.map(v => v.version), authored) : authored;
          if (!next) return 'cannot-prepare';
          setLookName(settings.name.trim() || engineLookName(settings.request));
          setEngineBusy(false);
          void tryVersion(next, previews.map(preview => preview.refId), readConfirmedProjectMethodSource(previews, readSource), result.spend);
        }} />
      {liveStageShown ? <ProjectMethodLiveStage modelNeed={previewNeed} disabled={engineBusy} documents={documentById} preview={livePreview} samples={samples} settings={settings} /> : null}
      </div> : null}

      {view === 'proof' ? <section aria-labelledby="project-methods-proof" className={SECTION}>
        <h3 className="focus-ring sr-only" data-project-method-step-heading id="project-methods-proof" tabIndex={-1}>{COPY.proofTitle}</h3>
        {engineSpend ? <p className="text-[11px] text-secondary" role="status">{COPY.engineSpend(engineSpend)}</p> : null}
        <p className="text-[12px] text-secondary">{COPY.proofHelp}</p>
        {noSpareSample ? <p className="text-[12px] text-primary" id="project-method-no-spare-sample" role="status">
          {COPY.noSpareSample}{back === 'samples' ? ` ${COPY.noSpareSampleFixedLook}` : ''}
        </p> : null}
        {sampleCheckStatus && !allChosenChecked ? <p className="text-[12px] text-secondary" data-project-method-sample-readiness="true" role="status">{sampleCheckStatus}</p> : null}
        {trialProgress !== null ? <div className="flex flex-wrap items-center gap-2">
          <p className="text-[12px] text-primary" data-project-method-sample-progress="true" role="status">{COPY.trying(trialProgress, samples.length)}</p>
          <StepProgressBar done={trialProgress} label={COPY.trying(trialProgress, samples.length)} total={samples.length} />
          <button className={BUTTON} data-project-method-stop-trial="true" onClick={() => {
            stopTrial();
            const heading = Array.from(stepContent.current?.querySelectorAll<HTMLElement>('[data-project-method-step-heading]') ?? [])
              .find(node => !node.closest('[hidden]'));
            (heading ?? stepContent.current)?.focus({ preventScroll: true });
          }} type="button">{COPY.stopTrial}</button>
        </div> : null}
        {version && previousTrials.length && trialProgress === null ? <button className={`${PRIMARY} w-fit`} disabled={proofBusy}
          onClick={() => void tryVersion(version, samples, readSource, engineSpend, trials.filter(t => !previousTrials.includes(t.refId)), [])}
          type="button">{COPY.tryOtherSamples}</button> : null}
        <ul className="grid min-w-0 items-start gap-3 grid-cols-[repeat(auto-fill,minmax(min(100%,520px),1fr))]">
          {trials.map(trial => {
            let maskInspector: ProjectMethodSampleMaskInspector | undefined;
            const trialResult = trial.trial?.result;
            if (trialResult?.status === 'needs-check' && version?.definition.schema === 'general-image-method-v6') {
              const activeCaps = (version.definition.artifact.capabilities ?? []).filter(isMethodCapabilityBindingEnabled);
              const failedCap = trialResult.receipt.failedCapability;
              const preSubjectMask = activeCaps.find(cap => cap.stage === 'pre-subject' && cap.outputKind === 'exclusion-mask');
              const directMask = failedCap && (failedCap.outputKind === 'exclusion-mask' || failedCap.outputKind === 'subject-mask')
                ? activeCaps.find(cap => cap.capabilityId === failedCap.capabilityId)
                : undefined;
              const targetBinding = directMask ?? (
                (failedCap || trialResult.receipt.capabilityVerdicts?.some(v => !v.pass)) ? preSubjectMask : undefined
              );
              if (targetBinding) {
                const includeProductOverlap = Boolean(directMask && failedCap?.code === 'capability-mask-touched-product');
                maskInspector = {
                  toggleLabel: directMask ? COPY.cardMaskViewStep : COPY.cardMaskViewMargin,
                  includeProductOverlap,
                  loadMask: async () => {
                    const [openSandbox, { computeCapabilityMaskPreviewForPhoto }] = await Promise.all([
                      resolveBrowserCapabilitySandboxFactory(),
                      import('./projectMethodCapabilityMaskPreview'),
                    ]);
                    if (!openSandbox) return null;
                    const setRasters = targetBinding.inputKind === 'photo-and-set-summary'
                      ? await buildCapabilitySetRasters(projectMethodPhotos(project), doc => readSource(project, doc.id))
                      : null;
                    const opened = await openMethodCapabilitySessions([targetBinding], { openSandbox, setRasters });
                    try {
                      const session = opened.sessions.get(targetBinding.capabilityId);
                      if (!session) return null;
                      const source = await readSource(project, trial.refId);
                      return await computeCapabilityMaskPreviewForPhoto({ source, session, includeProductOverlap });
                    } finally {
                      await opened.close();
                    }
                  },
                };
              }
            }
            const cardFix = proofSampleFix(trial,
              { sizingFix, refused, retryWithSizingFix, markOverlapRefused, retryWithRemovedLogo, logoUncertainRefused, retryWithLogosKept });
            const substitute = substituteId && failedSuggestedTrials.includes(trial)
              ? checkedSubstitute
                ? { label: COPY.sampleSubstitute(sampleTitle(checkedSubstitute)), retry: () => trySubstitute(trial.refId, checkedSubstitute) }
                : { label: COPY.sampleSubstituteChecking }
              : undefined;
            return <ProjectMethodSampleCard accepted={decisions.get(trial.refId) === 'accepted'} busy={proofBusy || Boolean((sizingFix || markOverlapRefused.length > 0 || logoUncertainRefused.length > 0) && trialProgress !== null)} key={trial.refId}
              maskInspector={maskInspector}
              onAccept={button => { focusAcceptedCount(button); void acceptSamples([trial]); }} onReject={() => rejectSample(trial)}
              onReplace={sampleChangeLabel ? () => replaceSample(trial.refId) : undefined} replaceLabel={sampleChangeLabel ?? undefined}
              photo={documentById.get(trial.refId)} rejected={decisions.get(trial.refId) === 'rejected'} previousSettings={previousTrials.includes(trial.refId)}
              fix={cardFix} substitute={substitute} targetSize={methodSize(version)} trial={trial}
              waitingForDownload={downloadPromptOpen && trial.reason === COPY.sampleNeedsModel} />;
          })}
        </ul>
      </section> : null}

      {view === 'run' ? <section aria-labelledby="project-methods-run" className={SECTION}>
        <h3 className="focus-ring sr-only" data-project-method-step-heading id="project-methods-run" tabIndex={-1}>{COPY.runTitle}</h3>
        {!runTarget && !runProgress ? <WaitRows local className="" name="the saved Look" rows={5} status={COPY.loadingSavedLook} /> : null}
        {runTarget ? <>
          {/* The look reads as its row in Saved Looks does, so it is plainly the one that was chosen there. */}
          <div className="flex min-w-0 items-center gap-3" data-project-method-run-look="true">
            <SavedLookThumbnail parameters={runTarget.proof.parameters} src={runEntry?.samplePreviewDataUrl} version={runTarget.version} />
            <div className="min-w-0">
              <p className="truncate text-[13px] font-medium text-primary" title={runTarget.version.definition.name}>{runTarget.version.definition.name}</p>
              <p className="truncate text-[11px] tabular-nums text-secondary">{[
                COPY.version(runTarget.version.version), COPY.provenOn(runTarget.proof.trials.length),
                runSourceProject ? COPY.fromProject(runSourceProject) : '',
              ].filter(Boolean).join(' · ')}</p>
            </div>
          </div>
          {runTarget.version.definition.schema === 'general-image-method-v6' ? (
            <ProjectMethodCapabilitySteps
              approvedMarginMarks={
                typeof runTarget.version.definition.artifact.marginText === 'object'
                  ? runTarget.version.definition.artifact.marginText.marks
                  : []
              }
              capabilities={runTarget.version.definition.artifact.capabilities ?? []}
              capabilityProofs={runEntry?.capabilityProofs}
              capabilityUpdatedAt={runEntry?.capabilityUpdatedAt}
              lookVersion={runTarget.version.version}
              marginMarksScope="run"
              proofSampleCount={runTarget.proof.trials.length}
              readOnly
            />
          ) : null}
        </> : null}
        {runTarget?.stale ? <>
          <p className="text-[12px] text-secondary">{COPY.editorUpdatedLook}</p>
          {!fixedScope && !runTarget.offlineOnly && runMethod && runEntry ? <button className={`${PRIMARY} w-fit`} onClick={() => void retryStale(runMethod, runEntry)} type="button">{COPY.retryStaleLook}</button> : null}
        </> : <>
          {runScopeOptions.length === 1
            ? <p className="text-[12px] text-primary">{runScopeOptions[0]!.label}</p>
            : runScopeOptions.length > 1 ? <div className="grid gap-1" data-project-method-scope="true">
              {/* Always the vertical list: a segmented control sizes every cell to the longest label and overflows the column. */}
              <RadioGroup label={COPY.runScopeLabel} name="project-method-scope" value={effectiveRunScope}
                onValueChange={next => { pendingAutoNewScope.current = false; setRunScope(next as RunScope); }}
                options={runScopeOptions.map(({ scope, label }) => ({ value: scope, label }))} />
            </div> : null}
          {/* In the step, away from Apply: a double click there must not land on Download. */}
          {asksForModel ? <div className="focus-ring rounded" data-project-method-model-question="true" ref={modelQuestion} tabIndex={-1}>
            <ObjectModelAsk onReady={() => { dismissModelAsk(); void run(watchAsked.current); }}
              onNotNow={() => { applyWithoutModel(); void run(watchAsked.current); window.setTimeout(() => applyButton.current?.focus()); }} />
          </div> : appliesWithoutModel ? <p className="text-[12px] text-secondary" role="status">{OBJECT_MODEL_ASK_COPY.applyWithout}</p> : null}
          {scopedRunIds ? <p className="text-[12px] text-primary">{scopedRunIds.length
            ? runTarget?.retryPhotoId
              ? COPY.runAgainPhoto(documentById.get(runTarget.retryPhotoId)?.title ?? runTarget.retryPhotoId)
              : fixedScope ? COPY.runSelection(scopedRunIds.length)
                : newPhotos?.waitingToTry ? PROJECT_CARD_COPY.tryPhotoScope(scopedRunIds.length)
                : [scopedArrivals > 0 ? COPY.runNew(scopedArrivals) : null,
                  scopedRunIds.length > scopedArrivals ? COPY.runWaiting(scopedRunIds.length - scopedArrivals) : null].filter(Boolean).join(' · ')
            : COPY.newScopeUnavailable}</p> : null}
          <LookChangeLine handEdited={applyKeptHandEdited} kept={applyKeptToRedo} />
          {/* The same notes list as Choose Samples; the kept-photos line above stays on its own, never one note among several. */}
          {!runProgress && (runTooLarge.length > 0 || runSmallerShown || runSizeMix || runOtherSizeCount > 0 || runShrunkShown)
            ? <ul aria-label={COPY.sampleNotesLabel} className="grid gap-1.5" data-project-method-run-notes="true">
              {runTooLarge.length > 0 ? <SampleNote>{COPY.runTooLargeOriginals(runTooLarge.length)}</SampleNote> : null}
              {runSmallerShown ? <SampleNote><SmallerPhotosNotice onSelect={selectSmaller} photos={runSmaller} size={runSize} /></SampleNote> : null}
              {runSizeMix ? <SampleNote>{runSizeMix}</SampleNote> : null}
              {runOtherSizeCount > 0 ? <SampleNote>{COPY.mixedSizesOthers(runOtherSizeCount)}</SampleNote> : null}
              {runShrunkShown ? <SampleNote><MuchSmallerResultNotice onSelect={selectSmaller} photos={runShrunk} size={runSize} /></SampleNote> : null}
            </ul> : null}
          {runProgress ? <div className="flex flex-wrap items-center gap-2">
            <p className="text-[12px] text-primary" role="status">
              {runProgress.controller.signal.aborted ? COPY.runStopping
                : runProgress.done === runProgress.total ? COPY.starting : COPY.reading(runProgress.done, runProgress.total)}
            </p>
            {!runProgress.controller.signal.aborted && runProgress.done < runProgress.total
              ? <StepProgressBar done={runProgress.done} label={COPY.reading(runProgress.done, runProgress.total)} total={runProgress.total} /> : null}
            {runProgress.done < runProgress.total ? <button className={BUTTON} disabled={runProgress.controller.signal.aborted}
              onClick={() => stopProjectMethodRunIntake(project.id)} type="button">{COPY.stopRun}</button> : null}
          </div> : null}
        </>}
      </section> : null}

      {/* Teach temporarily hides Review so comparisons and expanded groups are still there on return. */}
      {(view === 'review' || (view === 'teach-step' && teachStepContext?.returnTo === 'review')) && jobId ? <div hidden={view !== 'review'}>
        <LookResultsReview actions={actions} fixKinds={fixKinds} footerHost={view === 'review' ? reviewFooterHost : null}
          initialSection={focusAfterRefId ? 'checks' : jobId === reviewJobId ? reviewSection : undefined}
          together={jobId === reviewJobId && reviewTogether === true}
          focusAfterRefId={focusAfterRefId}
          focusRefId={jobId === reviewJobId && reviewSection === 'checks' ? reviewPhotoId : undefined}
          jobId={jobId} key={reviewRevision} onDone={onClose} onExportKept={onExportKept} onExportReviewed={onExportReviewed} onOpenInAsk={onOpenInAsk} project={project}
          onOpenInEditor={onOpenInEditor ? (refId, opener) => {
            rememberProjectMethodReturn(project.id, { jobId, afterRefId: refId });
            onOpenInEditor(refId, opener);
          } : undefined}
          onStopRun={async () => (await coordinator.requestJobControl(jobId, 'cancel')).status === 'updated'}
          onApplyAgain={reviewedPlan?.projectMethod ? (id, operationId) => void applyAgain(id, operationId) : undefined}
          onRetryChangedPhoto={reviewedPlan?.projectMethod ? id => void applyAgain(id) : undefined}
          onApplyUpdatedLook={
            !fixedScope && reviewedMethod && reviewedMethod.versions.at(-1) && !reviewedMethod.versions.at(-1)!.stale
              ? () => {
                  const latestEntry = reviewedMethod.versions.at(-1)!;
                  onReviewJob?.(null);
                  openRun(reviewedMethod.methodId, latestEntry);
                }
              : undefined
          }
          onLookSaved={() => { onLooksChanged?.(); void rereadSaved(true); }}
          onRetryStaleLook={!fixedScope && !reviewedPlan?.projectMethod?.offlineOnly && reviewedMethod && reviewedVersion ? () => void retryStale(reviewedMethod, reviewedVersion) : undefined}
          onTurnOffStep={
            reviewedMethod && !reviewedMethod.versions.at(-1)?.stale
              ? capabilityId => void updateSavedCapability(reviewedMethod, capabilityId, { kind: 'toggle', enabled: false })
              : undefined
          }
          savedMethod={reviewedMethod ?? null}
          staleLookUnavailable={saved !== null && !reviewedVersion}
          turningOffCapabilityId={updatingStep && reviewedMethod && updatingStep.methodId === reviewedMethod.methodId ? updatingStep.capabilityId : null}
          onSelectInProject={selectSmaller}
          onTeachStep={__AGENTIC_PROVIDERS__ && !newPhotos && reviewedMethod ? ({ group, readyPhotoIds, opener }) => {
            teachStepOpener.current = opener;
            setTeachStepContext({ returnTo: 'review', savedMethod: reviewedMethod, group, readyPhotoIds });
            setView('teach-step');
          } : undefined}
          onTryGroupAgain={!newPhotos ? tryGroupWithOtherSettings : undefined}
          onRetryGroupSameLook={reviewedVersion && !reviewedVersion.stale ? ids => {
            pendingAutoNewScope.current = false;
            setRunTarget({
              ...reviewedVersion,
              ...(reviewedPlan?.projectMethod?.browserOnly ? { browserOnly: true } : {}),
              ...(reviewedPlan?.projectMethod?.offlineOnly ? { offlineOnly: true } : {}),
              newPhotoIds: ids,
            });
            setMessage(null);
            setView('run');
            onReviewJob?.(null);
          } : undefined}
          onRunRest={!fixedScope && !newPhotos && !reviewedPlan?.projectMethod?.offlineOnly && reviewedVersion && !reviewedVersion.stale ? ids => {
            pendingAutoNewScope.current = false; setRunTarget({ ...reviewedVersion, browserOnly: reviewedPlan?.projectMethod?.browserOnly, newPhotoIds: ids });
            setMessage(null); setView('run'); onReviewJob?.(null);
          } : undefined}
          onChangeSettings={!newPhotos && !scopedRunIds && (!scoped || reviewedVersion?.version.provenance.model === 'on-device') && reviewedVersion && handBuiltSettingsOf(reviewedVersion.version) ? editReviewedSettings : undefined} />
      </div> : null}

      {__AGENTIC_PROVIDERS__ && view === 'teach-step' && teachStepContext && LazyProjectMethodTeachStep ? (
        <Suspense fallback={<WaitRows className="" name="the saved Look" rows={5} status={COPY.loadingSavedLook} />}>
          <LazyProjectMethodTeachStep
            editingStep={teachStepContext.returnTo === 'list' ? teachStepContext.editingStep : undefined}
            group={teachStepContext.returnTo === 'review' ? teachStepContext.group : undefined}
            onBusyChange={setEngineBusy}
            onChangeLookSettings={canEditTeachLook ? editTeachLookSettings : undefined}
            onCancel={() => {
              setTeachStepContext(null);
              setView(teachStepContext.returnTo);
            }}
            onSaved={({ name, version: savedVersion, nextVersion }) => {
              if (teachStepContext.returnTo === 'review') setAffectedPhotoIds(teachStepContext.group.rows.map(row => row.documentRefId));
              setTeachStepContext(null);
              // Review checks the look version again before allowing Keep.
              if (teachStepContext.returnTo === 'review') setReviewRevision(current => current + 1);
              onLooksChanged?.();
              void rereadSaved(true);
              const editedId = teachStepContext.returnTo === 'list' ? teachStepContext.editingStep?.capabilityId : undefined;
              const editedStep = editedId && nextVersion.definition.schema === 'general-image-method-v6'
                ? nextVersion.definition.artifact.capabilities?.find(step => step.capabilityId === editedId) : undefined;
              const versionLabel = COPY.version(savedVersion);
              setMessage(editedStep ? TEACH_COPY.stepEditedNotice(editedStep.name, name, versionLabel) : TEACH_COPY.stepAddedNotice(name, versionLabel));
              setView(teachStepContext.returnTo);
            }}
            project={project}
            readSource={readSource}
            readyPhotoIds={teachStepContext.readyPhotoIds}
            savedMethod={teachStepContext.savedMethod}
            modelNeed={trialNeed}
            subjectEvidence={browserProjectMethodSubjectEvidence}
          />
        </Suspense>
      ) : null}

    </div>
    {deleting ? <Dialog description={deleteNote?.text ?? COPY.deleteChecking} icon={Trash2} onOpenChange={open => { if (!open) setDeleting(null); }} open returnFocusTarget={focusAfterDelete} role="alertdialog" title={COPY.deleteTitle} tone="danger">
      <div className="flex justify-end gap-2 pt-3">
        <button className={CONFIRM_CANCEL_BUTTON_CLASS} onClick={() => setDeleting(null)} type="button">{COPY.cancel}</button>
        <button className={CONFIRM_DANGER_BUTTON_CLASS} data-project-method-delete-confirm="true" disabled={!deleteNote || deleteNote.blocked} onClick={() => { confirmDelete(deleting); }} type="button">{COPY.deleteAction}</button>
      </div>
    </Dialog> : null}
    {deletingLook ? <DeleteLookDialog key={deletingLook.methodId} look={deletingLook} onClose={() => setDeletingLook(null)}
      onDeleted={deletionId => { setUndoDeletion(deletionId); onLooksChanged?.(); void rereadSaved(true); }} project={project}
      returnFocus={deleted => (deleted ? null : savedLookMenuTrigger(deletingLook.methodId)) ?? document.getElementById('project-methods-saved') ?? stepContent.current} /> : null}
    {proofSheetMethod ? (
      <ProjectMethodProofSheetDialog
        fixKinds={fixKinds}
        onClose={() => setProofSheetMethod(null)}
        project={project}
        source={{ kind: 'method', method: proofSheetMethod }}
      />
    ) : null}
  </Dialog>;
}
