import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import { KEEP_SIZE_MIN_FILL, resolveReplacementMarkInsets } from '@/lib/automation/generalImage/methodRecipeTypes';
import type { ProjectMethodAuthoringSpend } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import type { MethodSampleProof } from '@/lib/automation/generalImage/methodSampleProof';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { projectMethodPhotos } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import { MAX_PROJECT_METHOD_TARGETS } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { Size } from '@/lib/marketplace/types';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { shortenName } from '@/lib/shell/copyFormat';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { acceptProjectSample, localThumbnailDataUrls, prewarmProjectMethodSampleTrials, projectSampleOption, proveProjectMethod, saveProvenProjectMethod, successorProjectMethod,
  suggestProjectSamples, tryProjectMethodOnSamples, type ProjectMethodSourceReader, type ProjectSampleOption, type ProjectSampleTrial,
  type SavedProjectMethod, type ThumbnailPixels } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { HAND_BUILT_DEFAULTS, HAND_BUILT_MARGIN_TEXT_DEFAULT, HAND_BUILT_MAX_ENLARGEMENT_DEFAULT, HAND_BUILT_WHEN_TOO_SMALL_DEFAULT, handBuiltMethodVersion,
  handBuiltSettingsOf, handBuiltSizeIssue, validHandBuiltBackground, type HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { documentContentVersionKey, learnProjectBrandMarks } from '@/ui/projects/project-methods-lazy/projectMethodBrandMarks';
import { projectMethodSettingsName, projectMethodSettingsSummary } from '@/ui/projects/project-methods-lazy/ProjectMethodRequest';
import { createProjectMethodLivePreview, type ProjectMethodLivePreview } from '@/ui/projects/project-methods-lazy/projectMethodLivePreview';
import { browserProjectMethodSubjectEvidence } from '@/ui/projects/project-methods-lazy/projectMethodBrowserSubject';
import { findPassingSamples, nextSampleCandidates, samplePassed } from './findPassingSamples';
import { shouldWarmLookObjectModel, warmLookObjectModel } from '@/ui/projects/project-methods-lazy/projectMethodSampleTrialClient';
import type { prepareProjectLookReproof } from '@/ui/projects/project-methods-lazy/projectMethodReproof';
import type { ImportedProjectLook } from '@/ui/projects/project-methods-lazy/projectMethodShare';
import { mixedShapeSquare, preferModalSizeProjectMethodOptions, projectMethodDefaults, projectMethodPhotoSize, projectMethodSizeMix, projectMethodSizeSplit, projectMethodSizingFix,
  representativeProjectMethodSize, sameProjectMethodSize, withinProjectMethodSizeGroup, type ProjectMethodSizeGroup,
  type ProjectMethodSizingFix } from '@/ui/projects/project-methods-lazy/projectMethodSizing';
import { UNASSESSED_PROJECT_SAMPLE, type ProjectSampleSubject } from '@/ui/projects/project-methods-lazy/projectMethodSampleSubject';
import { useObjectModelNeed } from '@/ui/projects/away/objectModelNeed';
import { hasOwnEdit } from '@/ui/projects/overview/projectOverview';
import { projectMethodSubjectEvidence } from '@/ui/projects/project-methods-lazy/projectMethodSamConnection';
import { PROJECT_METHODS_COPY as COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { useProjectSampleSubjectChecks } from '@/ui/projects/project-methods-lazy/useProjectSampleSubjectChecks';

// Look authoring for one project: the scope, the samples, the settings, Try on Samples, the sample decisions and Save.
// Lifted out of ProjectLooksDialog unchanged so the project page can author the same Look without the dialog. The
// host owns which step shows (`view`) and the status line (`setMessage`); this hook never reads dialog DOM or open state.
export type SizeScopeChoice = { readonly kind: 'group'; readonly group: ProjectMethodSizeGroup; readonly fromSavedList?: true }
  | { readonly kind: 'all'; readonly photoIds: readonly string[]; readonly otherPhotoIds: readonly string[] }
  | null;

async function queryOnlyReadPermission(handle: FileSystemFileHandle): Promise<boolean> {
  try { return await handle.queryPermission?.({ mode: 'read' }) === 'granted'; } catch { return false; }
}
export const readSource = (project: LibraryProject, id: string) => readProjectMethodSource(project, id, { ensureReadPermission });
export const readSourceWithoutPrompt = (project: LibraryProject, id: string) => readProjectMethodSource(project, id, { ensureReadPermission: queryOnlyReadPermission });
// Thumbnails supply fast border and tone features; product bounds come from the chosen originals.
const SAMPLE_PREVIEW_EDGE = 96;
const SAMPLE_READ_BATCH = 4;
const MAX_SAMPLE_READ_BATCH = 32;

export interface SampleInventory {
  readonly key: string;
  readonly seed: readonly ProjectSampleOption[];
  readonly options: readonly ProjectSampleOption[];
  readonly pending: readonly LibraryDocumentRef[];
  readonly batchSize: number;
}

export const NEW_LOOK_SETTINGS: HandBuiltMethodSettings = {
  name: '', request: COPY.requestDefault, margin: HAND_BUILT_DEFAULTS.margin,
  background: HAND_BUILT_DEFAULTS.background, shadow: HAND_BUILT_DEFAULTS.shadow,
};

export function methodSize(version: GeneralImageMethodVersion | null | undefined): Size | undefined {
  return version?.definition.schema === 'general-image-method-v6' ? version.definition.artifact.targetProfile : undefined;
}

export function sizeMixText(photos: readonly Size[]): string | undefined {
  const mix = projectMethodSizeMix(photos);
  return mix && COPY.includedSizeMix(mix.modalCount, mix.otherCount, mix.size.width, mix.size.height);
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

export function firstSamplePhotos(photos: readonly LibraryDocumentRef[], selected: readonly string[] | null): readonly LibraryDocumentRef[] {
  if (photos.length <= SAMPLE_READ_BATCH) return photos;
  const selectedSet = new Set(selected);
  const first = photos.filter(photo => selectedSet.has(photo.id));
  const unchosen = photos.filter(photo => !selectedSet.has(photo.id));
  const count = Math.max(0, SAMPLE_READ_BATCH - first.length);
  // Culled rejects and already-edited photos stay out of the first reads when enough others exist, or two of them in
  // the seed would leave too few others (MIN_SUGGESTED_SAMPLES) for suggestProjectSamples to skip them. With fewer
  // others than the batch, read every one of them first and fill up with edited photos, then rejects.
  const notRejected = unchosen.filter(photo => photo.flag !== 'reject');
  const unedited = notRejected.filter(photo => !hasOwnEdit(photo));
  const tier = unedited.length > 0 ? unedited : notRejected;
  if (tier.length > 0 && tier.length < count) {
    const edited = notRejected.filter(hasOwnEdit);
    const rejected = unchosen.filter(photo => photo.flag === 'reject');
    return [...first, ...unedited, ...edited, ...rejected].slice(0, first.length + count);
  }
  const remaining = tier.length >= count ? tier : unchosen;
  const size = representativeProjectMethodSize(photos);
  const matching = size ? remaining.filter(photo => withinProjectMethodSizeGroup(photo, size)) : remaining;
  const pool = matching.length >= count ? matching : remaining;
  // Spread the initial reads across the scope so a sorted catalogue offers more than its first few entries.
  const spread = Array.from({ length: count }, (_, index) =>
    pool[Math.floor(index * (pool.length - 1) / Math.max(1, count - 1))]!);
  return [...first, ...spread];
}

/**
 * Narrows usable options to the modal size group only after applying the edited/rejected preference, so a batch of
 * edited square photos cannot crowd out untouched photos of varied sizes.
 */
export function preferProjectSampleOptions<T extends ProjectSampleOption>(
  options: readonly T[],
  allSizes: readonly Size[],
): readonly T[] {
  const distinctCount = (items: readonly T[]) => new Set(items.map(item => item.sample.originalByteDigest)).size;
  const notRejected = options.filter(option => option.rejected !== true);
  const unedited = notRejected.filter(option => option.edited !== true);
  if (distinctCount(unedited) >= 3) return preferModalSizeProjectMethodOptions(unedited, allSizes);
  if (distinctCount(notRejected) >= 3) {
    const modal = preferModalSizeProjectMethodOptions(notRejected, allSizes);
    if (!unedited.length || modal === notRejected) return modal;
    const seen = new Set(unedited.map(option => option.sample.id));
    return [...unedited, ...modal.filter(option => !seen.has(option.sample.id))];
  }
  return preferModalSizeProjectMethodOptions(options, allSizes);
}

const NONE_TRIED: ReadonlySet<string> = new Set();

/** Picks a replacement for a failed suggested sample: untouched photos first, then non-rejected, then any remaining candidate. */
export function chooseSubstituteSample(
  options: readonly ProjectSampleOption[],
  ids: readonly string[],
  replacedIds: readonly string[],
  results: ReadonlyMap<string, ProjectSampleSubject | null> | null,
  trialSize: Size | undefined,
): string | undefined {
  const excluded = new Set([...ids, ...replacedIds]);
  const chosenDigests = new Set(options.filter(option => ids.includes(option.sample.id)).map(option => option.sample.originalByteDigest));
  const allCandidates = options.filter(({ sample, subjectRefusal }) =>
    !excluded.has(sample.id) && !chosenDigests.has(sample.originalByteDigest) && (!subjectRefusal || results?.has(sample.id)));
  const pick = (candidates: readonly ProjectSampleOption[]) => {
    const checked = candidates.find(({ sample }) => {
      const result = results?.get(sample.id);
      return result && !result.subjectRefusal && (result.subjectConfidence ?? 0) > 0;
    });
    if (checked) return checked.sample.id;
    const unchecked = candidates.filter(({ sample }) => !results?.has(sample.id));
    return (trialSize ? unchecked.find(({ sample }) => sameProjectMethodSize(sample, trialSize)) ?? unchecked[0] : unchecked[0])?.sample.id;
  };
  return pick(allCandidates.filter(option => option.rejected !== true && option.edited !== true))
    ?? pick(allCandidates.filter(option => option.rejected !== true))
    ?? pick(allCandidates);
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

export function sameHandSettings(left: HandControls, right: HandControls): boolean {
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

export function withAuthoredSettings(current: HandBuiltMethodSettings, authored: GeneralImageMethodVersion): HandBuiltMethodSettings {
  const mapped = handBuiltSettingsOf(authored, current);
  return mapped ? { ...mapped, name: current.name, request: current.request } : current;
}



/** The one repair a refused sample's card offers in the Check step, if any. */
export interface ProofSampleFix {
  readonly label: string;
  readonly retry: () => void;
  readonly reason?: string;
  readonly help?: string;
}

/** Picks a refused sample's repair: a sizing fix first, then the logo setting that refused it (keep or remove). */
export function proofSampleFix(trial: ProjectSampleTrial, from: {
  readonly sizingFix: ProjectMethodSizingFix | undefined;
  readonly refused: readonly ProjectSampleTrial[];
  readonly retryWithSizingFix: (fix: ProjectMethodSizingFix) => void;
  readonly markOverlapRefused: readonly ProjectSampleTrial[];
  readonly retryWithRemovedLogo: () => void;
  readonly logoUncertainRefused: readonly ProjectSampleTrial[];
  readonly retryWithLogosKept: () => void;
}): ProofSampleFix | undefined {
  const { sizingFix } = from;
  if (sizingFix && from.refused.includes(trial)) {
    return {
      label: sizingFix.size ? COPY.fixSampleSize(sizingFix.size.width, sizingFix.size.height) : COPY.fixSampleMargin(sizingFix.margin * 100),
      retry: () => from.retryWithSizingFix(sizingFix),
      reason: COPY.sampleWouldEnlarge,
    };
  }
  if (from.markOverlapRefused.includes(trial)) {
    return { label: COPY.fixSampleRemoveLogo, retry: from.retryWithRemovedLogo, help: COPY.fixSampleRemoveLogoHelp };
  }
  if (from.logoUncertainRefused.includes(trial)) {
    return { label: COPY.fixSampleKeepLogos, retry: from.retryWithLogosKept, help: COPY.fixSampleKeepLogosHelp };
  }
  return undefined;
}

/** What Save hands the host so it can open Apply on the saved Look. */
export interface ProjectLookSaved {
  readonly version: GeneralImageMethodVersion;
  readonly proof: MethodSampleProof;
  readonly reproof: boolean;
  readonly proofMarkScope: { readonly markLearningDocumentIds?: readonly string[]; readonly provedWithLearnedMarks?: true } | null;
  readonly sourceProjectName?: string;
  readonly sizeChoice?: { readonly photoIds: readonly string[]; readonly choice: NonNullable<SizeScopeChoice> };
}

/** The project page's suggested look, carried into the dialog's settings step by Change…, so it does not start over. */
export interface ProjectLookProposalHandoff {
  readonly sizeChoice: SizeScopeChoice;
  readonly samples: readonly string[];
  readonly settings: HandBuiltMethodSettings;
}

export interface ProjectLookAuthoringHost {
  readonly project: LibraryProject;
  readonly selectedIds: readonly string[];
  readonly targetPhotoIds?: readonly string[];
  /** The host's current step. Authoring reads only 'samples', 'request' and 'proof'; any other value means idle. */
  readonly view: string;
  readonly setView: (step: 'samples' | 'request' | 'proof') => void;
  /** Must be stable (a state setter): the proof effect lists it as a dependency. */
  readonly setMessage: (message: string | null) => void;
  readonly rereadSaved: (passive: boolean) => Promise<{ readonly methods: readonly SavedProjectMethod[]; readonly unreadableMethodIds?: readonly string[]; readonly unavailableCount?: number } | null | undefined>;
  readonly onLookSaved: (saved: ProjectLookSaved) => void;
  /**
   * The host tries the suggested samples on its own once they are chosen (the project page's proposal), so its first
   * trial will load the object model: start that load, download included, when sample setup starts instead.
   */
  readonly fetchObjectModelEarly?: boolean;
}

/** How the hook reaches the page's object-segmentation worker; tests pass a fake. */
export type LoadPageObjectSegmentation = () => Promise<Pick<typeof import('@/ui/canvas/segmentation-lazy/objectSegmentationClient'), 'fetchPageObjectModelEarly'>>;
const loadPageObjectSegmentation: LoadPageObjectSegmentation = () => import('@/ui/canvas/segmentation-lazy/objectSegmentationClient');

/**
 * Starts the object model's load (and its one-time download) in the page's worker now, rather than inside the first
 * sample trial. Returns a stop for a screen that goes before any trial asked for the model.
 */
export function fetchLookObjectModelEarly(load: LoadPageObjectSegmentation = loadPageObjectSegmentation): () => void {
  let stopped = false, stop: (() => void) | null = null;
  void load().then(client => { if (!stopped) stop = client.fetchPageObjectModelEarly(); }, () => undefined);
  return () => { stopped = true; stop?.(); };
}

export function useProjectLookAuthoring({ project, selectedIds, targetPhotoIds, view, setView, setMessage, rereadSaved, onLookSaved,
  fetchObjectModelEarly = false }: ProjectLookAuthoringHost) {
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
  const [engineSpend, setEngineSpend] = useState<ProjectMethodAuthoringSpend | null>(null);
  const [trialProgress, setTrialProgress] = useState<number | null>(null);
  const [decisions, setDecisionsState] = useState<ReadonlyMap<string, 'accepted' | 'rejected'>>(new Map());
  const decisionsNow = useRef(decisions);
  const setDecisions = (next: ReadonlyMap<string, 'accepted' | 'rejected'>) => { decisionsNow.current = next; setDecisionsState(next); };
  const [proof, setProof] = useState<{ version: GeneralImageMethodVersion; proof: MethodSampleProof } | null>(null);
  const [lookName, setLookName] = useState('');
  const [accepting, setAccepting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [startingTrial, setStartingTrial] = useState(false);
  const [waitingForLogos, setWaitingForLogos] = useState(false);
  const [quotaBlocked, setQuotaBlocked] = useState(false);
  const acceptingNow = useRef(false);
  const savingNow = useRef(false);
  const [proofMarkScope, setProofMarkScope] = useState<{
    readonly markLearningDocumentIds?: readonly string[];
    readonly provedWithLearnedMarks?: true;
  } | null>(null);
  const live = useRef(true);
  const startingTrialRef = useRef(false);
  const trialRun = useRef(0);
  const startTrialRun = useRef(0);
  const sampleTrial = useRef<AbortController | null>(null);
  useEffect(() => {
    live.current = true;
    trialRun.current += 1;
    startTrialRun.current += 1;
    return () => {
      live.current = false;
      startingTrialRef.current = false;
      sampleTrial.current?.abort();
    };
  }, [project.id]);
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
    return suggestProjectSamples(preferProjectSampleOptions(usable, sourcePhotos), sourcePhotos.length);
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
    const prioritized = preferProjectSampleOptions(usable, sourcePhotos);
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
  const [brandMarksState, setBrandMarksState] = useState<{
    readonly key: string;
    readonly markSet: BrandMarkSet | null;
    readonly complete: boolean;
  } | null>(null);
  const brandMarksReady = markScopePhotos.length === 0 || brandMarksState?.key === markScopeKey;
  const brandMarksComplete = markScopePhotos.length === 0 || (brandMarksState?.key === markScopeKey && brandMarksState.complete);
  const markSet = brandMarksState?.key === markScopeKey ? brandMarksState.markSet : null;
  // Pass null while no logos/overlays exist so finishing the full pass with 0 marks does not restart sample checks.
  const sampleCheckMarkSet = useMemo(() => {
    if (!markSet) return null;
    return markSet.templates.length > 0 || (markSet.overlayTemplates?.length ?? 0) > 0 ? markSet : null;
  }, [markSet]);
  // Live previews never prompt for folder access and never learn marks; they reuse a complete mark set when one is held.
  const previewNeed = useObjectModelNeed();
  const { watch: watchPreview, start: startPreview, finish: finishPreview } = previewNeed;
  const livePreview = useMemo(() => {
    const preview = createProjectMethodLivePreview(project, readSourceWithoutPrompt, watchPreview(browserProjectMethodSubjectEvidence),
      markSet && !markSet.unreadablePhotos ? markSet : null);
    const watched: ProjectMethodLivePreview = async (settings, refId, signal) => {
      const token = startPreview();
      const trial = await preview(settings, refId, signal);
      if (!signal.aborted) finishPreview(token);
      return trial;
    };
    return watched;
  }, [project, markSet, watchPreview, startPreview, finishPreview]);
  const trialNeed = useObjectModelNeed();
  const [samplesSearched, setSamplesSearched] = useState<{ readonly version: GeneralImageMethodVersion; readonly ids: ReadonlySet<string> } | null>(null);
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
  const brandMarksLearning = needsMarkLearning && !brandMarksComplete;
  // Resolves with the first usable mark set (first pass or full), or null when this learning run was cancelled.
  const markFirstPass = useRef<{ readonly key: string; readonly promise: Promise<{ readonly markSet: BrandMarkSet | null } | null> } | null>(null);
  useEffect(() => {
    if (!needsMarkLearning || markScopePhotos.length === 0 || brandMarksComplete) return;
    const controller = new AbortController();
    const markScopeProject: LibraryProject = markScopePhotos.length === project.documents.length
      ? project
      : { ...project, documents: [...markScopePhotos] };
    let settle!: (value: { readonly markSet: BrandMarkSet | null } | null) => void;
    markFirstPass.current = { key: markScopeKey, promise: new Promise(resolve => { settle = resolve; }) };
    void learnProjectBrandMarks(markScopeProject, readSourceWithoutPrompt, controller.signal, undefined, {
      useWorkers: true,
      onPreliminary: first => {
        if (controller.signal.aborted) return;
        settle({ markSet: first });
        // Unblock sample readiness on the preliminary pass without aborting the full 256-photo pass.
        if (live.current) {
          setBrandMarksState(current =>
            current?.key === markScopeKey && current.complete ? current : { key: markScopeKey, markSet: first, complete: false });
        }
      },
    })
      .then(learned => {
        settle({ markSet: learned });
        if (!controller.signal.aborted && live.current) setBrandMarksState({ key: markScopeKey, markSet: learned, complete: true });
      })
      .catch(() => {
        settle({ markSet: null });
        if (!controller.signal.aborted && live.current) setBrandMarksState({ key: markScopeKey, markSet: null, complete: true });
      });
    return () => { controller.abort(); settle(null); };
  }, [brandMarksComplete, markScopeKey, markScopePhotos, needsMarkLearning, project]);
  const automaticSettings = !base && !reproof && !importedLook && !authoredSettings;
  const inSampleSetup = view === 'samples' || view === 'request' || view === 'proof';
  // Warm one trial worker while samples are being picked, so the first Try skips the worker module load.
  useEffect(() => inSampleSetup ? prewarmProjectMethodSampleTrials() : undefined, [inSampleSetup]);
  // And start the cached object model the first sample's subject evidence needs, so that sample only infers.
  const warmObjectModel = shouldWarmLookObjectModel({ inSampleSetup, photoCount: projectPhotos.length, newLook: !base && !reproof && !importedLook });
  // The proposal tries its samples without a click, so it starts the model (downloading it on first use) right away.
  const earlyObjectModel = warmObjectModel && fetchObjectModelEarly;
  useEffect(() => warmObjectModel && !earlyObjectModel ? warmLookObjectModel() : undefined, [warmObjectModel, earlyObjectModel]);
  useEffect(() => earlyObjectModel ? fetchLookObjectModelEarly() : undefined, [earlyObjectModel]);
  const selectedSamples = manualSamples ?? continuedSuggestions?.ids ?? null;
  const failedSuggestedTrials = view === 'proof' && version
    && trialProgress === null && continuedSuggestions
    ? trials.filter(trial => continuedSuggestions.ids.includes(trial.refId) && trial.trial?.result.status !== 'checks-passed')
    : [];
  const chooseSubstitute = (results: ReadonlyMap<string, ProjectSampleSubject | null> | null) => {
    if (!failedSuggestedTrials.length || !continuedSuggestions || !options) return undefined;
    return chooseSubstituteSample(options, continuedSuggestions.ids, continuedSuggestions.replacedIds, results, methodSize(version));
  };
  // Wait for brand-mark learning before checking individual samples so corner-logo photos are not mislabelled.
  const { exactSubjects, suggested, substituteId } = useProjectSampleSubjectChecks(
    brandMarksReady && inSampleSetup,
    options, seedOptions, selectedSamples, suggestSamples, project, anchorClipped, sampleCheckMarkSet, chooseSubstitute,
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
  const framings = useMemo(() => allChosenChecked ? samples.flatMap(id => exactSubjects?.get(id)?.framing ?? []) : [],
    [allChosenChecked, samples, exactSubjects]);
  /** What the "photos" size choice stands for: the photos' own size. */
  const photoDefaults = useMemo(() => projectMethodDefaults(sourcePhotos, framings, samples.length), [sourcePhotos, framings, samples.length]);
  const newLook = !base && !reproof && !importedLook;
  // Judged on every photo, not on `sourcePhotos`: "one size for all" leaves wide photos out of its scope, yet the
  // project page's run frames them too.
  const mixedSquare = useMemo(() => newLook
    ? mixedShapeSquare(sizeChoice?.kind === 'group' ? sourcePhotos : baseSourcePhotos, projectMethodPhotoSize(sourcePhotos)) : undefined,
  [newLook, sizeChoice, sourcePhotos, baseSourcePhotos]);
  const proposedDefaults = useMemo(() => mixedSquare ? projectMethodDefaults(sourcePhotos, framings, samples.length, mixedSquare) : photoDefaults,
    [mixedSquare, sourcePhotos, framings, samples.length, photoDefaults]);
  const ownSizeChosen = Boolean(settingsDraft.size && photoDefaults.size && sameProjectMethodSize(settingsDraft.size, photoDefaults.size));
  const settings: HandBuiltMethodSettings = {
    ...settingsDraft,
    size: settingsDraft.size ?? proposedDefaults.size,
    margin: automaticSettings && !marginEdited ? (ownSizeChosen ? photoDefaults : proposedDefaults).margin : settingsDraft.margin,
    logos: automaticSettings && !logosEdited && (markSet?.templates.length ?? 0) > 0 ? { policy: 'remove' } : settingsDraft.logos,
  };
  const size = settings.size ?? HAND_BUILT_DEFAULTS.size;
  const resetProof = () => { setTrials([]); setPreviousTrials([]); setDecisions(new Map()); setProof(null); setProofMarkScope(null); setQuotaBlocked(false); setMessage(null); setEngineSpend(null); setReplacing(null); trialNeed.clear(); };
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
  }, [view, version, allAccepted, trials, decisions, setMessage]);

  const tryVersion = async (next: GeneralImageMethodVersion, ids: readonly string[], reader: ProjectMethodSourceReader = readSource,
    spend: ProjectMethodAuthoringSpend | null = null, kept: readonly ProjectSampleTrial[] = [], previous: readonly string[] = previousTrials) => {
    if (!live.current) return null;
    if (kept.length) { setProof(null); setQuotaBlocked(false); setMessage(null); setReplacing(null); trialNeed.clear(); } else resetProof();
    const needToken = trialNeed.start();
    setPreviousTrials(previous.filter(id => kept.some(t => t.refId === id) && ids.includes(id)));
    sampleTrial.current?.abort();
    const runId = ++trialRun.current;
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
        if (signal.aborted || !live.current || trialRun.current !== runId) return;
        arrived.push(trial); setTrials(inOrder()); setTrialProgress(arrived.length);
      }, signal, fixedScope ? undefined : trialNeed.watch(reproof || next.provenance.model === 'on-device' ? browserProjectMethodSubjectEvidence : projectMethodSubjectEvidence), reusableMarkSet, learningDocs, learned => {
        if (signal.aborted || trialRun.current !== runId) return;
        learnedForProof = learned;
      });
      if (!signal.aborted && live.current && trialRun.current === runId) {
        setTrials(inOrder());
        setProofMarkScope({
          ...(learningDocIds?.length ? { markLearningDocumentIds: learningDocIds } : {}),
          ...(learnedForProof && learnedForProof.templates.length > 0 ? { provedWithLearnedMarks: true as const } : {}),
        });
        return inOrder();
      }
    } catch (error) {
      if (!signal.aborted && live.current && trialRun.current === runId) setMessage(error instanceof Error && error.message === COPY.staleLook ? COPY.editorUpdatedLook : COPY.saveRefused);
    } finally {
      if (!signal.aborted && live.current && trialRun.current === runId) { setTrialProgress(null); trialNeed.finish(needToken); }
    }
    return null;
  };
  const cancelPendingTrial = () => {
    trialRun.current++;
    startTrialRun.current++;
    startingTrialRef.current = false;
    sampleTrial.current?.abort();
    sampleTrial.current = null;
    if (live.current) {
      setStartingTrial(false);
      setWaitingForLogos(false);
      setTrialProgress(null);
    }
  };
  const stopTrial = () => {
    cancelPendingTrial();
    if (live.current) setMessage(COPY.trialStopped);
  };
  const measuringMargin = automaticSettings && !marginEdited && Boolean(sampleCheckStatus && !allChosenChecked);
  const requestBlockedReason = samples.length < 3 || samples.length > 5 ? COPY.requestSamplesNeeded : null;
  // An unset size means the proposal, so with a proposed square the photos' own size has to be set by name.
  const usePhotoSize = () => { handSettingsEdited.current = true; setSettings(current => ({ ...current, size: mixedSquare ? photoDefaults.size : undefined })); };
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
    if (startingTrialRef.current || engineBusy || (!changedSettings && requestBlockedReason)) return;
    const run = ++startTrialRun.current;
    startingTrialRef.current = true;
    setStartingTrial(true);
    try {
      let chosen = changedSettings ?? settings;
      if (!changedSettings && automaticSettings && !logosEdited && !brandMarksReady) {
        // ADR 0195: never build the Look before the first logo pass, or Remove it silently becomes Keep it.
        setWaitingForLogos(true);
        let pass = markFirstPass.current;
        for (let tries = 0; pass && pass.key === markScopeKey && tries < 3; tries++) {
          const first = await pass.promise;
          if (!live.current || startTrialRun.current !== run) return;
          if (first) {
            if (first.markSet && first.markSet.templates.length > 0) chosen = { ...chosen, logos: { policy: 'remove' } };
            break;
          }
          if (markFirstPass.current === pass) return;
          pass = markFirstPass.current;
        }
        if (live.current && startTrialRun.current === run) setWaitingForLogos(false);
      }
      if (!live.current || startTrialRun.current !== run) return;
      let next = reproof?.next ?? (!changedSettings && importedLook && !importedLook.editedSettings ? importedLook.next : null);
      if (!next) {
        const name = chosen.name.trim() || importedLook?.name || projectMethodSettingsName(chosen);
        const built = await handBuiltMethodVersion({ ...chosen, name, request: projectMethodSettingsSummary(chosen) });
        if (!live.current || startTrialRun.current !== run) return;
        next = base ? await successorProjectMethod(base.versions.at(-1)!.version, base.versions.map(v => v.version), built) : built;
      }
      if (!live.current || startTrialRun.current !== run) return;
      if (!next) { setMessage(COPY.saveRefused); return; }
      if (changedSettings) {
        handSettingsEdited.current = true;
        setMarginEdited(true);
        setSettings(changedSettings);
        setDecisions(new Map());
      }
      setLookName(next.definition.name);
      await tryVersion(next, samples, readSource, null, kept, kept.map(t => t.refId));
    } catch { if (live.current && startTrialRun.current === run) setMessage(COPY.saveRefused); }
    finally {
      if (startTrialRun.current === run) {
        startingTrialRef.current = false;
        if (live.current) {
          setStartingTrial(false);
          setWaitingForLogos(false);
        }
      }
    }
  };
  const proofSettings = version?.provenance.model === 'on-device' && !reproof ? handBuiltSettingsOf(version) : null;
  const refused = trials.filter(t => t.enlargementFraming && !previousTrials.includes(t.refId));
  const sizingFix = proofSettings?.size ? projectMethodSizingFix(
    // The refused photos' own size would bring back one photo's shape where a square was proposed for many.
    mixedSquare ? [] : refused.flatMap(t => t.witness ?? []), refused.flatMap(t => t.enlargementFraming ?? []),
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
  // The opposite case: Remove refused a photo because no logo could be confirmed on it (a set where only some photos
  // carry a badge). The person may keep logos instead; it is marked as chosen by hand so the logo pass never flips it back.
  const logoUncertainRefused = proofSettings && proofSettings.logos?.policy === 'remove'
    ? trials.filter(t => !previousTrials.includes(t.refId)
      && t.trial?.result.status === 'needs-check'
      && Boolean(t.trial.result.receipt.failures?.includes('logo-uncertain')))
    : [];
  const retryWithLogosKept = () => {
    if (!proofSettings || trialProgress !== null || acceptingNow.current || savingNow.current) return;
    setLogosEdited(true);
    void tryOnSamples({ ...proofSettings, name: settings.name, logos: { policy: 'keep' } });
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
  // Offered only when picking by hand is the sole way on: too few passed, the look model is here, and other photos are left.
  const keptPassing = trials.filter(trial => samplePassed(trial) && !previousTrials.includes(trial.refId) && decisions.get(trial.refId) !== 'rejected');
  const triedBefore: ReadonlySet<string> = samplesSearched?.version === version ? samplesSearched?.ids ?? NONE_TRIED : NONE_TRIED;
  const canFindSamples = view === 'proof' && Boolean(version) && !reproof && trialProgress === null && trials.length > 0 && keptPassing.length < 3
    && trialNeed.photos === 0 && nextSampleCandidates(usableOptions, new Set([...triedBefore, ...trials.map(trial => trial.refId)]), 1, undefined).length > 0;
  const findSamples = async () => {
    if (!version || !canFindSamples || acceptingNow.current || savingNow.current) return;
    const look = version, spend = engineSpend;
    const found = await findPassingSamples({
      options: usableOptions, size: methodSize(look), triedBefore,
      trials, leaveOut: new Set(trials.filter(trial => !keptPassing.includes(trial)).map(trial => trial.refId)),
      tryPhotos: (ids, kept) => { setManualSamples([...ids]); return tryVersion(look, ids, readSource, spend, kept, []); },
    });
    if (!found || !live.current) return;
    setManualSamples(found.trials.map(trial => trial.refId));
    setTrials([...found.trials]);
    setSamplesSearched({ version: look, ids: found.triedIds });
    setMessage(COPY.samplesFound(found.passed, found.triedIds.size));
  };
  /** Samples whose outline the person just checked, with the ones that passed before. */
  const tryOutlinedSamples = (ids: readonly string[]) => {
    setManualSamples([...ids]);
    if (view === 'proof' && version) void tryVersion(version, ids, readSource, engineSpend, keptPassing.filter(({ refId }) => ids.includes(refId)), []);
  };
  /** After a sample swap: tries only the newcomers and keeps the results that already arrived. */
  const tryNewSamples = () => {
    if (version) void tryVersion(version, samples, readSource, engineSpend, keptTrials);
  };
  /** Once the look model is here: tries again the samples that did not pass, and keeps the others' results. */
  const tryWithModel = () => {
    if (version && trialProgress === null && !acceptingNow.current && !savingNow.current) {
      void tryVersion(version, samples, readSource, engineSpend, trials.filter(t => t.trial?.result.status === 'checks-passed'));
    }
  };
  const save = async () => {
    const name = lookName.trim();
    if (!version || !proof || proof.version !== version || !allAccepted || !name || acceptingNow.current || savingNow.current) return;
    savingNow.current = true;
    setSaving(true);
    setQuotaBlocked(false);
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
        if (outcome === 'quota') setQuotaBlocked(true);
        // Save refuses for good while a version of this same look is unreadable, so trying again is not the advice then.
        const blocked = outcome === 'failed' && Boolean((await rereadSaved(true))?.unreadableMethodIds?.includes(named?.context.version.methodId ?? ''));
        // Only a new look meets the project's limit, where a look that cannot be read holds a place too.
        const kept = outcome === 'quota' && named?.context.version.version === 1 ? await rereadSaved(true) : null;
        const unreadable = (kept?.unreadableMethodIds?.length ?? 0) + (kept?.unavailableCount ?? 0);
        if (!live.current) return;
        setMessage(outcome === 'quota' ? unreadable > 0 ? COPY.saveLimitWithUnreadable(unreadable) : COPY.saveQuota : blocked ? COPY.saveBlockedByUnreadable : outcome === 'failed' ? COPY.saveFailed : COPY.saveRefused);
        if (outcome === 'stale' && base && !reproof) {
          const latest = (await rereadSaved(true))?.methods.find(method => method.methodId === base.methodId);
          if (latest && live.current) setBase(latest);
        }
        return;
      }
      setQuotaBlocked(false);
      const savedVersion = named.context.version;
      setMessage(COPY.saved(savedVersion.definition.name, savedVersion.version));
      const savedSizeChoice = !fixedScope && sizeChoice ? { photoIds: scopeIds, choice: sizeChoice } : undefined;
      setReproof(null); setImportedLook(null); setBase(null); setSizeChoice(null);
      onLookSaved({ version: savedVersion, proof: named.proof, reproof: Boolean(reproof), proofMarkScope,
        ...(sourceProjectName ? { sourceProjectName } : {}), ...(savedSizeChoice ? { sizeChoice: savedSizeChoice } : {}) });
    } catch { if (live.current) setMessage(COPY.saveFailed); }
    finally {
      savingNow.current = false;
      if (live.current) setSaving(false);
    }
  };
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

  return {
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
    sampleTrial,
    brandMarksReady,
    brandMarksLearning,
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
    usePhotoSize,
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
    tryOutlinedSamples,
    continueFromSamples,
    trySubstitute,
    tryNewSamples,
    canFindSamples,
    findSamples,
    save,
    startWithGroup,
    chooseOneSizeForAll,
  };
}
