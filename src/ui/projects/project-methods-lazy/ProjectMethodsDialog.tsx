import type { ExportReviewedSelection } from './projectMethodGroupDecisions';
import { lazy, Suspense, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Check } from 'lucide-react';
import { ProjectRoleMethods } from './ProjectRoleMethods';
import { programMemoryStorageKeyForProject } from '@/lib/automation/generalImage/programMemoryStorage';
import { PROJECT_ROLE_METHOD_COPY as ROLE_COPY } from './projectRoleMethodCopy';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { gridArrowIndex } from '@/ui/projects/projectGridViewState';
import { BRAND_MARK_RULES, type BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import {
  buildCapabilitySetRasters,
  openMethodCapabilitySessions,
  resolveBrowserCapabilitySandboxFactory,
} from '@/lib/automation/generalImage/methodCapabilitySessions';
import { isMethodCapabilityBindingEnabled, KEEP_SIZE_MIN_FILL, resolveReplacementMarkInsets } from '@/lib/automation/generalImage/methodRecipeTypes';
import type { GeneralImageMethodCapabilityBinding } from '@/lib/automation/generalImage/methodRecipeTypes';
import { methodSampleSelectionView } from '@/lib/automation/generalImage/methodSampleSelection';
import type { ProjectMethodAuthoringSpend } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import type { MethodSampleProof } from '@/lib/automation/generalImage/methodSampleProof';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { projectMethodArrivalPhotoIds, projectMethodJobs, projectMethodPhotos, readProjectMethodKeptPhotoIds } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { readProjectMethodPlan, requireCurrentProjectLook } from '@/lib/automation/project/jobs/projectMethodPlan';
import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import { MAX_PROJECT_METHOD_TARGETS } from '@/lib/automation/project/jobs/projectMethodTypes';
import { selectProjectReviewPhotos } from '@/lib/library/projectPhotoSelection';
import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import { isTransparentLookBackground } from '@/lib/library/batchExportSettings';
import { subscribeLibraryChanges } from '@/lib/library/libraryNotifications';
import { readValidPhotoPreps } from '@/lib/library/projectPhotoPrepStore';
import type { Size } from '@/lib/marketplace/types';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { saveTextFile } from '@/lib/export/encode';
import { shortenName } from '@/lib/shell/copyFormat';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { useAutomationJobCoordinator } from '@/automationRuntime/automationJobCoordinatorStore';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ChevronLeft } from 'lucide-react';
import { Dialog } from '@/ui/primitives/Dialog';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { PROJECT_CARD_COPY } from '@/ui/projects/projectCardCopy';
import { rememberClosedProjectMethodRun, rememberProjectMethodReturn, takeProjectMethodReturn, type ProjectMethodNewPhotoScope, type ProjectMethodReviewSection } from '@/ui/projects/projectMethodsRequest';
import { resolveProjectWaitingReview } from '@/ui/projects/projectWaitingModel';
import { useProjectMethodCoverage } from '@/ui/projects/useProjectMethodCoverage';
import { acceptProjectSample, consumeProjectMethodRunStart, localThumbnailDataUrls, deleteProjectMethodVersion, projectMethodRunStart,
  projectMethodRunSubmission, projectSampleOption, proveProjectMethod, readSavedProjectMethods, saveProvenProjectMethod,
  startProjectMethodRun, stopProjectMethodRunIntake, subscribeProjectMethodRunStarts, successorProjectMethod, suggestProjectSamples, tryProjectMethodOnSamples,
  type ProjectMethodSourceReader, type ProjectSampleOption, type ProjectSampleTrial, type SavedProjectMethod, type ThumbnailPixels } from './projectMethodFlow';
import { HAND_BUILT_DEFAULTS, HAND_BUILT_MARGIN_TEXT_DEFAULT, HAND_BUILT_MAX_ENLARGEMENT_DEFAULT, HAND_BUILT_WHEN_TOO_SMALL_DEFAULT, handBuiltMethodVersion, handBuiltSettingsOf, handBuiltSizeIssue, newProjectMethodVersion, validHandBuiltBackground, type HandBuiltMethodSettings } from './projectMethodHandBuilt';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { documentContentVersionKey, learnProjectBrandMarks } from './projectMethodBrandMarks';
import {
  removeApprovedMarginMarkFromLook,
  removeCapabilityFromLook,
  saveToggledCapabilityToLook,
} from './projectMethodReviewResolve';
import { ProjectMethodCapabilitySteps } from './ProjectMethodCapabilitySteps';
import { ProjectMethodRequest, projectMethodSettingsName, projectMethodSettingsSummary } from './ProjectMethodRequest';
import { ProjectMethodLiveStage } from './ProjectMethodLiveStage';
import { createProjectMethodLivePreview } from './projectMethodLivePreview';
import { ProjectMethodDetectedMarks } from './ProjectMethodLogoControl';
import { clearLastProjectMethodRun, ProjectMethodRecoveredReceipt, readLastProjectMethodRun, type LastProjectMethodRun } from './ProjectMethodRecoveredReceipt';
import { readConfirmedProjectMethodSource } from './projectMethodAuthoringPreviews';
import { browserProjectMethodSubjectEvidence } from './projectMethodBrowserSubject';
import { prepareProjectLookReproof } from './projectMethodReproof';
import { ProjectMethodBrandKitBar } from './ProjectMethodBrandKitBar';
import { hasOtherProjectMethods, openProjectLookFile, prepareImportedProjectLook, projectLookFileName, readOtherProjectMethods, serializeProjectLookFile, type ImportedProjectLook, type OtherProjectSavedLook } from './projectMethodShare';
import { ProjectMethodImportedBanner, ProjectMethodOtherProjectsView } from './ProjectMethodShareList';
import { ProjectMethodSampleCard, type ProjectMethodSampleMaskInspector } from './ProjectMethodProof';
import { ProjectMethodReview } from './ProjectMethodReview';
import type { ProjectMethodNeedCheckGroup } from './projectMethodNeedCheckModel';

const LazyProjectMethodTeachStep = __AGENTIC_PROVIDERS__
  ? lazy(() => import('./ProjectMethodTeachStep'))
  : null;
import { ProjectMethodMixedSizesPrompt, ProjectMethodUncoveredSizeGroups } from './ProjectMethodSizeGroups';
import { projectMethodRepeatEditorState, projectMethodSourceHasUnsavedEdit } from './projectMethodKeepHost';
import { matchingProjectMethodSizeGroup, muchSmallerProjectMethodPhotos, preferModalSizeProjectMethodOptions, projectMethodDefaults, projectMethodSizeMix, projectMethodSizeSplit, projectMethodSizingFix, representativeProjectMethodSize, sameProjectMethodSize, smallerProjectMethodPhotos, withinProjectMethodSizeGroup, type ProjectMethodSizeGroup, type ProjectMethodSizingFix } from './projectMethodSizing';
import { UNASSESSED_PROJECT_SAMPLE, type ProjectSampleSubject } from './projectMethodSampleSubject';
import { projectMethodSubjectEvidence } from './projectMethodSamConnection';
import { PROJECT_METHOD_EDIT_COPY as EDIT_COPY } from './projectMethodEditCopy';
import { filterSampleOptionsByTitle } from './projectMethodSampleFilter';
import { PROJECT_METHOD_SAMPLE_FILTER_COPY as FIND_COPY } from './projectMethodSampleFilterCopy';
import { ProjectMethodMiddleName } from './ProjectMethodMiddleName';
import { PROJECT_METHODS_COPY as COPY, projectMethodReasonText } from './projectMethodsCopy';
import { sampleReadinessText, sharedSampleReason } from './projectMethodSampleNotes';
import { affectedRunIds, defaultRunScope } from './projectMethodAffectedScope';
import { PROJECT_METHODS_RUN_SCOPE_COPY as SCOPE_COPY } from './projectMethodsRunScopeCopy';
import { PROJECT_METHOD_TEACH_STEP_COPY as TEACH_COPY } from './projectMethodTeachStepCopy';
import { ProjectMethodProofSheetDialog } from './ProjectMethodProofSheetDialog';
import { PROJECT_METHOD_PROOF_SHEET_COPY as PROOF_SHEET_COPY } from './projectMethodProofSheetCopy';
import { ProjectMethodReviewMenu, type ProjectMethodReviewMenuItem } from './ProjectMethodUndoAll';
import { BUTTON, GHOST, PRIMARY, SECTION, TINTED } from './projectMethodsStyles';
import { PROJECT_METHOD_RUNNING_COPY as RUNNING_COPY } from './projectMethodRunningCopy';
import { useProjectSampleSubjectChecks } from './useProjectSampleSubjectChecks';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Props, limits and helpers — Dialog props, sample-read limits, notices and settings comparisons.
//   2. Looks dialog — The Make These Consistent dialog: looks, samples, runs and review.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Props, limits and helpers ────────────────────────────────────────

export interface ProjectMethodsDialogProps {
  readonly project: LibraryProject;
  readonly selectedIds: readonly string[];
  readonly actions: CanvasActions | null;
  readonly reviewJobId?: string | null;
  readonly repeatGoal?: string;
  readonly reviewSection?: ProjectMethodReviewSection;
  readonly newPhotos?: ProjectMethodNewPhotoScope;
  readonly staleLookId?: string;
  readonly targetPhotoIds?: readonly string[];
  readonly onLooksChanged?: () => void;
  readonly onOpenInAsk?: (documentRefId: string) => void;
  readonly onOpenInEditor?: (documentRefId: string, opener: HTMLButtonElement) => void;
  readonly onExportReviewed?: ExportReviewedSelection;
  readonly onExportKept?: (photoIds: readonly string[], lookName: string, hasTransparency: boolean) => void;
  readonly onSelectPhotos?: (photoIds: readonly string[]) => void;
  /** Records the reviewed run so a remounted project page reopens it. */
  readonly onReviewJob?: (jobId: string | null, nextTargetPhotoIds?: readonly string[] | null) => void;
  readonly onClose: () => void;
}
type View = 'list' | 'role' | 'other-projects' | 'samples' | 'request' | 'proof' | 'run' | 'review' | 'teach-step';

/**
 * Every view shares one frame: the outline holds still while the step inside it changes (W2-1). Short windows keep
 * the dialog's own 12 px margin (not 24 px) so Review's body keeps its height at 1280 × 720, where one full row of
 * pairs and the top of the next show by decision.
 */
const FRAME_SIZE_CLASS = 'w-[min(1120px,calc(100vw-32px))] h-[min(820px,calc(100vh-24px))]';
/** The Dialog body (its second child) fills the fixed frame, so the footer stays on the bottom edge and the body scrolls. */
const FRAME_BODY_FILL_CLASS = '[&>div:nth-child(2)]:flex-1 [overflow:clip]';
/** Review trims the body's vertical padding to 8 px; every pixel there is a pixel of photo. */
const FRAME_BODY_TIGHT_CLASS = '[&>div:nth-child(2)]:py-2';
/**
 * Short views centre one column instead of stretching a single row across the frame: Apply at 560 px; Saved Looks at
 * 720 px, because its four header actions and a look row's three buttons wrap into a second line at 560.
 */
const NARROW_COLUMN_CLASS: Partial<Record<View, string>> = { run: 'mx-auto w-full max-w-[560px]', list: 'mx-auto w-full max-w-[720px]' };
/** Where each authoring view sits on the Samples · Look · Check · Apply trail. */
const STEP_TRAIL_INDEX: Partial<Record<View, number>> = { samples: 0, request: 1, proof: 2, run: 3 };

/** A calm, read-only stepper beside the step title: numbered steps, the current one filled, finished ones checked. */
function ProjectMethodStepTrail({ current }: { current: number }) {
  return <ol aria-label={COPY.stepTrailLabel} className="flex shrink-0 items-center gap-1.5" data-project-method-step-trail="true">
    {COPY.stepTrail.map((step, index) => {
      const state = index < current ? 'done' : index === current ? 'current' : 'upcoming';
      return <li aria-current={state === 'current' ? 'step' : undefined} className="flex items-center gap-1.5" data-project-method-step-state={state} key={step}>
        {index > 0 ? <span aria-hidden="true" className={`h-px w-4 ${index <= current ? 'bg-accent' : 'bg-border'}`} /> : null}
        <span aria-hidden="true" className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold tabular-nums ${
          state === 'current' ? 'bg-action text-white' : state === 'done' ? 'bg-accent-surface text-accent' : 'border border-border text-secondary'}`}
          data-project-method-step-number={state === 'done' ? undefined : 'true'}>
          {state === 'done' ? <Check className="h-3 w-3" /> : index + 1}
        </span>
        <span className={`text-[12px] ${state === 'current' ? 'font-semibold text-primary' : 'text-secondary'}`} data-project-method-step-label="true">{step}</span>
        {state === 'done' ? <span className="sr-only">{` (${COPY.stepDone})`}</span> : null}
      </li>;
    })}
  </ol>;
}
type RunScope = 'affected' | 'new' | 'waiting' | 'size-choice' | 'group' | 'selection' | 'project';
type SizeScopeChoice = { readonly kind: 'group'; readonly group: ProjectMethodSizeGroup; readonly fromSavedList?: true }
  | { readonly kind: 'all'; readonly photoIds: readonly string[]; readonly otherPhotoIds: readonly string[] }
  | null;
type RunSizeChoice = { readonly photoIds: readonly string[]; readonly choice: NonNullable<SizeScopeChoice> };
async function queryOnlyReadPermission(handle: FileSystemFileHandle): Promise<boolean> {
  try { return await handle.queryPermission?.({ mode: 'read' }) === 'granted'; } catch { return false; }
}
const readSource = (project: LibraryProject, id: string) => readProjectMethodSource(project, id, { ensureReadPermission });
const readSourceWithoutPrompt = (project: LibraryProject, id: string) => readProjectMethodSource(project, id, { ensureReadPermission: queryOnlyReadPermission });
// Thumbnails supply fast border and tone features; product bounds come from the chosen originals.
const SAMPLE_PREVIEW_EDGE = 96;
const SAMPLE_READ_BATCH = 4;
const MAX_SAMPLE_READ_BATCH = 32;

interface SampleInventory {
  readonly key: string;
  readonly seed: readonly ProjectSampleOption[];
  readonly options: readonly ProjectSampleOption[];
  readonly pending: readonly LibraryDocumentRef[];
  readonly batchSize: number;
}

const NEW_LOOK_SETTINGS: HandBuiltMethodSettings = {
  name: '', request: COPY.requestDefault, margin: HAND_BUILT_DEFAULTS.margin,
  background: HAND_BUILT_DEFAULTS.background, shadow: HAND_BUILT_DEFAULTS.shadow,
};

function methodSize(version: GeneralImageMethodVersion | null | undefined): Size | undefined {
  return version?.definition.schema === 'general-image-method-v6' ? version.definition.artifact.targetProfile : undefined;
}

function sizeMixText(photos: readonly Size[]): string | undefined {
  const mix = projectMethodSizeMix(photos);
  return mix && COPY.includedSizeMix(mix.modalCount, mix.otherCount, mix.size.width, mix.size.height);
}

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

/** One row of the Choose Samples notes list: a small dot, then the note. */
function SampleNote({ children, warn = false }: { readonly children: ReactNode; readonly warn?: boolean }) {
  return <li className="flex min-w-0 items-center gap-2 text-[12px] text-secondary">
    <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${warn ? 'bg-warn' : 'bg-secondary'}`} />
    <div className="min-w-0">{children}</div>
  </li>;
}

function engineLookName(request: string): string {
  return request.trim().split(/\s+/).slice(0, 7).join(' ').slice(0, 80).trim() || COPY.engineNameFallback;
}

async function thumbnailPixels(dataUrl: string | null): Promise<ThumbnailPixels | null> {
  if (!dataUrl) return null;
  try {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const scale = Math.min(1, SAMPLE_PREVIEW_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(2, Math.round(image.naturalWidth * scale)), height = Math.max(2, Math.round(image.naturalHeight * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(image, 0, 0, width, height);
    return { width, height, data: context.getImageData(0, 0, width, height).data };
  } catch { return null; }
}

function firstSamplePhotos(photos: readonly LibraryDocumentRef[], selected: readonly string[] | null): readonly LibraryDocumentRef[] {
  if (photos.length <= SAMPLE_READ_BATCH) return photos;
  const selectedSet = new Set(selected);
  const first = photos.filter(photo => selectedSet.has(photo.id));
  const remaining = photos.filter(photo => !selectedSet.has(photo.id));
  const size = representativeProjectMethodSize(photos);
  const matching = size ? remaining.filter(photo => withinProjectMethodSizeGroup(photo, size)) : remaining;
  const count = Math.max(0, SAMPLE_READ_BATCH - first.length);
  const pool = matching.length >= count ? matching : remaining;
  // Spread the initial reads across the scope so a sorted catalogue offers more than its first few entries.
  const spread = Array.from({ length: count }, (_, index) =>
    pool[Math.floor(index * (pool.length - 1) / Math.max(1, count - 1))]!);
  return [...first, ...spread];
}

async function readSampleOptions(
  refs: readonly LibraryDocumentRef[], anchorClipped: boolean, signal: AbortSignal,
): Promise<readonly ProjectSampleOption[]> {
  const urls = await localThumbnailDataUrls(refs);
  if (signal.aborted) return [];
  return Promise.all(refs.map(async (ref, index) => {
    const thumbnail = urls[index] ?? null;
    return projectSampleOption(ref, thumbnail, await thumbnailPixels(thumbnail), anchorClipped);
  }));
}

type HandControls = Pick<HandBuiltMethodSettings, 'margin' | 'background' | 'shadow' | 'referenceTone' | 'anchorClipped' | 'size' | 'logos' | 'maxEnlargement' | 'whenTooSmall' | 'keepSizeMinFill' | 'marginText'>;

function sameLogoSettings(left: HandBuiltMethodSettings['logos'], right: HandBuiltMethodSettings['logos']): boolean {
  const leftPolicy = left?.policy ?? 'keep';
  const rightPolicy = right?.policy ?? 'keep';
  if (leftPolicy !== rightPolicy) return false;
  if (left?.policy !== 'replace' || right?.policy !== 'replace') return true;
  const leftInsets = resolveReplacementMarkInsets(left.mark);
  const rightInsets = resolveReplacementMarkInsets(right.mark);
  return left.mark.sha256 === right.mark.sha256
    && left.mark.corner === right.mark.corner
    && left.mark.size === right.mark.size
    && leftInsets.insetX === rightInsets.insetX
    && leftInsets.insetY === rightInsets.insetY;
}

function marginTextKey(value: HandControls['marginText']): string {
  const effective = value ?? HAND_BUILT_MARGIN_TEXT_DEFAULT;
  return typeof effective === 'object' ? effective.leaveOut : effective;
}

function sameHandSettings(left: HandControls, right: HandControls): boolean {
  const leftSize = left.size ?? HAND_BUILT_DEFAULTS.size;
  const rightSize = right.size ?? HAND_BUILT_DEFAULTS.size;
  const leftSmall = left.whenTooSmall ?? HAND_BUILT_WHEN_TOO_SMALL_DEFAULT;
  const rightSmall = right.whenTooSmall ?? HAND_BUILT_WHEN_TOO_SMALL_DEFAULT;
  return leftSize.width === rightSize.width && leftSize.height === rightSize.height
    && left.margin === right.margin && left.background.toLowerCase() === right.background.toLowerCase() && left.shadow === right.shadow
    && left.referenceTone?.profileDigest === right.referenceTone?.profileDigest
    && Boolean(left.anchorClipped) === Boolean(right.anchorClipped)
    && sameLogoSettings(left.logos, right.logos)
    && (left.maxEnlargement ?? HAND_BUILT_MAX_ENLARGEMENT_DEFAULT) === (right.maxEnlargement ?? HAND_BUILT_MAX_ENLARGEMENT_DEFAULT)
    && leftSmall === rightSmall
    && (leftSmall !== 'keep-size' || (left.keepSizeMinFill ?? KEEP_SIZE_MIN_FILL) === (right.keepSizeMinFill ?? KEEP_SIZE_MIN_FILL))
    && marginTextKey(left.marginText) === marginTextKey(right.marginText);
}

function withAuthoredSettings(current: HandBuiltMethodSettings, authored: GeneralImageMethodVersion): HandBuiltMethodSettings {
  const mapped = handBuiltSettingsOf(authored, current);
  return mapped ? { ...mapped, name: current.name, request: current.request } : current;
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

export function ProjectMethodsDialog({ project, selectedIds, actions, reviewJobId = null, repeatGoal, reviewSection, newPhotos, staleLookId, targetPhotoIds, onLooksChanged, onOpenInAsk, onOpenInEditor, onExportKept, onExportReviewed, onSelectPhotos, onReviewJob, onClose }: ProjectMethodsDialogProps) {
  const coordinator = useAutomationJobCoordinator();
  const [reproof, setReproof] = useState<NonNullable<Awaited<ReturnType<typeof prepareProjectLookReproof>>> | null>(null);
  const [importedLook, setImportedLook] = useState<(ImportedProjectLook & {
    readonly returnView: 'list' | 'other-projects';
    readonly editedSettings: boolean;
  }) | null>(null);
  const [groupTargetIds, setGroupTargetIds] = useState<readonly string[] | null>(null);
  const effectiveTargetIds = groupTargetIds ?? targetPhotoIds;
  const documentById = useMemo(() => new Map(project.documents.map(ref => [ref.id, ref])), [project.documents]);
  const projectPhotos = useMemo(() => projectMethodPhotos(project), [project]);
  const projectPhotoIds = useMemo(() => projectPhotos.map(ref => ref.id), [projectPhotos]);
  const eligibleIds = useMemo(() => new Set(projectPhotoIds), [projectPhotoIds]);
  const selectedRunIds = useMemo(() => selectedIds.filter(id => eligibleIds.has(id)), [selectedIds, eligibleIds]);
  const [sizeChoice, setSizeChoice] = useState<SizeScopeChoice>(null);
  const [base, setBase] = useState<SavedProjectMethod | null>(null);
  const [settingsFromTeach, setSettingsFromTeach] = useState(false);
  /** A sample is being swapped: the others keep their results and only the newcomer is tried. */
  const [replacing, setReplacing] = useState<string | null>(null);
  const fixedScope = useMemo(() => {
    if (!effectiveTargetIds) return null;
    const requested = new Set(effectiveTargetIds);
    return projectPhotoIds.filter(id => requested.has(id));
  }, [projectPhotoIds, effectiveTargetIds]);
  const baseScopeIds = useMemo(() => {
    if (fixedScope) return fixedScope;
    return !reproof && selectedRunIds.length >= 3 ? selectedRunIds : projectPhotoIds;
  }, [fixedScope, projectPhotoIds, reproof, selectedRunIds]);
  const baseSourcePhotos = useMemo(() => baseScopeIds.flatMap(id => documentById.get(id) ?? []), [baseScopeIds, documentById]);
  const sizeSplit = useMemo(() => projectMethodSizeSplit(baseSourcePhotos), [baseSourcePhotos]);
  const projectSizeSplit = useMemo(() => projectMethodSizeSplit(projectPhotos), [projectPhotos]);
  const hasMixedSizes = !fixedScope && !reproof && !importedLook && !replacing && !base && sizeSplit.groups.length >= 2;
  const scopeIds = useMemo(() => {
    if (fixedScope) return fixedScope;
    if (sizeChoice?.kind === 'group') return sizeChoice.group.photoIds.filter(id => eligibleIds.has(id));
    if (sizeChoice?.kind === 'all') return sizeChoice.photoIds.filter(id => eligibleIds.has(id));
    return hasMixedSizes ? [] : baseScopeIds;
  }, [fixedScope, sizeChoice, hasMixedSizes, baseScopeIds, eligibleIds]);
  const sourcePhotos = useMemo(() => scopeIds.flatMap(id => documentById.get(id) ?? []), [scopeIds, documentById]);
  const start = useSyncExternalStore(subscribeProjectMethodRunStarts, () => projectMethodRunStart(project.id));
  const [view, setView] = useState<View>(() => repeatGoal ? 'role' : start?.state === 'reading' ? 'run' : reviewJobId ? 'review' : newPhotos?.methodId ? 'run' : 'list');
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
  useEffect(() => { setSampleQuery(''); }, [view, replacing]);
  const [reviewFooterHost, setReviewFooterHost] = useState<HTMLDivElement | null>(null);
  const [requestFooterHost, setRequestFooterHost] = useState<HTMLDivElement | null>(null);
  const [saved, setSaved] = useState<readonly SavedProjectMethod[] | null>(null);
  const [unavailableCount, setUnavailableCount] = useState(0);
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
  const [loadMessage, setLoadMessage] = useState<string | null>(null);
  const [inventory, setInventory] = useState<SampleInventory | null>(null);
  const [manualSamples, setManualSamplesState] = useState<readonly string[] | null>(null);
  const [continuedSuggestions, setContinuedSuggestions] = useState<{
    readonly ids: readonly string[];
    readonly replacedIds: readonly string[];
  } | null>(null);
  const setManualSamples = (ids: readonly string[] | null) => {
    setManualSamplesState(ids);
    setContinuedSuggestions(null);
  };
  const [settingsDraft, setSettings] = useState(NEW_LOOK_SETTINGS);
  const [marginEdited, setMarginEdited] = useState(false);
  const [logosEdited, setLogosEdited] = useState(false);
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
  const anchorClipped = settingsDraft.anchorClipped === true;
  const inventoryKey = useMemo(() => JSON.stringify([project.id, project.createdAt, anchorClipped, sourcePhotos.map(documentContentVersionKey)]),
    [project.id, project.createdAt, anchorClipped, sourcePhotos]);
  const currentInventory = inventory?.key === inventoryKey ? inventory : null;
  const options = currentInventory?.options ?? null;
  const seedOptions = currentInventory?.seed ?? null;
  const handSettingsEdited = useRef(false);
  const [authoredSettings, setAuthoredSettings] = useState<GeneralImageMethodVersion | null>(null);
  const [version, setVersion] = useState<GeneralImageMethodVersion | null>(null);
  const [trials, setTrials] = useState<readonly ProjectSampleTrial[]>([]);
  const [previousTrials, setPreviousTrials] = useState<readonly string[]>([]);
  const [engineBusy, setEngineBusy] = useState(false);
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
  const openTeachFromSaved = (savedMethod: SavedProjectMethod, opener: HTMLButtonElement, capabilityId?: string) => {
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
  const [engineSpend, setEngineSpend] = useState<ProjectMethodAuthoringSpend | null>(null);
  const [trialProgress, setTrialProgress] = useState<number | null>(null);
  const [decisions, setDecisionsState] = useState<ReadonlyMap<string, 'accepted' | 'rejected'>>(new Map());
  const decisionsNow = useRef(decisions);
  const setDecisions = (next: ReadonlyMap<string, 'accepted' | 'rejected'>) => { decisionsNow.current = next; setDecisionsState(next); };
  const [proof, setProof] = useState<{ version: GeneralImageMethodVersion; proof: MethodSampleProof } | null>(null);
  const [lookName, setLookName] = useState('');
  const [accepting, setAccepting] = useState(false);
  const [saving, setSaving] = useState(false);
  const acceptingNow = useRef(false);
  const savingNow = useRef(false);
  const [message, setMessage] = useState<string | null>(null);
  const [runTarget, setRunTarget] = useState<{ version: GeneralImageMethodVersion; proof: MethodSampleProof; newPhotoIds?: readonly string[];
    retryPhotoId?: string; undoneOperationId?: string; stale?: boolean; browserOnly?: true; offlineOnly?: true; sourceProjectName?: string;
    markLearningDocumentIds?: readonly string[]; provedWithLearnedMarks?: true; sizeChoice?: RunSizeChoice } | null>(null);
  const [proofMarkScope, setProofMarkScope] = useState<{
    readonly markLearningDocumentIds?: readonly string[];
    readonly provedWithLearnedMarks?: true;
  } | null>(null);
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
  const runNewPhotoIds = useMemo(
    () => runTarget ? newPhotoIdsFor(runTarget.version.methodId) : undefined,
    [newPhotoIdsFor, runTarget],
  );
  const waitingPhotoIdsFor = useCallback((methodId: string): readonly string[] => {
    if (fixedScope) return [];
    const arrivals = arrivalsFor(methodId);
    return coverage?.get(methodId)?.newPhotoIds.filter(id => (newPhotos?.waitingToTry || !arrivals?.has(id)) && (!newPhotoLimit || newPhotoLimit.has(id))) ?? [];
  }, [arrivalsFor, coverage, fixedScope, newPhotoLimit, newPhotos?.waitingToTry]);
  const runWaitingIds = useMemo(
    () => runTarget ? waitingPhotoIdsFor(runTarget.version.methodId) : [],
    [waitingPhotoIdsFor, runTarget],
  );
  useEffect(() => {
    if (!pendingAutoNewScope.current || !coverage || !runTarget) return;
    pendingAutoNewScope.current = false;
    if (newPhotoIdsFor(runTarget.version.methodId)?.length) setRunScope('new');
    else if (runWaitingIds.length > 0) setRunScope('waiting');
  }, [coverage, newPhotoIdsFor, runTarget, runWaitingIds]);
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
    return projectPhotoIds;
  }, [scopedRunIds, effectiveRunScope, runAffectedIds, runNewPhotoIds, runWaitingIds, runSizeChoiceIds, runMatchingGroupIds, selectedRunIds, projectPhotoIds]);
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
      const label = runSizeChoiceIds ? COPY.runProjectIncludingOutside(projectPhotoIds.length, runOutsideSizeChoice) : COPY.runProject(projectPhotoIds.length);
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
  const [proofSheetMethod, setProofSheetMethod] = useState<SavedProjectMethod | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const exportingLook = useRef(false);
  const [hasOtherLooks, setHasOtherLooks] = useState(false);
  const [otherLooks, setOtherLooks] = useState<readonly OtherProjectSavedLook[] | null>(null);
  const [otherLooksFailed, setOtherLooksFailed] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const otherRead = useRef(0);
  const otherReadController = useRef<AbortController | null>(null);
  const live = useRef(true);
  const savedRead = useRef(0);
  const initialLoad = useRef<Promise<void> | null>(null);
  const startingTrial = useRef(false);
  const startingReproof = useRef(false);
  const sampleTrial = useRef<AbortController | null>(null);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; sampleTrial.current?.abort(); otherReadController.current?.abort(); };
  }, [project.id]);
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
      setLoadMessage(message => message === COPY.loadFailed ? null : message);
    } else if (!passive || result === null) {
      setSaved([]);
      setUnavailableCount(0);
      setDeleting(null);
      setLoadMessage(COPY.loadFailed);
    }
    return result;
  }, [project.id]);
  const [removingMarginMark, setRemovingMarginMark] = useState<{ readonly methodId: string; readonly sha256: string } | null>(null);
  const [removeMarginMarkError, setRemoveMarginMarkError] = useState<{ readonly methodId: string; readonly message: string } | null>(null);
  const [updatingStep, setUpdatingStep] = useState<{ readonly methodId: string; readonly key: string; readonly capabilityId: string } | null>(null);
  const [stepUpdateError, setStepUpdateError] = useState<{ readonly methodId: string; readonly message: string } | null>(null);
  const removeSavedApprovedMarginMark = async (method: SavedProjectMethod, markSha256: string) => {
    if (removingMarginMark || updatingStep) return;
    setRemovingMarginMark({ methodId: method.methodId, sha256: markSha256 });
    setRemoveMarginMarkError(current => current?.methodId === method.methodId ? null : current);
    try {
      const outcome = await removeApprovedMarginMarkFromLook({
        project,
        savedMethod: method,
        markSha256,
        readSource,
        subjectEvidence: browserProjectMethodSubjectEvidence,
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
      if (live.current) setRemovingMarginMark(null);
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
    try {
      const outcome = mode.kind === 'toggle'
        ? await saveToggledCapabilityToLook({
            project,
            savedMethod: method,
            capabilityId,
            enabled: mode.enabled,
            readSource,
            subjectEvidence: browserProjectMethodSubjectEvidence,
          })
        : await removeCapabilityFromLook({
            project,
            savedMethod: method,
            capabilityId,
            readSource,
            subjectEvidence: browserProjectMethodSubjectEvidence,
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
      if (live.current) setUpdatingStep(null);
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
    } else if (!result.methods.length && !result.unavailableCount && view === 'list' && !repeatGoal && !newPhotos && (!fixedScope || fixedScope.length >= 3)) {
      const otherAvailable = await hasOtherProjectMethods(project.id);
      if (!live.current) return;
      setHasOtherLooks(otherAvailable);
      if (!otherAvailable) setView('samples');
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
  }), [project.id, rereadSaved]);

  useEffect(() => {
    if (view !== 'samples' || currentInventory || sourcePhotos.length < 3) return;
    const controller = new AbortController();
    const first = firstSamplePhotos(sourcePhotos, manualSamples ?? continuedSuggestions?.ids ?? null);
    const firstIds = new Set(first.map(photo => photo.id));
    const pending = sourcePhotos.filter(photo => !firstIds.has(photo.id));
    void readSampleOptions(first, anchorClipped, controller.signal).then(seed => {
      if (!controller.signal.aborted) setInventory({ key: inventoryKey, seed, options: seed, pending, batchSize: SAMPLE_READ_BATCH * 2 });
    });
    return () => controller.abort();
  }, [view, currentInventory, sourcePhotos, manualSamples, continuedSuggestions, anchorClipped, inventoryKey]);

  const initialSuggestions = useMemo(() => {
    if (!seedOptions) return [];
    const usable = seedOptions.filter(option => !option.subjectRefusal);
    return suggestProjectSamples(preferModalSizeProjectMethodOptions(usable, sourcePhotos), sourcePhotos.length);
  }, [seedOptions, sourcePhotos]);
  const suggestSamples = useCallback((results: ReadonlyMap<string, ProjectSampleSubject | null> | null) => {
    if (!options) return [];
    const target = Math.max(3, initialSuggestions.length);
    if (initialSuggestions.length === target && !initialSuggestions.some(id => {
      const result = results?.get(id);
      return result === null || result?.subjectRefusal;
    })) return initialSuggestions;
    const usable = options.filter(option => {
      const exact = results?.get(option.sample.id);
      return exact !== null && !(exact ?? option).subjectRefusal;
    });
    const usableIds = new Set(usable.map(option => option.sample.id));
    const kept = initialSuggestions.filter(id => usableIds.has(id));
    for (const id of results?.keys() ?? []) {
      if (kept.length === target) break;
      if (usableIds.has(id) && !kept.includes(id)) kept.push(id);
    }
    if (kept.length === target) return kept;
    const prioritized = preferModalSizeProjectMethodOptions(usable, sourcePhotos);
    for (const id of suggestProjectSamples(prioritized, sourcePhotos.length)) {
      if (kept.length >= target) break;
      if (!kept.includes(id)) kept.push(id);
    }
    if (kept.length < target && prioritized !== usable) {
      for (const id of suggestProjectSamples(usable, sourcePhotos.length)) {
        if (kept.length >= target) break;
        if (!kept.includes(id)) kept.push(id);
      }
    }
    return kept;
  }, [sourcePhotos, options, initialSuggestions]);
  const markScopePhotos = sourcePhotos.length ? sourcePhotos : project.documents;
  const markScopeIsSubset = markScopePhotos.length < project.documents.length;
  const markScopeKey = useMemo(
    () => markScopePhotos.map(documentContentVersionKey).sort().join('|'),
    [markScopePhotos],
  );
  const [brandMarksState, setBrandMarksState] = useState<{ readonly key: string; readonly markSet: BrandMarkSet | null } | null>(null);
  const brandMarksReady = markScopePhotos.length === 0 || brandMarksState?.key === markScopeKey;
  const markSet = brandMarksState?.key === markScopeKey ? brandMarksState.markSet : null;
  // Live previews never prompt for folder access and never learn marks; they reuse a complete mark set when one is held.
  const livePreview = useMemo(() => createProjectMethodLivePreview(project, readSourceWithoutPrompt, browserProjectMethodSubjectEvidence,
    markSet && !markSet.unreadablePhotos ? markSet : null), [project, markSet]);
  const hasUserSelection = !fixedScope && !reproof && selectedRunIds.length >= 3;
  const markScopeIsUserSelection = hasUserSelection && (sizeChoice === null || scopeIds.length === baseScopeIds.length);
  const markScopeLabel = useMemo(() => {
    const total = markSet?.photos && markSet.photos > 0 ? markSet.photos : markScopePhotos.length;
    if (total < markScopePhotos.length) return COPY.detectedLogoScopeChecked(total, markScopePhotos.length);
    if (sizeChoice?.kind === 'group') {
      return COPY.detectedLogoScopeSizeGroup(total, sizeChoice.group.displaySize.width, sizeChoice.group.displaySize.height);
    }
    if (markScopeIsUserSelection) {
      return COPY.detectedLogoScopeSelection(total);
    }
    if (markScopeIsSubset) {
      return COPY.detectedLogoScopeThese(total);
    }
    return COPY.detectedLogoScopeProject(total);
  }, [markScopeIsSubset, markScopeIsUserSelection, markScopePhotos.length, markSet?.photos, sizeChoice]);
  const samplesScopeText = sizeChoice?.kind === 'group'
    ? COPY.mixedSizesGroupSummary(scopeIds.length, sizeChoice.group.displaySize.width, sizeChoice.group.displaySize.height)
    : markScopeIsUserSelection
      ? COPY.scope(scopeIds.length, true)
      : scopeIds.length < project.documents.length
        ? COPY.scopeSubset(scopeIds.length, project.documents.length)
        : COPY.scope(scopeIds.length, false);
  const sampleSizeMix = sizeChoice?.kind === 'all' ? sizeMixText(sourcePhotos) : undefined;
  const sampleOtherSizeCount = sizeChoice?.kind === 'all' ? sizeChoice.otherPhotoIds.filter(id => eligibleIds.has(id)).length : 0;
  const choosingSizeGroup = view === 'samples' && hasMixedSizes && sizeChoice === null;
  const needsMarkLearning = (view === 'samples' && !choosingSizeGroup) || view === 'request' || (view === 'proof' && options !== null);
  // Resolves with the first usable mark set (first pass or full), or null when this learning run was cancelled.
  const markFirstPass = useRef<{ readonly key: string; readonly promise: Promise<{ readonly markSet: BrandMarkSet | null } | null> } | null>(null);
  useEffect(() => {
    if (!needsMarkLearning || markScopePhotos.length === 0 || brandMarksState?.key === markScopeKey) return;
    const controller = new AbortController();
    const markScopeProject: LibraryProject = markScopePhotos.length === project.documents.length
      ? project
      : { ...project, documents: [...markScopePhotos] };
    let settle!: (value: { readonly markSet: BrandMarkSet | null } | null) => void;
    markFirstPass.current = { key: markScopeKey, promise: new Promise(resolve => { settle = resolve; }) };
    void learnProjectBrandMarks(markScopeProject, readSourceWithoutPrompt, controller.signal, undefined,
      { onPreliminary: first => { if (!controller.signal.aborted) settle({ markSet: first }); } })
      .then(learned => {
        settle({ markSet: learned });
        if (!controller.signal.aborted && live.current) setBrandMarksState({ key: markScopeKey, markSet: learned });
      })
      .catch(() => {
        settle({ markSet: null });
        if (!controller.signal.aborted && live.current) setBrandMarksState({ key: markScopeKey, markSet: null });
      });
    return () => { controller.abort(); settle(null); };
  }, [brandMarksState?.key, markScopeKey, markScopePhotos, needsMarkLearning, project]);
  const automaticSettings = !base && !reproof && !importedLook && !authoredSettings;
  const inSampleSetup = view === 'samples' || view === 'request' || view === 'proof';
  const selectedSamples = manualSamples ?? continuedSuggestions?.ids ?? null;
  const failedSuggestedTrials = view === 'proof' && version
    && trialProgress === null && continuedSuggestions
    ? trials.filter(trial => continuedSuggestions.ids.includes(trial.refId) && trial.trial?.result.status !== 'checks-passed')
    : [];
  const chooseSubstitute = (results: ReadonlyMap<string, ProjectSampleSubject | null> | null) => {
    if (!failedSuggestedTrials.length || !continuedSuggestions || !options) return undefined;
    const { ids, replacedIds } = continuedSuggestions;
    const excluded = new Set([...ids, ...replacedIds]);
    const chosenDigests = new Set(options.filter(option => ids.includes(option.sample.id)).map(option => option.sample.originalByteDigest));
    const trialSize = methodSize(version);
    const candidates = options.filter(({ sample, subjectRefusal }) =>
      !excluded.has(sample.id) && !chosenDigests.has(sample.originalByteDigest) && (!subjectRefusal || results?.has(sample.id)));
    const checked = candidates.find(({ sample }) => {
      const result = results?.get(sample.id);
      return result && !result.subjectRefusal && (result.subjectConfidence ?? 0) > 0;
    });
    if (checked) return checked.sample.id;
    const unchecked = candidates.filter(({ sample }) => !results?.has(sample.id));
    return (trialSize ? unchecked.find(({ sample }) => sameProjectMethodSize(sample, trialSize)) ?? unchecked[0] : unchecked[0])?.sample.id;
  };
  // Wait for brand-mark learning before checking individual samples so corner-logo photos are not mislabelled.
  const { exactSubjects, suggested, substituteId } = useProjectSampleSubjectChecks(
    brandMarksReady && inSampleSetup,
    options, seedOptions, selectedSamples, suggestSamples, project, anchorClipped, markSet, chooseSubstitute,
  );
  const assessedOptions = useMemo(() => options?.map(option => {
    const subject = exactSubjects?.get(option.sample.id);
    return subject === undefined ? option : { ...option, ...(subject ?? UNASSESSED_PROJECT_SAMPLE) };
  }), [options, exactSubjects]);
  const usableOptions = useMemo(
    () => assessedOptions?.filter(option => !option.subjectRefusal && exactSubjects?.get(option.sample.id) !== null) ?? [],
    [assessedOptions, exactSubjects],
  );
  const samples = selectedSamples ?? suggested;
  const hasSpareSample = view === 'proof' && scopeIds.some(id => !samples.includes(id));
  const sampleChangeLabel = hasSpareSample ? COPY.replace : samples.length > 3 ? COPY.removeSample : null;
  const checkedCount = samples.filter(id => exactSubjects?.has(id)).length;
  const allChosenChecked = samples.length > 0 && checkedCount === samples.length;
  const sampleCheckStatus = samples.length > 0 && options ? COPY.sampleCheckProgress(checkedCount, samples.length) : undefined;
  // Give the first suggestions priority. A manual pick or Continue lets the rest load while the owner works.
  // Sample checks wait for the logo pass, so nothing is queued ahead of the inventory while it runs.
  const expandInventory = inSampleSetup && (view !== 'samples' || selectedSamples !== null || checkedCount === samples.length || !brandMarksReady);
  useEffect(() => {
    if (!expandInventory || !currentInventory?.pending.length) return;
    const controller = new AbortController();
    const { batchSize, pending } = currentInventory;
    const timer = setTimeout(() => {
      void readSampleOptions(pending.slice(0, batchSize), anchorClipped, controller.signal).then(batch => {
        if (controller.signal.aborted) return;
        setInventory(current => current === currentInventory ? {
          ...currentInventory, options: [...currentInventory.options, ...batch], pending: pending.slice(batchSize),
          batchSize: Math.min(MAX_SAMPLE_READ_BATCH, batchSize * 2),
        } : current);
      });
    }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [expandInventory, currentInventory, anchorClipped]);
  const removedSuggestions = selectedSamples ? [] : initialSuggestions.filter(id => !suggested.includes(id));
  const addedSuggestions = selectedSamples ? [] : suggested.filter(id => !initialSuggestions.includes(id));
  const sampleTitle = (id: string) => shortenName(documentById.get(id)?.title ?? id, 24);
  const suggestionChange = removedSuggestions.length === 1 && addedSuggestions.length === 1
    ? COPY.sampleSuggestionChanged(sampleTitle(removedSuggestions[0]!), sampleTitle(addedSuggestions[0]!))
    : removedSuggestions.length ? COPY.sampleSuggestionsChanged(removedSuggestions.length) : null;
  // A suggestion is dropped only because its check refused it. Its reason is on its tile; when nothing replaced it the
  // footer counts it, so the count never just falls.
  const droppedCount = removedSuggestions.filter(id => {
    const exact = exactSubjects?.get(id);
    return exact === null || Boolean(exact?.subjectRefusal ?? options?.find(option => option.sample.id === id)?.subjectRefusal);
  }).length;
  const suggestionNotice = droppedCount && !addedSuggestions.length ? COPY.sampleSuggestionsDropped(droppedCount) : suggestionChange;
  const tooFewPassed = !selectedSamples && suggested.length < 3 && allChosenChecked && brandMarksReady
    && currentInventory?.pending.length === 0;
  const checkedSubstitute = substituteId && exactSubjects?.has(substituteId) ? substituteId : undefined;
  const photoDefaults = useMemo(() => projectMethodDefaults(
    sourcePhotos,
    allChosenChecked ? samples.flatMap(id => exactSubjects?.get(id)?.framing ?? []) : [],
    samples.length,
  ), [sourcePhotos, allChosenChecked, samples, exactSubjects]);
  const settings: HandBuiltMethodSettings = {
    ...settingsDraft,
    size: settingsDraft.size ?? photoDefaults.size,
    margin: automaticSettings && !marginEdited ? photoDefaults.margin : settingsDraft.margin,
    logos: automaticSettings && !logosEdited && (markSet?.templates.length ?? 0) > 0 ? { policy: 'remove' } : settingsDraft.logos,
  };
  const size = settings.size ?? HAND_BUILT_DEFAULTS.size;
  const pickerSize = replacing ? methodSize(version) ?? size : size;
  const pickerSmaller = view === 'samples' ? smallerProjectMethodPhotos(sourcePhotos, pickerSize).map(photo => photo.id) : [];
  const pickerShrunk = view === 'samples' ? muchSmallerProjectMethodPhotos(sourcePhotos, pickerSize) : [];
  const runSize = methodSize(runTarget?.version);
  const runPhotos = useMemo(() => runIds.flatMap(id => documentById.get(id) ?? []), [runIds, documentById]);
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
  const smallerShown = Boolean(pickerSize && pickerSmaller.length);
  const shrunkShown = Boolean(pickerSize && pickerShrunk.length && representativeProjectMethodSize(pickerShrunk));
  const fewFindable = scopeIds.length >= 3 && currentInventory?.pending.length === 0 && Boolean(assessedOptions)
    && (assessedOptions?.length ?? 0) - definitelyRefused < 3;
  const resetProof = () => { setTrials([]); setPreviousTrials([]); setDecisions(new Map()); setProof(null); setProofMarkScope(null); setMessage(null); setEngineSpend(null); setReplacing(null); };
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
      resetProof(); setReproof(retry); setImportedLook(null); setBase(method); setSizeChoice(null); setVersion(null); setSettings(retry.settings);
      setAuthoredSettings(null); setInventory(null); setRenaming(null);
      setManualSamples(previousSamples.length ? previousSamples : null);
      setView('samples');
      if (view === 'review') onReviewJob?.(null);
    } catch { if (live.current) setMessage(COPY.saveRefused); }
    finally { startingReproof.current = false; }
  };
  const applyImportedLook = (imported: ImportedProjectLook, returnView: 'list' | 'other-projects') => {
    resetProof();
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
      const imported = await prepareImportedProjectLook(look.version.definition, {
        name: look.name,
        parameters: look.proof.parameters,
        sourceProjectName: look.projectName,
        model: look.version.provenance.model,
        ...(look.capabilityProofs ? { capabilityProofs: look.capabilityProofs } : {}),
        ...(look.capabilityVerificationBundles ? { capabilityVerificationBundles: look.capabilityVerificationBundles } : {}),
      });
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
      setMessage(COPY.lookFileSaved(fileName));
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
  const acceptedCount = samples.filter(id => decisions.get(id) === 'accepted').length;
  // A sample that failed its checks is left out of the proof and shows under Needs a check after the run; the Look is
  // proved on the accepted samples alone, which must still be at least 3. A sample the person rejected still blocks.
  const failedTrialIds = trials.filter(trial => trial.trial?.result.status !== 'checks-passed' && decisions.get(trial.refId) !== 'accepted')
    .map(trial => trial.refId);
  const acceptedTrials = trials.filter(trial => decisions.get(trial.refId) === 'accepted');
  const allAccepted = !previousTrials.some(id => samples.includes(id)) && trialProgress === null && trials.length === samples.length && samples.length >= 3
    && acceptedCount >= 3 && acceptedCount + samples.filter(id => failedTrialIds.includes(id)).length === samples.length;
  const remaining = trials.filter(trial => trial.trial?.result.status === 'checks-passed' && !decisions.has(trial.refId) && !previousTrials.includes(trial.refId));

  useEffect(() => {
    setProof(null);
    if (view !== 'proof' || !version || !allAccepted) return;
    let current = true;
    void proveProjectMethod(version, {}, trials.filter(trial => decisions.get(trial.refId) === 'accepted')).then(proved => {
      if (!current) return;
      if (proved) setProof({ version, proof: proved.proof });
      else setMessage(COPY.saveRefused);
    });
    return () => { current = false; };
  }, [view, version, allAccepted, trials, decisions]);

  const tryVersion = async (next: GeneralImageMethodVersion, ids: readonly string[], reader: ProjectMethodSourceReader = readSource,
    spend: ProjectMethodAuthoringSpend | null = null, kept: readonly ProjectSampleTrial[] = [], previous: readonly string[] = previousTrials) => {
    if (!live.current) return;
    if (kept.length) { setProof(null); setMessage(null); setReplacing(null); } else resetProof();
    setPreviousTrials(previous.filter(id => kept.some(t => t.refId === id) && ids.includes(id)));
    sampleTrial.current?.abort();
    const trial = new AbortController();
    sampleTrial.current = trial;
    const { signal } = trial;
    setEngineSpend(spend);
    // Each result is shown as it arrives, in sample order, so the first one can be judged while the rest are tried.
    const arrived = [...kept];
    const inOrder = () => ids.flatMap(id => arrived.find(t => t.refId === id) ?? []);
    setVersion(next); setView('proof'); setTrials(inOrder()); setTrialProgress(arrived.length);
    try {
      const learningDocs = markScopePhotos.slice(0, MAX_PROJECT_METHOD_TARGETS);
      const learningDocIds = markScopeIsSubset ? learningDocs.map(ref => ref.id) : undefined;
      const reusableMarkSet = markSet && !markSet.unreadablePhotos && markSet.photos === learningDocs.length
        ? markSet : undefined;
      let learnedForProof: BrandMarkSet | null = reusableMarkSet ?? null;
      await tryProjectMethodOnSamples(project, next, {}, ids.filter(id => !kept.some(t => t.refId === id)), reader, (_done, trial) => {
        if (signal.aborted || !live.current) return;
        arrived.push(trial); setTrials(inOrder()); setTrialProgress(arrived.length);
      }, signal, fixedScope ? undefined : reproof || next.provenance.model === 'on-device' ? browserProjectMethodSubjectEvidence : projectMethodSubjectEvidence, reusableMarkSet, learningDocs, learned => {
        learnedForProof = learned;
      });
      if (!signal.aborted && live.current) {
        setTrials(inOrder());
        setProofMarkScope({
          ...(learningDocIds?.length ? { markLearningDocumentIds: learningDocIds } : {}),
          ...(learnedForProof && learnedForProof.templates.length > 0 ? { provedWithLearnedMarks: true as const } : {}),
        });
      }
    } catch (error) {
      if (!signal.aborted && live.current) setMessage(error instanceof Error && error.message === COPY.staleLook ? COPY.staleLook : COPY.saveRefused);
    } finally {
      if (!signal.aborted && live.current) setTrialProgress(null);
    }
  };
  const measuringMargin = automaticSettings && !marginEdited && Boolean(sampleCheckStatus && !allChosenChecked);
  const requestBlockedReason = samples.length < 3 || samples.length > 5 ? COPY.requestSamplesNeeded : null;
  const usePhotoSize = () => { handSettingsEdited.current = true; setSettings(current => ({ ...current, size: undefined })); };
  const updateSettings = (next: HandBuiltMethodSettings) => {
    if (!sameHandSettings(settings, next)) handSettingsEdited.current = true;
    const marginChanged = next.margin !== settings.margin || Boolean(next.anchorClipped) !== anchorClipped;
    if (marginChanged) setMarginEdited(true);
    setSettings({ ...next, size: next.size && !sameProjectMethodSize(next.size, size) ? next.size : settingsDraft.size,
      margin: marginChanged ? next.margin : settingsDraft.margin });
  };
  const applyAuthoredSettings = (next: HandBuiltMethodSettings) => { setMarginEdited(true); setSettings(next); };
  const mappedSettings = authoredSettings ? withAuthoredSettings(settings, authoredSettings) : settings;
  // The live stage previews exactly the Look Try on samples would build from these settings; a re-proof or an unedited
  // imported Look tries its own saved version instead, so no preview is offered for those.
  const liveStageShown = samples.length > 0 && !reproof?.next && !(importedLook && !importedLook.editedSettings);
  const canTryImportedDirectly = Boolean(importedLook && !importedLook.editedSettings && (importedLook.next
    || (!handBuiltSizeIssue(settings.size ?? HAND_BUILT_DEFAULTS.size) && validHandBuiltBackground(settings.background))));
  const tryOnSamples = async (changedSettings?: HandBuiltMethodSettings, kept: readonly ProjectSampleTrial[] = []) => {
    if (startingTrial.current || engineBusy || (!changedSettings && requestBlockedReason)) return;
    startingTrial.current = true;
    try {
      let chosen = changedSettings ?? settings;
      if (!changedSettings && automaticSettings && !logosEdited && !brandMarksReady) {
        // ADR 0195: never build the Look before the first logo pass, or Remove it silently becomes Keep it.
        let pass = markFirstPass.current;
        for (let tries = 0; pass && pass.key === markScopeKey && tries < 3; tries++) {
          const first = await pass.promise;
          if (!live.current) return;
          if (first) {
            if (first.markSet && first.markSet.templates.length > 0) chosen = { ...chosen, logos: { policy: 'remove' } };
            break;
          }
          if (markFirstPass.current === pass) return;
          pass = markFirstPass.current;
        }
      }
      let next = reproof?.next ?? (!changedSettings && importedLook && !importedLook.editedSettings ? importedLook.next : null);
      if (!next) {
        const name = chosen.name.trim() || importedLook?.name || projectMethodSettingsName(chosen);
        const built = await handBuiltMethodVersion({ ...chosen, name, request: projectMethodSettingsSummary(chosen) });
        next = base ? await successorProjectMethod(base.versions.at(-1)!.version, base.versions.map(v => v.version), built) : built;
      }
      if (!next || !live.current) { if (live.current) setMessage(COPY.saveRefused); return; }
      if (changedSettings) {
        handSettingsEdited.current = true;
        setMarginEdited(true);
        setSettings(changedSettings);
        setDecisions(new Map());
      }
      setLookName(next.definition.name);
      await tryVersion(next, samples, readSource, null, kept, kept.map(t => t.refId));
    } catch { if (live.current) setMessage(COPY.saveRefused); }
    finally { startingTrial.current = false; }
  };
  const proofSettings = version?.provenance.model === 'on-device' && !reproof ? handBuiltSettingsOf(version) : null;
  const refused = trials.filter(t => t.enlargementFraming && !previousTrials.includes(t.refId));
  const sizingFix = proofSettings?.size ? projectMethodSizingFix(
    refused.flatMap(t => t.witness ?? []), refused.flatMap(t => t.enlargementFraming ?? []),
    proofSettings.size, proofSettings.margin,
  ) : undefined;
  const retryWithSizingFix = (fix: ProjectMethodSizingFix) => {
    if (!proofSettings || trialProgress !== null || acceptingNow.current || savingNow.current) return;
    void tryOnSamples({ ...proofSettings, name: settings.name, ...fix,
      size: fix.size ?? proofSettings.size, margin: fix.margin ?? proofSettings.margin },
    trials.filter(t => !refused.includes(t)));
  };
  const markOverlapRefused = proofSettings && (proofSettings.logos?.policy ?? 'keep') === 'keep'
    ? trials.filter(t => !previousTrials.includes(t.refId)
      && t.trial?.result.status === 'needs-check'
      && Boolean(t.trial.result.receipt.failures?.includes('mark-overlap')))
    : [];
  const retryWithRemovedLogo = () => {
    if (!proofSettings || trialProgress !== null || acceptingNow.current || savingNow.current) return;
    void tryOnSamples({ ...proofSettings, name: settings.name, logos: { policy: 'remove' } });
  };
  const acceptSamples = async (targets: readonly ProjectSampleTrial[]) => {
    const active = sampleTrial.current;
    if (!targets.length || !active || active.signal.aborted || acceptingNow.current || savingNow.current) return;
    acceptingNow.current = true;
    setAccepting(true);
    setMessage(null);
    try {
      for (const trial of targets) {
        const accepted = await acceptProjectSample(trial);
        if (active.signal.aborted || !live.current) return;
        if (accepted) setDecisions(new Map(decisionsNow.current).set(trial.refId, 'accepted'));
        else setMessage(COPY.saveRefused);
      }
    } finally {
      acceptingNow.current = false;
      if (live.current) setAccepting(false);
    }
  };
  const rejectSample = (trial: ProjectSampleTrial) => {
    if (acceptingNow.current || savingNow.current) return;
    setProof(null);
    setDecisions(new Map(decisionsNow.current).set(trial.refId, 'rejected'));
  };
  const replaceSample = (refId: string) => {
    if (!sampleChangeLabel || acceptingNow.current || savingNow.current) return;
    // Samples still waiting are dropped with the run; the ones that arrived keep their results.
    sampleTrial.current?.abort(); sampleTrial.current = null; setTrialProgress(null);
    const next = new Map(decisionsNow.current); next.delete(refId);
    setDecisions(next); setProof(null); setMessage(null);
    setPreviousTrials(current => current.filter(id => id !== refId));
    setTrials(current => current.filter(t => t.refId !== refId));
    setManualSamples(samples.filter(id => id !== refId));
    setReplacing(refId); setView('samples');
  };
  const keptTrials = replacing && version ? trials.filter(t => samples.includes(t.refId)) : [];
  const newSampleCount = samples.length - keptTrials.length;
  const pinSamples = () => {
    // Settings and proof use the exact picks the person saw on Continue, including during a later sharing confirmation.
    if (!manualSamples && !continuedSuggestions) setContinuedSuggestions({ ids: samples, replacedIds: [] });
  };
  const continueFromSamples = () => {
    pinSamples();
    if (reproof?.next || canTryImportedDirectly) void tryOnSamples();
    else setView('request');
  };
  const trySubstitute = (refId: string, replacementId: string) => {
    if (!version || !continuedSuggestions || trialProgress !== null || acceptingNow.current || savingNow.current) return;
    const ids = continuedSuggestions.ids.map(id => id === refId ? replacementId : id);
    setContinuedSuggestions({ ids, replacedIds: [...continuedSuggestions.replacedIds, refId] });
    void tryVersion(version, ids, readSource, engineSpend, trials.filter(trial => trial.refId !== refId));
    setMessage(COPY.sampleSubstituteUsed(sampleTitle(refId), sampleTitle(replacementId)));
  };
  const save = async () => {
    const name = lookName.trim();
    if (!version || !proof || proof.version !== version || !allAccepted || !name || acceptingNow.current || savingNow.current) return;
    savingNow.current = true;
    setSaving(true);
    setMessage(null);
    try {
      // Keep the name and the proof bound to the version that is saved and handed to the run.
      const named = name === version.definition.name ? {
        context: { version, parameters: {}, samples: acceptedTrials.flatMap(t => t.witness ? [t.witness] : []) }, proof: proof.proof,
      } : await proveProjectMethod(version, {}, acceptedTrials, name);
      const sourceProjectName = importedLook?.sourceProjectName ?? base?.sourceProjectName;
      const boundCapIds = named?.context.version.definition.schema === 'general-image-method-v6'
        ? (named.context.version.definition.artifact.capabilities ?? []).map(cap => cap.capabilityId)
        : [];
      const pickByCapIds = <T,>(source: Readonly<Record<string, T>> | undefined): Readonly<Record<string, T>> | undefined => {
        if (!source || !boundCapIds.length) return undefined;
        const picked: Record<string, T> = {};
        let count = 0;
        for (const capId of boundCapIds) {
          if (Object.hasOwn(source, capId)) {
            picked[capId] = source[capId]!;
            count++;
          }
        }
        return count > 0 ? picked : undefined;
      };
      const baseLatest = base?.versions.at(-1);
      const capabilityProofs = pickByCapIds(reproof?.capabilityProofs ?? importedLook?.capabilityProofs ?? baseLatest?.capabilityProofs);
      const capabilityVerificationBundles = pickByCapIds(
        reproof?.capabilityVerificationBundles ?? importedLook?.capabilityVerificationBundles ?? baseLatest?.capabilityVerificationBundles,
      );
      const capabilityUpdatedAt = pickByCapIds(baseLatest?.capabilityUpdatedAt);
      const saveOptions = {
        ...(sourceProjectName ? { sourceProjectName } : {}),
        ...(proofMarkScope?.markLearningDocumentIds?.length ? { markLearningDocumentIds: proofMarkScope.markLearningDocumentIds } : {}),
        ...(proofMarkScope?.provedWithLearnedMarks ? { provedWithLearnedMarks: true as const } : {}),
        ...(capabilityProofs ? { capabilityProofs } : {}),
        ...(capabilityVerificationBundles ? { capabilityVerificationBundles } : {}),
        ...(capabilityUpdatedAt ? { capabilityUpdatedAt } : {}),
      };
      const outcome = named ? await (Object.keys(saveOptions).length
        ? saveProvenProjectMethod(project.id, named.context, named.proof, saveOptions)
        : saveProvenProjectMethod(project.id, named.context, named.proof)) : 'stale';
      if (!live.current) return;
      if (outcome !== 'saved' || !named) {
        setMessage(outcome === 'quota' ? COPY.saveQuota : outcome === 'failed' ? COPY.saveFailed : COPY.saveRefused);
        if (outcome === 'stale' && base && !reproof) {
          const latest = (await rereadSaved(true))?.methods.find(method => method.methodId === base.methodId);
          if (latest && live.current) setBase(latest);
        }
        return;
      }
      const savedVersion = named.context.version;
      setMessage(COPY.saved(savedVersion.definition.name, savedVersion.version));
      pendingAutoNewScope.current = false;
      const savedSizeChoice = !fixedScope && sizeChoice ? { photoIds: scopeIds, choice: sizeChoice } : undefined;
      if (savedSizeChoice) setRunScope('size-choice');
      else if (reproof) setRunScope('project');
      else setRunScope(selectedRunIds.length ? 'selection' : 'project');
      setRunTarget({ version: savedVersion, proof: named.proof, ...(sourceProjectName ? { sourceProjectName } : {}), ...(reproof
        ? { browserOnly: true, newPhotoIds: newPhotos?.photoIds } : {}),
        ...(savedSizeChoice ? { sizeChoice: savedSizeChoice } : {}),
        ...(proofMarkScope?.markLearningDocumentIds?.length ? { markLearningDocumentIds: proofMarkScope.markLearningDocumentIds } : {}),
        ...(proofMarkScope?.provedWithLearnedMarks ? { provedWithLearnedMarks: true } : {}) });
      setReproof(null); setImportedLook(null); setBase(null); setSizeChoice(null); setView('run');
      onLooksChanged?.();
      void reload();
    } catch { if (live.current) setMessage(COPY.saveFailed); }
    finally {
      savingNow.current = false;
      if (live.current) setSaving(false);
    }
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
  const leaveAfterSubmit = useRef(false);
  const run = async (watchHere = false) => {
    if (!runTarget || runTarget.stale || runProgress) return;
    const ids = runIds;
    if (!ids.length) return;
    try {
      await requireCurrentProjectLook(runTarget.version);
    } catch (error) {
      if (error instanceof Error && error.message === COPY.staleLook) setRunTarget({ ...runTarget, stale: true });
      else setMessage(COPY.runFailed);
      return;
    }
    if (!live.current) return;
    const retryMessage = runTarget.retryPhotoId ? retryPhotoMessage(runTarget.retryPhotoId, runTarget.undoneOperationId) : null;
    if (retryMessage) { setMessage(retryMessage); return; }
    setMessage(null);
    const offlineOnly = fixedScope || runTarget.offlineOnly ? true : undefined;
    const applyingUncoveredPhotos = Boolean(runTarget.newPhotoIds || (!scopedRunIds && (effectiveRunScope === 'new' || effectiveRunScope === 'waiting')));
    const browserOnly = offlineOnly || applyingUncoveredPhotos || runTarget.version.provenance.model === 'on-device' ? true : runTarget.browserOnly;
    leaveAfterSubmit.current = leavesAfterApply && !watchHere;
    await startProjectMethodRun(project.id, ids.length, async (progress, signal) => {
      const { submission, unreadable } = await projectMethodRunSubmission(project, runTarget.version, runTarget.proof, ids, readSource, progress,
        {
          browserOnly,
          offlineOnly,
          reviewDrafts: true,
          ...(runTarget.markLearningDocumentIds?.length ? { markLearningDocumentIds: runTarget.markLearningDocumentIds } : {}),
          ...(runTarget.provedWithLearnedMarks ? { provedWithLearnedMarks: true } : {}),
        }, signal, readValidPhotoPreps, ensureReadPermission);
      signal.throwIfAborted();
      const result = await coordinator.submitProjectMethod(submission);
      if (result.status === 'conflict') throw new Error('conflict');
      return { jobId: result.job.id, unreadable };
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
    resetProof(); setImportedLook(null); setBase(method); setSizeChoice(null); setAuthoredSettings(null);
    const savedMargin = entry.proof.parameters?.margin;
    setSettings(fromTeach && typeof savedMargin === 'number' ? { ...previous, margin: savedMargin } : previous);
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
    setReproof(null);
    setImportedLook(null);
    setBase(null);
    setVersion(null);
    setAuthoredSettings(null);
    handSettingsEdited.current = false;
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
  const startRename = async () => {
    if (!renaming) return;
    const latest = renaming.method.versions.at(-1)!;
    const fromSaved = handBuiltSettingsOf(latest.version);
    if (!fromSaved) return;
    setSettingsFromTeach(false);
    if (latest.version.provenance.model !== 'on-device') {
      const definition = { ...latest.version.definition, name: renaming.name.trim() };
      const renamed = await newProjectMethodVersion(definition, latest.version.provenance.model);
      const next = await successorProjectMethod(latest.version, renaming.method.versions.map(v => v.version), renamed);
      if (!next) { setMessage(COPY.saveRefused); return; }
      const ids = latest.proof.trials.map(trial => trial.sample.id);
      setImportedLook(null); setBase(renaming.method); setSizeChoice(null); setRenaming(null); setManualSamples(ids); setLookName(next.definition.name);
      await tryVersion(next, ids);
      return;
    }
    setImportedLook(null);
    setBase(renaming.method);
    setSizeChoice(null);
    handSettingsEdited.current = true;
    setAuthoredSettings(null);
    setSettings({ ...fromSaved, name: renaming.name });
    setManualSamples(latest.proof.trials.map(t => t.sample.id).filter(id => documentById.has(id)));
    setRenaming(null); resetProof();
    setView('request');
  };
  const renameForm = (lookExists: boolean) => renaming ? <div className="grid gap-2">
    <label className="grid gap-1 text-[12px] text-primary">{COPY.renameTo}
      <input className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary" maxLength={80}
        onChange={event => setRenaming({ ...renaming, name: event.currentTarget.value })} value={renaming.name} /></label>
    <p className="text-[11px] text-secondary">{lookExists ? COPY.renameHelp : COPY.renameUnavailable}</p>
    <div className="flex gap-2">
      <button className={PRIMARY} disabled={!lookExists || !renaming.name.trim() || renaming.name.trim() === renaming.method.name}
        onClick={() => void startRename()} type="button">{COPY.renameContinue}</button>
      <button className={BUTTON} onClick={() => setRenaming(null)} type="button">{COPY.cancel}</button>
    </div>
  </div> : null;

  const startWithGroup = (group: ProjectMethodSizeGroup) => {
    setInventory(null);
    setManualSamples(null);
    handSettingsEdited.current = false;
    setMarginEdited(false);
    setSettings(NEW_LOOK_SETTINGS);
    resetProof();
    setSizeChoice({ kind: 'group', group });
  };
  const chooseOneSizeForAll = () => {
    setInventory(null);
    setManualSamples(null);
    handSettingsEdited.current = false;
    setMarginEdited(false);
    setSettings(NEW_LOOK_SETTINGS);
    resetProof();
    const grouped = new Set(sizeSplit.groups.flatMap(group => group.photoIds));
    setSizeChoice({ kind: 'all', photoIds: baseScopeIds.filter(id => grouped.has(id)), otherPhotoIds: sizeSplit.otherIds });
  };
  const startGroupFromDonor = (group: ProjectMethodSizeGroup, donor: HandBuiltMethodSettings) => {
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
    : view === 'proof' ? reproof?.next || (importedLook && !importedLook.editedSettings) ? 'samples' : 'request'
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
      <span className={remaining.length || proofBusy ? 'sr-only' : 'text-[11px] text-secondary'} id="project-method-accept-help">
        {proofBusy ? proofStatus : remaining.length ? COPY.acceptRemainingHelp : COPY.acceptRemainingNone}
      </span>
    </div>
    <div className="flex flex-wrap items-end gap-2">
      <label className="grid gap-1 text-[12px] text-primary">{COPY.nameLabel}
        <input className="focus-ring h-8 w-52 rounded border border-border bg-input px-2 text-[12px] text-primary" disabled={saving} readOnly={Boolean(reproof)}
          maxLength={80} onChange={event => setLookName(event.currentTarget.value)} value={lookName} />
      </label>
      <button aria-describedby={saveBlocked || proofBusy ? 'project-method-save-help' : undefined} className={PRIMARY}
        disabled={Boolean(saveBlocked) || proofBusy} onClick={event => { focusAcceptedCount(event.currentTarget); void save(); }} type="button">{base ? COPY.saveVersion : COPY.saveLook}</button>
    </div>
    {proofStatus ? <p className="w-full text-[11px] text-secondary" id="project-method-save-help"
      data-project-methods-message={message ? 'true' : undefined} role="status">{proofStatus}</p> : null}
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
      onClick={() => void tryVersion(version, samples, readSource, engineSpend, keptTrials)}>{newSampleCount ? COPY.tryNewSample(newSampleCount) : COPY.continue}</button>
      : !reproof && !importedLook ? <button aria-describedby="project-method-sample-readiness" className={`${PRIMARY} w-fit`} disabled={!selection?.canTry}
        onClick={continueFromSamples} type="button">{COPY.continue}</button> : null}
  </div> : undefined;

  const runFooter = view === 'run' && runTarget && !runProgress && !runTarget.stale ? <div className="flex w-full flex-wrap items-center justify-between gap-3">
    <p className="min-w-0 flex-1 text-[11px] text-secondary">{leavesAfterApply ? COPY.runHelpOnPage : COPY.runHelp}</p>
    {leavesAfterApply ? <button className={`${BUTTON} w-fit`} disabled={runIds.length === 0} onClick={() => void run(true)} type="button">{RUNNING_COPY.watchHere}</button> : null}
    <button className={`${PRIMARY} w-fit`} disabled={runIds.length === 0} onClick={() => void run()} type="button">{COPY.run}</button>
  </div> : undefined;

  if (view === 'role') return <Dialog open title={ROLE_COPY.heading} description={ROLE_COPY.description}
    initialFocusRef={stepContent} surfaceClassName={FRAME_BODY_FILL_CLASS} surfaceWidthClass={FRAME_SIZE_CLASS} onOpenChange={open => { if (!open) onClose(); }}>
    <div className="focus-ring grid gap-3 py-3" ref={stepContent} tabIndex={-1}>
      {roleReturnView ? <button className={GHOST} type="button" onClick={() => setView(roleReturnView)}>
        <ChevronLeft aria-hidden="true" className="h-4 w-4" />{COPY.back}</button> : null}
      <ProjectRoleMethods key={`${project.id}:${project.createdAt}:${repeatGoal ?? ''}`} project={project}
        selectedIds={repeatGoal ? [] : selectedIds} repeatGoal={repeatGoal} readSource={readSource} onOpenInAsk={onOpenInAsk} />
    </div>
  </Dialog>;

  // The description introduces the flow once, on its first screen; later steps carry the trail instead.
  const firstScreen = view === 'list' || (!back && view !== 'review');
  const stepTrailIndex = STEP_TRAIL_INDEX[view];
  const narrowColumn = NARROW_COLUMN_CLASS[view] ?? '';
  // The visible step title shares the header row with Back and the trail; each step's own heading stays for focus and screen readers.
  const stepTitle = view === 'samples' ? COPY.samplesTitle : view === 'request' ? (base && settingsFromTeach ? COPY.handTitle : COPY.requestTitle)
    : view === 'proof' ? COPY.proofTitle : view === 'run' ? COPY.runTitle : null;
  // Review needs its height for photo pairs, so its Back joins the dialog title bar instead of taking a row.
  const backInTitleBar = view === 'review';
  const backControl = back ? <button aria-describedby={noSpareSample ? 'project-method-no-spare-sample' : undefined} className={GHOST}
        disabled={engineBusy || proofBusy || trialProgress !== null || runProgress !== null} ref={backButton} onClick={() => {
        sampleTrial.current?.abort();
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
          setReproof(null);
          setImportedLook(null);
          setRunTarget(null);
          setInventory(null);
          setSizeChoice(null);
          if (groupTargetIds) { setGroupTargetIds(null); setAffectedPhotoIds(null); onReviewJob?.(null, null); }
        }
        setView(back);
      }} type="button"><ChevronLeft aria-hidden="true" className="h-4 w-4" />{noSpareSample && back === 'request' ? COPY.editLookSettings : COPY.back}</button> : null;
  return <Dialog open title={COPY.title} description={scoped || !firstScreen ? undefined : COPY.description} initialFocusRef={stepContent}
    surfaceClassName={backInTitleBar ? `${FRAME_BODY_FILL_CLASS} ${FRAME_BODY_TIGHT_CLASS}` : FRAME_BODY_FILL_CLASS} surfaceWidthClass={FRAME_SIZE_CLASS} titleLeading={backInTitleBar ? backControl : undefined}
    returnFocusFallback={reviewSection ? () => document.querySelector<HTMLButtonElement>('[data-project-detail-back]') : undefined}
    footer={view === 'proof' ? proofFooter : view === 'review' ? <div className="w-full" ref={setReviewFooterHost} /> : view === 'request' ? <div className="w-full" ref={setRequestFooterHost} /> : view === 'run' ? runFooter : samplesFooter} dismissable={!engineBusy && !saving} showCloseButton={!engineBusy && !saving}
    onOpenChange={open => { if (!open && !engineBusy && !savingNow.current) { sampleTrial.current?.abort(); otherReadController.current?.abort(); onClose(); } }}>
    <div className={`focus-ring grid min-w-0 grid-cols-1 gap-3 rounded ${backInTitleBar ? '' : 'py-3'} ${narrowColumn}`}
      data-project-methods-view={view} ref={stepContent} tabIndex={-1}>
      {__AGENTIC_PROVIDERS__ && lastEngineRun && !staleLookId && !reproof && !runTarget?.stale && !runTarget?.browserOnly && view !== 'review' && !scoped ? <ProjectMethodRecoveredReceipt key={`${project.id}:${lastEngineRun.runId}`} offerConnection={view !== 'request'} projectId={project.id} run={lastEngineRun}
        showSettled={view === 'request'} onRecovered={setLastEngineRun} onDismiss={() => { clearLastProjectMethodRun(project.id, lastEngineRun.runId); setLastEngineRun(null); }} /> : null}
      {(view === 'list' || view === 'samples') && !scoped && hasRoleEdits ? <button className={`${BUTTON} w-fit`} type="button"
        onClick={() => { setRoleReturnView(view); setView('role'); }}>{ROLE_COPY.open}</button> : null}
      <input accept=".json,application/json" className="sr-only" data-project-method-file-input="true"
        onChange={event => void handleLookFilePicked(event.currentTarget.files?.[0])} ref={fileInputRef} tabIndex={-1} type="file" />
      {(back && !backInTitleBar) || stepTrailIndex !== undefined ? <div className="flex min-h-7 flex-wrap items-center gap-x-5 gap-y-2" data-project-method-step-header="true">
      {back && !backInTitleBar ? backControl : null}
      {stepTitle ? <span aria-hidden="true" className="min-w-0 truncate text-[15px] font-semibold text-primary" data-project-method-step-title="true">{stepTitle}</span> : null}
      {stepTrailIndex !== undefined ? <ProjectMethodStepTrail current={stepTrailIndex} /> : null}
      <span className="flex-1" />
      </div> : null}

      {view === 'list' || (view === 'teach-step' && teachStepContext?.returnTo === 'list') ? <div hidden={view !== 'list'}><section aria-labelledby="project-methods-saved" className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="focus-ring rounded text-[13px] font-semibold text-primary" data-project-method-step-heading id="project-methods-saved" tabIndex={-1}>{COPY.savedTitle}</h3>
          {!newPhotoLimit ? <div className="flex flex-wrap gap-2">
            {methodJobs.length > 0 && !fixedScope ? <button className={BUTTON} disabled={!reviewSelectionReady || !recentReviewId} onClick={() => {
              if (!recentReviewId) return;
              setJobId(recentReviewId); setView('review'); onReviewJob?.(recentReviewId);
            }} type="button">{COPY.reviewTitle}</button> : null}
            <button className={GHOST} onClick={openOtherProjects} type="button">{COPY.useOtherProjectLook}</button>
            <button className={GHOST} onClick={pickLookFile} type="button">{COPY.openLookFile}</button>
            <button className={PRIMARY} disabled={!!fixedScope && fixedScope.length < 3} onClick={() => { setImportedLook(null); setReproof(null); setBase(null); setAuthoredSettings(null); setInventory(null); setSizeChoice(null); handSettingsEdited.current = false; setMarginEdited(false); setSettings(NEW_LOOK_SETTINGS); setManualSamples(null); resetProof(); setView('samples'); }} type="button">{COPY.newMethod}</button>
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
        {saved && !saved.length && !unavailableCount && !loadMessage ? <p className="text-[12px] text-secondary">{COPY.noSaved}</p> : null}
        <ul className="grid gap-2">
          {(savedLooks ?? []).map(method => {
            const latest = method.versions.at(-1)!;
            const progress = coverage?.get(method.methodId);
            const newPhotoIds = newPhotoIdsFor(method.methodId);
            const waitingCount = waitingPhotoIdsFor(method.methodId).length;
            const uncoveredInNotice = newPhotoLimit ? progress?.newPhotoIds.filter(id => newPhotoLimit.has(id)) : undefined;
            const titleId = `project-method-saved-title-${method.methodId}`;
            const rowMenuItems: ProjectMethodReviewMenuItem[] = !newPhotoLimit && !fixedScope ? [
              {
                key: 'versions',
                label: COPY.versions,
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
              ...(!latest.stale ? [{
                key: 'rename',
                label: COPY.rename,
                dataAttribute: 'data-project-method-rename',
                opensDialog: false,
                onSelect: () => setRenaming({ method, name: method.name }),
              }] : []),
            ] : [];
            const savedSettingsRaw = handBuiltSettingsOf(latest.version);
            const proofMargin = latest.proof.parameters?.margin;
            const savedSettings = savedSettingsRaw
              ? (typeof proofMargin === 'number' ? { ...savedSettingsRaw, margin: proofMargin } : savedSettingsRaw)
              : null;
            const metaParts = [
              method.sourceProjectName ? COPY.fromProject(method.sourceProjectName) : '',
              COPY.version(latest.version.version),
              progress ? COPY.coverage(progress.kept, progress.total, progress.prepared, newPhotoIds?.length ?? 0, waitingCount) : '',
            ].filter(Boolean);
            return <li className="group grid gap-2 rounded-lg bg-panel-raised p-3" data-project-method-saved={method.methodId} key={method.methodId}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                {latest.samplePreviewDataUrl && isBoundedLocalLibraryThumbnail(latest.samplePreviewDataUrl)
                  ? <span className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-lg bg-input" data-project-method-saved-preview="true">
                    <img alt="" className="max-h-full max-w-full object-contain" src={latest.samplePreviewDataUrl} /></span>
                  : <span aria-hidden="true" className="h-12 w-12 shrink-0 rounded-lg bg-input" />}
                <div className="min-w-[12rem] flex-1">
                  <p className="truncate text-[13px] font-medium text-primary" id={titleId}>{method.name}</p>
                  <p className="truncate text-[11px] tabular-nums text-secondary" data-project-method-saved-meta="true">
                    {metaParts.map((part, index) => <span key={part}>{index > 0 ? ' · ' : ''}<span>{part}</span></span>)}</p>
                  {/* The settings sentence appears on hover, on keyboard focus anywhere in the row, and when Versions is open. */}
                  <div className={`${expanded === method.methodId ? 'grid' : 'hidden group-focus-within:grid group-hover:grid'} gap-0.5`} data-project-method-saved-details="true">
                    {savedSettings ? <p className="text-[11px] text-secondary" data-project-method-saved-summary="true">{projectMethodSettingsSummary(savedSettings)}</p> : null}
                    <p className="text-[11px] text-secondary">
                      {COPY.provenOn(latest.proof.trials.length)}
                      {typeof latest.savedAt === 'number' && Number.isFinite(latest.savedAt)
                        ? ` · ${COPY.lookUpdatedRelative(formatRecentRelativeTime(latest.savedAt))}`
                        : ''}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {latest.stale ? !fixedScope && <button aria-describedby={titleId} className={TINTED} onClick={() => void retryStale(method, latest)} type="button">{COPY.retryStaleLook}</button> : fixedScope ? (
                    !newPhotoLimit && fixedScope.length > 0 ? <button aria-describedby={titleId} className={TINTED} onClick={() => { pendingAutoNewScope.current = false; setRunScope('selection'); setRunTarget(latest); setView('run'); }} type="button">{COPY.applySelected}</button> : null
                  ) : newPhotoLimit ? (
                    uncoveredInNotice?.length ? <button aria-describedby={titleId} className={PRIMARY} onClick={() => {
                      pendingAutoNewScope.current = false;
                      setRunTarget({ ...latest, newPhotoIds: uncoveredInNotice });
                      setView('run');
                    }} type="button">
                      {uncoveredInNotice.length === newPhotoIds?.length ? COPY.applyNew(uncoveredInNotice.length) : COPY.applyWaiting(uncoveredInNotice.length)}
                    </button> : null
                  ) : <>
                    {newPhotoIds?.length ? <button aria-describedby={titleId} className={TINTED} onClick={() => openRun(method.methodId, latest, 'new')} type="button">
                      {COPY.applyNew(newPhotoIds.length)}
                    </button> : null}
                    <button aria-describedby={titleId} className={newPhotoIds?.length ? BUTTON : TINTED} onClick={() => openRun(method.methodId, latest)} type="button">{COPY.apply}</button>
                    {savedSettings && latest.version.definition.schema === 'general-image-method-v6' ? (
                      <button aria-describedby={titleId} className={GHOST} onClick={() => editLookSettings(method, latest, true)}
                        title={EDIT_COPY.editLookHelp} type="button">{EDIT_COPY.editLook}</button>
                    ) : null}
                    {__AGENTIC_PROVIDERS__ && projectPhotoIds.length >= 6 && latest.version.definition.schema === 'general-image-method-v6' ? (
                      <button aria-describedby={titleId} className={GHOST} disabled={Boolean(updatingStep || removingMarginMark)}
                        onClick={event => openTeachFromSaved(method, event.currentTarget)} type="button">{TEACH_COPY.teachStepAction}</button>
                    ) : null}
                  </>}
                  <ProjectMethodReviewMenu ariaDescribedBy={titleId} triggerClassName={GHOST} items={rowMenuItems} side="bottom" triggerDataAttribute="data-project-method-saved-menu" />
                </div>
              </div>
              {latest.stale ? <p className="text-[12px] text-secondary">{COPY.staleLook}</p> : null}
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
              {renaming?.method.methodId === method.methodId ? renameForm(true) : null}
              {expanded === method.methodId ? <ul className="grid gap-1">
                {method.versions.map(entry => <li className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-primary" key={entry.version.contentDigest}>
                  <span>{entry.version.definition.name} · {COPY.version(entry.version.version)} · {COPY.provenOn(entry.proof.trials.length)}
                    {entry.stale ? ` · ${COPY.earlierVersion}` : ''}</span>
                  <span className="flex gap-1.5">
                    {!latest.stale || !entry.stale ? <button className={BUTTON} onClick={() => {
                      if (entry.stale) void retryStale(method, entry);
                      else openRun(method.methodId, entry);
                    }} type="button">
                      {entry.stale ? COPY.retryStaleLook : COPY.rerun}
                    </button> : null}
                    <button className={`${BUTTON} hover:border-danger`} onClick={() => setDeleting(entry.version)} type="button">{COPY.deleteVersion}</button>
                  </span>
                </li>)}
              </ul> : null}
            </li>;
          })}
        </ul>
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
              {sampleQuery ? <button className={BUTTON} onClick={() => setSampleQuery('')} type="button">{FIND_COPY.clear}</button> : null}
              <input aria-label={FIND_COPY.label} autoComplete="off" className="focus-ring h-8 w-[280px] max-w-full rounded border border-border bg-input px-2 text-[12px] text-primary"
                id="project-method-sample-find" onChange={event => setSampleQuery(event.target.value)} placeholder={FIND_COPY.placeholder}
                type="text" value={sampleQuery} />
            </> : null}
            {!reproof && !importedLook && !keptTrials.length && !newPhotoLimit ? <button className={BUTTON} onClick={pickLookFile} type="button">{COPY.openLookFile}</button> : null}
          </div>
        </div>
        {!reproof && !importedLook && !keptTrials.length && !newPhotoLimit ? <ProjectMethodBrandKitBar disabled={proofBusy || trialProgress !== null}
          onStart={look => applyImportedLook(look, 'list')} /> : null}
        {choosingSizeGroup ? <ProjectMethodMixedSizesPrompt documentById={documentById} onChooseGroup={startWithGroup}
          onUseOneSize={chooseOneSizeForAll} split={sizeSplit} /> : <>
          {sizeChoice?.kind === 'group' && sizeChoice.fromSavedList ? <p className="text-[12px] text-primary">
            {projectMethodSettingsSummary(settings)}
          </p> : null}
          {importedLook ? <ProjectMethodImportedBanner canShowActions={!keptTrials.length && scopeIds.length >= 3}
            canTry={Boolean(selection?.canTry)} canTryDirectly={canTryImportedDirectly}
            maxEnlargementDefaulted={importedLook.maxEnlargementDefaulted} name={importedLook.name}
            onChangeSettings={() => { pinSamples(); setImportedLook({ ...importedLook, editedSettings: true }); setView('request'); }}
            onTry={continueFromSamples} settingsSummary={projectMethodSettingsSummary(settings)}
            sourceProjectName={importedLook.sourceProjectName} /> : null}
          {reproof ? <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12px] text-primary">{reproof.next
              ? reproof.next.provenance.model === 'on-device' ? projectMethodSettingsSummary(reproof.settings) : COPY.retrySavedSettings(reproof.settings.name)
              : COPY.retryNeedsSetup}</p>
            {!keptTrials.length && scopeIds.length >= 3 ? <button className={PRIMARY} disabled={!selection?.canTry}
              onClick={continueFromSamples} type="button">{reproof.next ? COPY.tryOnSamples : COPY.retrySetUp}</button> : null}
          </div> : null}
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
            <ul className="grid grid-cols-6 gap-2" onKeyDown={event => {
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
                  className="focus-ring group grid h-full w-full min-w-0 content-start gap-1 rounded-lg p-1 text-left transition-colors duration-150 hover:bg-panel-raised aria-pressed:bg-accent-surface"
                  data-project-method-sample-option={id}
                  onFocus={() => setFocusedSampleId(id)} tabIndex={id === sampleTabStop ? 0 : -1}
                  onClick={() => setManualSamples(chosen ? samples.filter(item => item !== id) : [...samples, id])} type="button">
                  <span className={`relative grid aspect-square w-full place-items-center overflow-hidden rounded-lg bg-input ${chosen ? 'ring-2 ring-accent' : 'group-hover:ring-1 group-hover:ring-border'}`}>
                    {hasPreview ? <LibraryThumbnailImage className="max-h-full max-w-full object-contain" fallback={null} value={ref?.thumbnail} wrapperClassName="flex h-full w-full items-center justify-center" /> : null}
                    {unavailable ? <span className="px-1 text-center text-[11px] text-secondary">{COPY.samplePreviewUnavailable}</span> : null}
                    {suggestedHere ? <span className="absolute bottom-1 left-1 rounded-full bg-black/70 px-1.5 py-0.5 text-[11px] text-white">{COPY.suggested}</span> : null}
                    {/* The check sits top-left like the project grid's: filled when chosen, an empty ring on hover or focus. */}
                    <span aria-hidden="true" className={`absolute left-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full transition-opacity duration-150 ${chosen
                      ? 'bg-action text-white shadow-sm'
                      : 'border-2 border-white bg-black/25 opacity-0 shadow-sm group-hover:opacity-100 group-focus-visible:opacity-100'}`}
                      data-project-method-sample-check={chosen ? 'chosen' : 'available'}>
                      {chosen ? <Check className="h-3 w-3" /> : null}
                    </span>
                  </span>
                  <ProjectMethodMiddleName className="text-[11px] text-secondary" name={title} />
                  {/* Every tile reserves this line so rows are even; the whole note stays the button's description. */}
                  <span className="flex min-h-4 min-w-0 items-center gap-1 text-[11px] text-secondary">
                    {note ? <span className="flex min-w-0 items-center gap-1" data-project-method-sample-status={note.kind} title={note.text}>
                      <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${note.kind === 'needs-check' ? 'bg-warn' : 'bg-secondary'}`} />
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
      <ProjectMethodRequest project={project} samples={samples} readSource={readSource} readSourceQuietly={readSourceWithoutPrompt}
        settings={settings} engineBusy={engineBusy} blockedReason={requestBlockedReason} localOnly={Boolean(reproof || fixedScope || (base && settingsFromTeach))}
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
        onUsePhotoSize={usePhotoSize} onLogosEdited={() => setLogosEdited(true)} sizeScope={sourcePhotos}
        onSettingsChange={updateSettings} onTry={() => void tryOnSamples()} footerHost={requestFooterHost} onBusy={setEngineBusy} onRunChange={setLastEngineRun}
        lastRun={lastEngineRun} canUseAuthoredSettings={!sameHandSettings(settings, mappedSettings)}
        onUseOnDevice={() => applyAuthoredSettings(mappedSettings)}
        onReturnToResults={version && trials.length === samples.length && trials.length > 0 && trials.every(trial => samples.includes(trial.refId))
          ? () => setView('proof') : undefined}
        onAuthored={async (result, previews) => {
          const authored = await newProjectMethodVersion(result.method, result.model);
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
      {liveStageShown ? <ProjectMethodLiveStage disabled={engineBusy} documents={documentById} preview={livePreview} samples={samples} settings={settings} /> : null}
      </div> : null}

      {view === 'proof' ? <section aria-labelledby="project-methods-proof" className={SECTION}>
        <h3 className="focus-ring sr-only" data-project-method-step-heading id="project-methods-proof" tabIndex={-1}>{COPY.proofTitle}</h3>
        {engineSpend ? <p className="text-[11px] text-secondary" role="status">{COPY.engineSpend(engineSpend)}</p> : null}
        <p className="text-[12px] text-secondary">{COPY.proofHelp}</p>
        {noSpareSample ? <p className="text-[12px] text-primary" id="project-method-no-spare-sample" role="status">
          {COPY.noSpareSample}{back === 'samples' ? ` ${COPY.noSpareSampleFixedLook}` : ''}
        </p> : null}
        {sampleCheckStatus ? <p className="text-[12px] text-secondary" data-project-method-sample-readiness="true" role="status">{sampleCheckStatus}</p> : null}
        {trialProgress !== null ? <p className="text-[12px] text-primary" data-project-method-sample-progress="true" role="status">{COPY.trying(trialProgress, samples.length)}</p> : null}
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
            const cardFix = sizingFix && refused.includes(trial)
              ? {
                  label: sizingFix.size ? COPY.fixSampleSize(sizingFix.size.width, sizingFix.size.height) : COPY.fixSampleMargin(sizingFix.margin * 100),
                  retry: () => retryWithSizingFix(sizingFix),
                  reason: COPY.sampleWouldEnlarge,
                }
              : markOverlapRefused.includes(trial)
                ? {
                    label: COPY.fixSampleRemoveLogo,
                    retry: retryWithRemovedLogo,
                    help: COPY.fixSampleRemoveLogoHelp,
                  }
                : undefined;
            const substitute = substituteId && failedSuggestedTrials.includes(trial)
              ? checkedSubstitute
                ? { label: COPY.sampleSubstitute(sampleTitle(checkedSubstitute)), retry: () => trySubstitute(trial.refId, checkedSubstitute) }
                : { label: COPY.sampleSubstituteChecking }
              : undefined;
            return <ProjectMethodSampleCard accepted={decisions.get(trial.refId) === 'accepted'} busy={proofBusy || Boolean((sizingFix || markOverlapRefused.length > 0) && trialProgress !== null)} key={trial.refId}
              maskInspector={maskInspector}
              onAccept={button => { focusAcceptedCount(button); void acceptSamples([trial]); }} onReject={() => rejectSample(trial)}
              onReplace={sampleChangeLabel ? () => replaceSample(trial.refId) : undefined} replaceLabel={sampleChangeLabel ?? undefined}
              photo={documentById.get(trial.refId)} rejected={decisions.get(trial.refId) === 'rejected'} previousSettings={previousTrials.includes(trial.refId)}
              fix={cardFix} substitute={substitute} targetSize={methodSize(version)} trial={trial} />;
          })}
        </ul>
      </section> : null}

      {view === 'run' ? <section aria-labelledby="project-methods-run" className={SECTION}>
        <h3 className="focus-ring sr-only" data-project-method-step-heading id="project-methods-run" tabIndex={-1}>{COPY.runTitle}</h3>
        {!runTarget && !runProgress ? <p className="text-[12px] text-secondary" role="status">{COPY.loadingSavedLook}</p> : null}
        {runTarget ? <>
          <p className="text-[12px] text-primary">{runTarget.version.definition.name} · {COPY.version(runTarget.version.version)} · {COPY.provenOn(runTarget.proof.trials.length)}</p>
          {(runTarget.sourceProjectName ?? runMethod?.sourceProjectName) ? <p className="text-[11px] text-secondary">{COPY.fromProject((runTarget.sourceProjectName ?? runMethod?.sourceProjectName)!)}</p> : null}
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
          <p className="text-[12px] text-secondary">{COPY.staleLook}</p>
          {!fixedScope && !runTarget.offlineOnly && runMethod && runEntry ? <button className={`${PRIMARY} w-fit`} onClick={() => void retryStale(runMethod, runEntry)} type="button">{COPY.retryStaleLook}</button> : null}
        </> : <>
          {runScopeOptions.length === 1
            ? <p className="text-[12px] text-primary">{runScopeOptions[0]!.label}</p>
            : runScopeOptions.length > 1 ? <div className="grid gap-1" data-project-method-scope="true">
              <p className="text-[11px] text-secondary">{COPY.runScopeLabel}</p>
              {runScopeOptions.length <= 3
                ? <div><ToggleGroup items={runScopeOptions.map(({ scope, label }) => ({ value: scope, label }))} label={COPY.runScopeLabel}
                  onValueChange={next => { pendingAutoNewScope.current = false; setRunScope(next as RunScope); }} value={effectiveRunScope} /></div>
                : <fieldset className="grid gap-1 text-[12px] text-primary">
                  {runScopeOptions.map(({ scope, label }) => <label className="flex items-center gap-1.5" key={scope}>
                    <input checked={effectiveRunScope === scope} className="focus-ring accent-accent" name="project-method-scope"
                      onChange={() => { pendingAutoNewScope.current = false; setRunScope(scope); }} type="radio" />
                    {label}
                  </label>)}
                </fieldset>}
            </div> : null}
          {scopedRunIds ? <p className="text-[12px] text-primary">{scopedRunIds.length
            ? runTarget?.retryPhotoId
              ? COPY.runAgainPhoto(documentById.get(runTarget.retryPhotoId)?.title ?? runTarget.retryPhotoId)
              : fixedScope ? COPY.runSelection(scopedRunIds.length)
                : newPhotos?.waitingToTry ? PROJECT_CARD_COPY.tryPhotoScope(scopedRunIds.length)
                : [scopedArrivals > 0 ? COPY.runNew(scopedArrivals) : null,
                  scopedRunIds.length > scopedArrivals ? COPY.runWaiting(scopedRunIds.length - scopedArrivals) : null].filter(Boolean).join(' · ')
            : COPY.newScopeUnavailable}</p> : null}
          {runTarget && !runProgress ? <SmallerPhotosNotice onSelect={selectSmaller} photos={runSmaller} size={runSize} /> : null}
          {runSizeMix && !runProgress ? <p className="text-[11px] text-secondary">{runSizeMix}</p> : null}
          {runOtherSizeCount > 0 && !runProgress ? <p className="text-[11px] text-secondary">{COPY.mixedSizesOthers(runOtherSizeCount)}</p> : null}
          {runTarget && !runProgress ? <MuchSmallerResultNotice onSelect={selectSmaller} photos={runShrunk} size={runSize} /> : null}
          {runProgress ? <div className="flex flex-wrap items-center gap-2">
            <p className="text-[12px] text-primary" role="status">
              {runProgress.controller.signal.aborted ? COPY.runStopping
                : runProgress.done === runProgress.total ? COPY.starting : COPY.reading(runProgress.done, runProgress.total)}
            </p>
            {runProgress.done < runProgress.total ? <button className={BUTTON} disabled={runProgress.controller.signal.aborted}
              onClick={() => stopProjectMethodRunIntake(project.id)} type="button">{COPY.stopRun}</button> : null}
          </div> : null}
        </>}
      </section> : null}

      {/* Teach temporarily hides Review so comparisons and expanded groups are still there on return. */}
      {(view === 'review' || (view === 'teach-step' && teachStepContext?.returnTo === 'review')) && jobId ? <div hidden={view !== 'review'}>
        <ProjectMethodReview actions={actions} footerHost={view === 'review' ? reviewFooterHost : null}
          initialSection={focusAfterRefId ? 'checks' : jobId === reviewJobId ? reviewSection : undefined}
          focusAfterRefId={focusAfterRefId}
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
          onChangeSettings={!newPhotos && !scopedRunIds && (!scoped || reviewedVersion?.version.provenance.model === 'on-device') && reviewedVersion && handBuiltSettingsOf(reviewedVersion.version) ? editReviewedSettings : undefined} />
      </div> : null}

      {__AGENTIC_PROVIDERS__ && view === 'teach-step' && teachStepContext && LazyProjectMethodTeachStep ? (
        <Suspense fallback={<p className="text-[12px] text-secondary" role="status">{COPY.loadingSavedLook}</p>}>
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
            subjectEvidence={browserProjectMethodSubjectEvidence}
          />
        </Suspense>
      ) : null}

      {message && view !== 'proof' ? <p aria-live="polite" className="text-[12px] text-primary" data-project-methods-message="true" role="status">{message}</p> : null}
    </div>
    {deleting ? <Dialog description={COPY.deleteConfirm(deleting.definition.name, deleting.version)} onOpenChange={open => { if (!open) setDeleting(null); }} open role="alertdialog" title={COPY.deleteTitle}>
      <div className="flex justify-end gap-2 pt-3">
        <button className={BUTTON} onClick={() => setDeleting(null)} type="button">{COPY.cancel}</button>
        <button className={`${BUTTON} hover:border-danger`} onClick={() => { const target = deleting; setDeleting(null); void deleteProjectMethodVersion(project.id, target).then(() => { onLooksChanged?.(); return reload(); }); }} type="button">{COPY.deleteAction}</button>
      </div>
    </Dialog> : null}
    {proofSheetMethod ? (
      <ProjectMethodProofSheetDialog
        onClose={() => setProofSheetMethod(null)}
        project={project}
        source={{ kind: 'method', method: proofSheetMethod }}
      />
    ) : null}
  </Dialog>;
}
