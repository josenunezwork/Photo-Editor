import { WaitRows } from '@/ui/primitives/Waiting';
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { FolderOpen, Pause, Play, TriangleAlert, X } from 'lucide-react';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { useStartHeldAfterStop } from '@/ui/primitives/startHeldAfterStop';
import { useAutomationJobCoordinator } from '@/automationRuntime/automationJobCoordinatorStore';
import {
  runningHotFolder,
  subscribeHotFolders,
  type HotFolderConfig,
  type HotFolderDeps,
  type HotFolderStatus,
} from '@/lib/automation/project/hotFolder/hotFolder';
import {
  HOT_FOLDER_DEFAULT_OUTPUT,
  hotFolderOutputName,
  forgetSavedHotFolder,
  readSavedHotFolder,
  saveHotFolder,
  switchOffHotFolder,
  switchOnHotFolder,
} from '@/lib/automation/project/hotFolder/hotFolderRun';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { projectPhotoHead } from '@/lib/library/projectPhotoHead';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { getPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import { countText } from '@/lib/shell/copyFormat';
import { useLibraryStore } from '@/state/libraryStore';
import { IconButton, Select, Tooltip } from '@/ui/primitives';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import {
  DIALOG_ACTION_HEIGHT_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_HEADER_RICH_CLASS,
  DIALOG_PINNED_FOOTER_CLASS,
  DIALOG_RICH_TITLE_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
  DIALOG_SUBTITLE_CLASS,
} from '@/ui/primitives/dialogLayout';
import {
  DIALOG_SECTION_LABEL_CLASS,
  DialogEmptyState,
  DialogIconTile,
  DialogStatRow,
} from '@/ui/primitives/dialogParts';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { DANGER_GHOST, GHOST } from './projectButtonStyles';
import { HOT_FOLDER_COPY as COPY, hotFolderLaunchLabel, hotFolderResumable } from './hotFolderCopy';
import type { ProjectMenuOpener } from './projectMenuOpener';
import { useProjectMenuOpener } from './useProjectMenuOpener';
import { readUnattended, setUnattended, watchedFolderIdentity } from './away/unattended';
import { bindUnattendedRun, unattendedStart } from './away/unattendedRun';
import { UNATTENDED_COPY } from './away/unattendedCopy';
import { UnattendedTick, useUnattendedTick } from './away/UnattendedTick';
import { keptFilePort, recordKeptFiles } from './away/keptFileRecords';
import { reshotPort, replacePort } from './away/reshotPorts';
import { startWatchRuntime } from './away/watchRuntime';
import { SpokenProgress } from '@/ui/projects/ProgressStatus';

// The project page's watched folder (desktop app only). A person picks the folder, the Look and the
// output folder name, then starts watching. Nothing renders in a browser: there is no `host.folders`.

const SUBMIT_REASON_CLASS =
  'aria-disabled:cursor-not-allowed aria-disabled:opacity-dim aria-disabled:hover:bg-action aria-disabled:hover:ring-0 aria-disabled:active:scale-100';
const INLINE_CONTROL_BUTTON_CLASS = BUTTON_SECONDARY;
const SECONDARY_FOOTER_BUTTON_CLASS =
  `btn btn-quiet focus-ring mo-press ${DIALOG_ACTION_HEIGHT_CLASS} rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-[color,background-color,box-shadow,transform] duration-[var(--motion-fast)] ease-pro hover:bg-button-fill-hover`;
const DANGER_FOOTER_BUTTON_CLASS = `${DANGER_GHOST} ${DIALOG_ACTION_HEIGHT_CLASS} mr-auto`;

const UI = {
  close: 'Close watch folder dialog',
  cancel: 'Close',
  openLooks: 'Open Looks…',
  retry: 'Try Again',
  loadingLooks: 'Loading saved looks…',
  folderHeading: 'Folder',
  statusHeading: 'Status',
  activityHeading: 'Photos',
  problemsLabel: 'Photos with a problem',
  stateWatching: 'Watching',
  statePaused: 'Paused',
  stateStopped: 'Stopped',
  stateMissing: 'Missing',
  statQueued: 'Not saved yet',
  statSaved: 'Kept and saved',
  statFailed: 'Could not add',
  statNotStarted: 'Added, look did not start',
  statUnsaved: 'Could not save',
  subtitleSetup: (projectName: string) =>
    projectName ? `${projectName} · runs locally` : 'Runs a saved look locally on new photos',
  subtitleActive: (projectName: string, outputSubfolder: string) =>
    `${projectName} · saves to ${outputSubfolder}`,
} as const;

function findEnabledLooksLauncher(): HTMLButtonElement | null {
  try {
    return document.querySelector<HTMLButtonElement>('[data-project-methods-open="true"]:not([aria-disabled="true"])');
  } catch {
    return null;
  }
}

const storage = (): Storage | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };
const currentProject = (projectId: string): LibraryProject | null => useLibraryStore.getState().projects.find(p => p.id === projectId) ?? null;
const projectDeleted = (projectId: string): boolean => { const project = currentProject(projectId); return !project || project.deletedAt !== undefined; };

const headKey = (tile: string, revision: number | null | undefined) => `${tile}:${revision ?? ''}`;
/** A kept result changes the photo's head; the hot folder compares this key to the one it saw on add. */
function headOf(ref: LibraryDocumentRef): string {
  const head = projectPhotoHead(ref);
  return headKey(head?.tileDocumentId ?? ref.source.kind, head?.revisionAtAdd);
}

/**
 * The untouched project photo the import path matched `file` against: same exact name and the same
 * source bytes, from the import path's own duplicate index. Null when it cannot be told.
 */
async function untouchedProjectCopy(file: File, documents: readonly LibraryDocumentRef[] | undefined): Promise<LibraryDocumentRef | null> {
  const { buildExistingPhotoCandidateIndex, computeSourceByteHash, normalizeExactFileName } = await import('@/lib/library/bulkIngestDuplicates');
  const hash = await computeSourceByteHash(file);
  const candidates = hash ? buildExistingPhotoCandidateIndex(documents)?.get(normalizeExactFileName(file.name)) ?? [] : [];
  const match = candidates.find(candidate => (candidate.kind === 'handle' ? candidate.hintHash : candidate.sourceByteHash) === hash);
  return match ? documents?.find(ref => ref.id === match.docId) ?? null : null;
}

const projectKey = (project: LibraryProject) => ({ projectId: project.id, projectCreatedAt: project.createdAt });

/**
 * The real collaborators: the existing import path and the existing Look run entry, loaded on first use. A watched
 * folder's run is one nobody started, so `runLook` asks the unattended gate first: without the person's tick for this
 * folder the photos wait.
 */
export function hotFolderDeps(folders: PlatformFoldersSection, projectId: string, methodId: string,
  submit: ReturnType<typeof useAutomationJobCoordinator>['submitProjectMethod'], grantId: string): HotFolderDeps {
  let ingestable = null as ((name: string) => boolean) | null;
  void import('@/lib/library/bulkIngest').then(({ isIngestableFileName }) => { ingestable = isIngestableFileName; });
  const addPhoto: HotFolderDeps['addPhoto'] = async (file) => {
    const { ingestFilesToProject } = await import('@/lib/library/bulkIngest');
    const store = useLibraryStore.getState();
    const written: LibraryDocumentRef[] = [];
    const summary = await ingestFilesToProject([{ file }], projectId,
      // A photo that comes by itself is nobody's step: the person's Undo never takes it out.
      { addDocumentToProject: (id, ref) => store.addDocumentToProject(id, ref, 'not-the-person') },
      { existingDocuments: currentProject(projectId)?.documents, onWritten: entries => { for (const entry of entries) written.push(entry.ref); } });
    const ref = written[0];
    if (ref) {
      return { kind: 'added', documentId: ref.id, head: headOf(ref) };
    }
    if ((summary.alreadyInProject ?? 0) === 0) return { kind: 'failed' };
    // Already there untouched (for example added just before the app closed): find which photo, so it still gets the Look.
    const existing = await untouchedProjectCopy(file, currentProject(projectId)?.documents);
    return existing ? { kind: 'already-in-project', documentId: existing.id, head: headOf(existing) } : { kind: 'failed' };
  };
  // The library replaces the list on every change, so its identity says when to index it again.
  let indexed = null as { readonly documents: readonly LibraryDocumentRef[]; readonly byId: ReadonlyMap<string, LibraryDocumentRef> } | null;
  return {
    folders,
    isIngestable: name => (ingestable ? ingestable(name) : /\.(jpe?g|png|webp|tiff?|heic)$/iu.test(name)),
    projectDeleted: () => projectDeleted(projectId),
    projectCreatedAt: currentProject(projectId)?.createdAt ?? 0,
    addPhoto,
    async isOriginal(path, file) {
      const { loadKnownOriginals } = await import('@/lib/library/knownOriginals');
      return (await loadKnownOriginals()).has({ name: file.name, file, grant: { grantId, path } }, false);
    },
    // A file that comes back with new contents waits for the person's Replace or Add as New Photo.
    reshot: reshotPort(projectId),
    replacePhoto: (documentId, file) => replacePort({ id: projectId }, addPhoto)(documentId, file),
    // Each written batch is remembered for the page's kept-files line and the project's delivery record in one write.
    onWritten(written) {
      const project = currentProject(projectId);
      if (project) keptFilePort(project)(written);
    },
    onWrittenBatch(written) {
      const project = currentProject(projectId);
      if (!project) return;
      // The project is read once at the end of the batch: a photo kept again since its file was written keeps its
      // file on the page but does not go on the delivery record at a head that file does not hold.
      const byId = new Map(project.documents.map(ref => [ref.id, ref]));
      const stale = new Set(written.filter((item) => {
        const ref = byId.get(item.documentId);
        return ref !== undefined && item.head !== undefined && headOf(ref) !== item.head;
      }).map(item => item.documentId));
      recordKeptFiles(stale.size === 0 ? project : { ...project, documents: project.documents.filter(ref => !stale.has(ref.id)) }, written);
    },
    async runLook(documentIds, folderWatching) {
      // In Recently deleted nothing starts, whoever asks. `not-turned-on`, never `failed`: the photos wait as they are.
      const watching = () => folderWatching() && !projectDeleted(projectId);
      if (!watching()) return 'not-turned-on';
      const [{ readSavedProjectMethods, projectMethodRunSubmission, startProjectMethodRun, projectMethodRunStart, consumeProjectMethodRunStart }, { readSource }, { readValidPhotoPreps }] = await Promise.all([
        import('@/ui/projects/project-methods-lazy/projectMethodFlow'),
        import('@/ui/projects/catalogue-flow/useProjectLookAuthoring'),
        import('@/lib/library/projectPhotoPrepStore'),
      ]);
      const project = currentProject(projectId);
      const saved = await readSavedProjectMethods(projectId);
      const entry = saved?.methods.find(method => method.methodId === methodId)?.versions.at(-1);
      if (!project || !entry || entry.stale) return 'failed';
      const candidates = documentIds.filter(id => project.documents.some(ref => ref.id === id));
      if (!candidates.length) return 'failed';
      const newIds = await photosWithoutLook(project, methodId, entry.version.contentDigest);
      if (!newIds) return 'not-turned-on';
      // The person already ran the look on all of them: nothing starts, and their kept files are still written.
      if (!candidates.some(id => newIds.has(id))) return 'started';
      const identity = await watchedFolderIdentity(grantId);
      const gate = await unattendedStart({
        project: projectKey(project), startedBy: 'watch-folder', identity,
        targets: candidates, newTargets: newIds, modelOnDevice: await lookModelReady(entry.version.definition),
      });
      if (!gate.ok) {
        if (gate.why === 'nothing-new') return 'started';
        // One photo without the look must not hold back the kept results of the others.
        const alreadyRun = candidates.filter(id => !newIds.has(id));
        return alreadyRun.length > 0 ? { alreadyRun } : 'not-turned-on';
      }
      const ids = gate.targets;
      if (!watching()) return 'not-turned-on';
      // Reading the photos can take minutes: a pause or an untick meanwhile stops it, and no run starts.
      let halted = false;
      const halt = () => {
        halted = true;
        const reading = projectMethodRunStart(projectId);
        if (reading?.state === 'reading') reading.controller.abort();
      };
      // On this device, drafts to review: the reason a run nobody started cannot send or pay.
      const outcome = await startProjectMethodRun(projectId, ids.length, async (progress, signal) => {
        const { submission, unreadable } = await projectMethodRunSubmission(project, entry.version, entry.proof, ids, readSource, (done) => { if (watching()) progress(done); else halt(); }, {
          browserOnly: true,
          reviewDrafts: true,
          ...(entry.markLearningDocumentIds?.length ? { markLearningDocumentIds: entry.markLearningDocumentIds } : {}),
          ...(entry.provedWithLearnedMarks ? { provedWithLearnedMarks: true } : {}),
        }, signal, readValidPhotoPreps, ensureReadPermission);
        if (!await readUnattended(projectKey(project), identity) || !watching()) halt();
        signal.throwIfAborted();
        // Deleted while its photos were read: the look must not run after that.
        if (!(await readSavedProjectMethods(projectId))?.methods.some(method => method.methodId === methodId)) throw new Error('The look is gone.');
        const result = await submit(submission);
        if (result.status === 'conflict') throw new Error('conflict');
        return { jobId: result.job.id, unreadable };
      });
      // The photos wait as they were; the page shows no failure for a run the person stopped themselves.
      if (outcome && outcome.state !== 'submitted' && halted) {
        consumeProjectMethodRunStart(projectId, outcome);
        return 'not-turned-on';
      }
      if (outcome?.state === 'submitted') {
        await bindUnattendedRun({
          project: projectKey(project), jobId: outcome.jobId, lookMethodId: methodId, lookContentDigest: entry.version.contentDigest,
          limits: gate.limits, targetCount: ids.length,
        });
      }
      return outcome === null ? 'busy' : outcome.state === 'submitted' ? 'started' : 'failed';
    },
    photoHead(documentId) {
      const documents = currentProject(projectId)?.documents;
      if (!documents) return null;
      if (indexed?.documents !== documents) indexed = { documents, byId: new Map(documents.map(ref => [ref.id, ref])) };
      const ref = indexed.byId.get(documentId);
      return ref ? headOf(ref) : null;
    },
    earlierHeads: documentId => currentProject(projectId)?.documents.find(ref => ref.id === documentId)?.versions
      ?.map(version => headKey(version.tileDocumentId, version.revisionAtSave)) ?? [],
    newVersionAt: documentId => currentProject(projectId)?.documents.find(ref => ref.id === documentId)?.versions?.at(-1)?.savedAt ?? null,
    async keptPhotos() {
      const project = currentProject(projectId);
      if (!project) return null;
      const [{ readProjectPhotoLooks }, { automationJobsDatabase }, { PROJECT_METHOD_EXPORTED_FIX_KINDS, validFixedPhotoIds }, { loadFixes }] = await Promise.all([
        import('@/lib/automation/project/jobs/projectMethodCoverage'),
        import('@/lib/automation/project/jobs/database'),
        import('@/lib/automation/project/jobs/projectMethodFixedPhotos'),
        import('@/ui/projects/projectMethodFixes'),
      ]);
      const fixes = loadFixes(project);
      // "Keep my edit" in Review is a Keep too: such a photo is a result in the look's own export as well.
      // Any look's Keep counts: drafts of the look that ran before can still be kept after the folder got another one.
      const { states } = await readProjectPhotoLooks(project, automationJobsDatabase);
      return new Set([...[...states].flatMap(([id, state]) => (state === 'kept' ? [id] : [])),
        ...validFixedPhotoIds(project.documents, fixes.ok ? fixes.fixes : [], PROJECT_METHOD_EXPORTED_FIX_KINDS)]);
    },
    async exportPhoto(documentId) {
      const ref = currentProject(projectId)?.documents.find(candidate => candidate.id === documentId);
      if (!ref) return null;
      const { projectDocumentToFile } = await import('@/lib/library/projectDocuments');
      return projectDocumentToFile(ref);
    },
  };
}

/** Photos of the project with no result for this look version, or null when that cannot be read (nothing starts). */
async function photosWithoutLook(project: LibraryProject, methodId: string, contentDigest: string): Promise<ReadonlySet<string> | null> {
  try {
    const [{ readProjectMethodCoverage }, { automationJobsDatabase }] = await Promise.all([
      import('@/lib/automation/project/jobs/projectMethodCoverage'),
      import('@/lib/automation/project/jobs/database'),
    ]);
    const coverage = await readProjectMethodCoverage(project, [{ methodId, contentDigest }], automationJobsDatabase);
    return new Set(coverage.get(methodId)?.newPhotoIds ?? []);
  } catch {
    return null;
  }
}

/**
 * A run nobody started never starts the look model's download: a look that needs it runs only once it is here. A
 * check that fails (its code did not load) reads as not ready, so nothing starts and the photos keep waiting.
 */
async function lookModelReady(definition: GeneralImageMethodDefinition): Promise<boolean> {
  try {
    const { lookNeedsObjectModel, objectModelOnDevice } = await import('./away/objectModelAsk');
    return !(await lookNeedsObjectModel(definition)) || await objectModelOnDevice();
  } catch {
    return false;
  }
}

function sameStatus(a: HotFolderStatus, b: HotFolderStatus): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'off' || b.kind === 'off') return true;
  if (a.queued !== b.queued || a.done !== b.done || a.failed !== b.failed || a.notStarted !== b.notStarted || a.removed !== b.removed || a.waiting !== b.waiting || a.asking !== b.asking || a.unreadable !== b.unreadable || a.unreadableFolders !== b.unreadableFolders || a.unsaved !== b.unsaved) return false;
  return a.kind === 'paused' && b.kind === 'paused' ? a.reason === b.reason : true;
}

function useHotFolderStatus(projectId: string): HotFolderStatus {
  // `HotFolder.status()` allocates a fresh object per call; keep the previous reference while
  // values match so `useSyncExternalStore` stays referentially stable instead of looping.
  const cached = useRef<HotFolderStatus>(OFF);
  return useSyncExternalStore(
    subscribeHotFolders,
    () => {
      const next = runningHotFolder(projectId)?.status() ?? OFF;
      if (!sameStatus(cached.current, next)) cached.current = next;
      return cached.current;
    },
    () => OFF,
  );
}
const OFF: HotFolderStatus = { kind: 'off' };

/** Renders nothing unless the desktop shell offers folders. */
export function HotFolderPanel({ project, opener }: { readonly project: LibraryProject; readonly opener?: ProjectMenuOpener }) {
  const folders = getPlatformHost().folders;
  // Keyed: the saved folder is read once per project, and one project's folder must never show on another.
  return folders ? <HotFolderPanelBody folders={folders} key={project.id} opener={opener} project={project} /> : null;
}

function HotFolderPanelBody({ folders, project, opener }: {
  readonly folders: PlatformFoldersSection; readonly project: LibraryProject; readonly opener: ProjectMenuOpener | undefined;
}) {
  const coordinator = useAutomationJobCoordinator();
  const status = useHotFolderStatus(project.id);
  const [saved, setSaved] = useState(() => readSavedHotFolder(storage(), project.id));
  const [grant, setGrant] = useState(() => (saved ? { id: saved.grantId, name: saved.grantName } : null));
  const [methodId, setMethodId] = useState(saved?.methodId ?? '');
  const [output, setOutput] = useState(saved?.outputSubfolder ?? HOT_FOLDER_DEFAULT_OUTPUT);
  const [looks, setLooks] = useState<readonly { value: string; label: string }[] | null>(null);
  const [readError, setReadError] = useState(false);
  const [loadNonce, setLoadNonce] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [canOpenLooks, setCanOpenLooks] = useState(false);
  const [open, setOpen] = useState(false);
  const menuOpener = useProjectMenuOpener(opener, setOpen);
  const live = useRef(true);
  const popoverContentRef = useRef<HTMLDivElement | null>(null);
  const chooseFolderButtonRef = useRef<HTMLButtonElement | null>(null);
  const lookTriggerRef = useRef<HTMLButtonElement | null>(null);
  const recoverFolderButtonRef = useRef<HTMLButtonElement | null>(null);
  const primaryActionRef = useRef<HTMLButtonElement | null>(null);
  const emptyPrimaryRef = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();
  const subtitleId = useId();
  const reasonId = useId();
  const outputReasonId = useId();
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setMessage(null);
    setReadError(false);
    setCanOpenLooks(findEnabledLooksLauncher() !== null);
    void import('@/ui/projects/project-methods-lazy/projectMethodFlow')
      .then(({ readSavedProjectMethods }) => readSavedProjectMethods(project.id))
      .then((list) => {
        if (cancelled) return;
        if (!list) { setReadError(true); setLooks([]); return; }
        const options = list.methods.filter(method => method.versions.length > 0).map(method => ({ value: method.methodId, label: method.name }));
        setReadError(!options.length && Boolean(list.unreadableMethodIds));
        setMessage(null);
        setLooks(options);
        setMethodId(current => (options.some(option => option.value === current) ? current : options[0]?.value ?? ''));
      }, () => { if (!cancelled) { setReadError(true); setLooks([]); } });
    return () => { cancelled = true; };
  }, [open, project.id, loadNonce]);

  const active = status.kind !== 'off' ? runningHotFolder(project.id)?.config ?? saved : saved;
  const isActive = Boolean(active && status.kind !== 'off');
  const tickFolder = isActive && active ? { id: active.grantId, name: active.grantName } : grant;
  const recheck = useCallback(() => { runningHotFolder(project.id)?.recheck(); }, [project.id]);
  const tick = useUnattendedTick(projectKey(project), open ? tickFolder?.id ?? null : null, watchedFolderIdentity, recheck);
  const canWatch = looks !== null && looks.length > 0;
  const outputName = hotFolderOutputName(output);
  const folderName = grant?.name ?? '';
  // Why Start Watching cannot go yet. The output reason is the line under its field, so it is not repeated.
  const blocked = !grant ? COPY.chooseFolderFirst : !methodId ? COPY.chooseLook : !outputName ? COPY.outputInvalid : null;
  const blockedId = blocked === COPY.outputInvalid ? outputReasonId : reasonId;

  const focusInitialTarget = useCallback(() => {
    if (isActive) {
      (recoverFolderButtonRef.current ?? primaryActionRef.current ?? popoverContentRef.current)?.focus();
      return;
    }
    if (looks && looks.length > 0) {
      // A remembered folder needs only the one click, so the focus is already on it.
      if (saved && grant) { primaryActionRef.current?.focus(); return; }
      ((grant ? lookTriggerRef.current : chooseFolderButtonRef.current) ?? primaryActionRef.current)?.focus();
      return;
    }
    if (looks && looks.length === 0) {
      (emptyPrimaryRef.current ?? popoverContentRef.current)?.focus();
      return;
    }
    // While saved Looks are still loading, keep focus on the popover surface — never on ×.
    popoverContentRef.current?.focus();
  }, [isActive, looks, grant, saved]);

  // Once saved Looks finish loading, hand focus from the container to the primary field or button without stealing user focus.
  useEffect(() => {
    if (!open || looks === null) return;
    const surface = popoverContentRef.current;
    if (!surface) return;
    const focused = surface.ownerDocument.activeElement;
    const focusedCloseButton = Boolean(
      focused instanceof HTMLButtonElement && focused.getAttribute('aria-label') === UI.close,
    );
    if (!focused || focused === surface.ownerDocument.body || focused === surface || focusedCloseButton) {
      focusInitialTarget();
    }
  }, [open, looks, focusInitialTarget]);

  const choose = async () => {
    setMessage(null);
    const picked = await folders.pick({});
    if (!live.current) return;
    if (picked.ok) setGrant({ id: picked.value.id, name: picked.value.name });
    else if (picked.code !== 'cancelled') setMessage(COPY.pickFailed);
  };

  const start = async (config: HotFolderConfig) => {
    const earlier = runningHotFolder(project.id)?.config ?? saved;
    saveHotFolder(storage(), config);
    setSaved(config);
    // A tick belongs to one folder: watching another turns the earlier one's off, so going back asks again.
    if (earlier && earlier.grantId !== config.grantId) {
      const earlierIdentity = await watchedFolderIdentity(earlier.grantId);
      if (await readUnattended(projectKey(project), earlierIdentity)) await setUnattended(projectKey(project), earlierIdentity, false);
    }
    startWatchRuntime();
    await switchOnHotFolder(config, hotFolderDeps(folders, project.id, config.methodId, coordinator.submitProjectMethod, config.grantId));
  };

  const startFromForm = () => {
    if (!grant || !methodId || !outputName) return;
    void start({ grantId: grant.id, grantName: grant.name, projectId: project.id, methodId, outputSubfolder: outputName });
  };

  const stop = async () => {
    await switchOffHotFolder(project.id);
    forgetSavedHotFolder(storage(), project.id);
    setSaved(null);
  };

  // Nothing is running here: the saved folder goes, and the form stops showing it. The button leaves with it, so focus
  // moves to the field it emptied.
  const removeSaved = async () => {
    const savedGrantId = saved?.grantId;
    await stop();
    if (!live.current) return;
    setGrant(current => (current?.id === savedGrantId ? null : current));
    (chooseFolderButtonRef.current ?? emptyPrimaryRef.current ?? popoverContentRef.current)?.focus();
  };

  const handleOpenLooks = () => {
    setOpen(false);
    findEnabledLooksLauncher()?.click();
  };

  // The running Look's name, from the running config; null while Looks load or when it is no longer saved.
  const runningLookName = active ? looks?.find(look => look.value === active.methodId)?.label ?? null : null;
  // Not found, permission refused, damaged grants list, or a plain failure: picking it again may be the way back.
  const mayChooseAgain = status.kind === 'paused' && (status.reason === 'gone' || status.reason === 'denied' || status.reason === 'grants-damaged' || status.reason === 'failed');
  const stateLabel = status.kind === 'watching' ? UI.stateWatching
    : status.kind === 'paused' && status.reason === 'gone' ? UI.stateMissing
      : status.kind === 'paused' && !hotFolderResumable(status.reason) ? UI.stateStopped : UI.statePaused;

  // The watched folder was moved or deleted: pick it again and keep the same Look and output folder.
  const chooseAgain = async () => {
    if (!active) return;
    setMessage(null);
    const picked = await folders.pick({});
    if (!live.current) return;
    if (picked.ok) await start({ ...active, grantId: picked.value.id, grantName: picked.value.name });
    else if (picked.code !== 'cancelled') setMessage(COPY.pickFailed);
  };

  const subtitle = active && isActive ? UI.subtitleActive(project.name, active.outputSubfolder) : UI.subtitleSetup(project.name);

  const activeAlert = message ?? (isActive && readError ? COPY.looksUnavailable : null);
  // Opened from ⋯, the header button shows once the project has a folder, and says what it is doing. A folder left over
  // from before the app closed shows too: nothing watches it until the person starts it, and that must not be silent.
  const headerShown = !opener || status.kind !== 'off' || saved !== null;

  // A folder that could not be opened, or whose record could not be read, says nothing about its photos.
  const noPhotos = status.kind !== 'off' && status.queued + status.done + status.failed + status.notStarted + status.removed === 0;
  const countsUnknown = status.kind === 'paused' && noPhotos
    && (status.reason === 'gone' || status.reason === 'denied' || status.reason === 'grants-damaged' || status.reason === 'failed' || status.reason === 'ledger-damaged');

  const switchable = status.kind === 'watching' || (status.kind === 'paused' && hotFolderResumable(status.reason));
  // A folder that pauses itself turns this into Resume under a press meant for Pause, which would start it again.
  const switchHeld = useStartHeldAfterStop(status.kind === 'watching');
  const switchLabel = status.kind === 'watching' ? COPY.pauseWatching : COPY.resumeWatching;

  return (
    <Popover.Root open={open} onOpenChange={menuOpener.onOpenChange}>
      {headerShown ? <Popover.Trigger asChild>
        <button className={GHOST} data-watch-folder-open="" type="button">
          <FolderOpen aria-hidden="true" className={`h-3.5 w-3.5 ${status.kind === 'watching' ? 'text-success' : status.kind === 'paused' ? 'text-warn' : ''}`} />
          {hotFolderLaunchLabel(status, saved !== null)}
        </button>
      </Popover.Trigger> : <Popover.Anchor virtualRef={opener?.menuTriggerRef} />}
      {/* One button for both, so focus stays on it. A folder that stopped on a problem needs the panel, not a switch. */}
      {switchable ? <Tooltip content={switchLabel} side="bottom">
        <IconButton label={switchLabel} size="sm"
          {...busyRefusal(switchHeld, () => { const folder = runningHotFolder(project.id); void (status.kind === 'watching' ? folder?.pause() : folder?.start()); })}>
          {status.kind === 'watching' ? <Pause aria-hidden="true" className="h-3.5 w-3.5" /> : <Play aria-hidden="true" className="h-3.5 w-3.5" />}
        </IconButton>
      </Tooltip> : null}
      <Popover.Portal>
        <Popover.Content
          align="end"
          aria-describedby={subtitleId}
          aria-labelledby={titleId}
          onCloseAutoFocus={event => menuOpener.onCloseAutoFocus(event, headerShown)}
          className="z-dialog flex max-h-[min(680px,var(--radix-popover-content-available-height))] w-[min(420px,calc(100vw-24px))] flex-col overflow-hidden rounded-dialog bg-elevated text-primary [box-shadow:var(--shadow-dialog)] outline-none origin-[var(--radix-popover-content-transform-origin)] data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            focusInitialTarget();
          }}
          ref={popoverContentRef}
          sideOffset={6}
          collisionPadding={8}
          tabIndex={-1}
        >
          <div className={DIALOG_HEADER_RICH_CLASS}>
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <DialogIconTile icon={FolderOpen} tone={status.kind === 'paused' ? 'warn' : 'tool'} />
              <div className="flex min-w-0 flex-1 flex-col">
                <h2 className={DIALOG_RICH_TITLE_CLASS} id={titleId}>{COPY.title}</h2>
                <p className={DIALOG_SUBTITLE_CLASS} id={subtitleId}>{subtitle}</p>
                {isActive ? null : <p className={DIALOG_SUBTITLE_CLASS}>{COPY.onDevice}</p>}
              </div>
            </div>
            <Popover.Close asChild>
              <IconButton
                className="[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                label={UI.close}
                size="sm"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </IconButton>
            </Popover.Close>
          </div>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-4 pt-1">
            {active && status.kind !== 'off' ? (
              <>
                <section aria-label={UI.statusHeading} className="space-y-2">
                  <h3 className={DIALOG_SECTION_LABEL_CLASS}>{UI.statusHeading}</h3>
                  <div className="space-y-2.5 rounded-floating bg-control-fill px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <FolderOpen
                          aria-hidden="true"
                          className={`h-4 w-4 shrink-0 ${status.kind === 'paused' ? 'text-warn' : 'text-success'}`}
                          strokeWidth={2}
                        />
                        <span className="min-w-0 truncate text-[13px] font-medium text-primary">{active.grantName}</span>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium leading-4 ${status.kind === 'paused' ? 'bg-warn-surface text-warn' : 'bg-success-surface text-success'}`}
                      >
                        {stateLabel}
                      </span>
                    </div>
                    {status.kind === 'paused' ? (
                      <p className="text-[12px] leading-5 text-secondary">
                        {COPY.paused(status.reason, active.grantName, active.outputSubfolder, status.record)}
                      </p>
                    ) : runningLookName && tick.on ? (
                      // With the tick on this is the only line naming the Look that runs by itself; keep it.
                      <p className="text-[12px] leading-5 text-secondary">{UNATTENDED_COPY.folderOn(active.grantName, runningLookName)}</p>
                    ) : null}
                    {tick.on === false && status.waiting > 0 ? (
                      <p className="text-[12px] leading-5 text-primary">{UNATTENDED_COPY.waiting(status.waiting)}</p>
                    ) : tick.on === false && status.kind === 'watching' ? (
                      <p className="text-[12px] leading-5 text-secondary">{UNATTENDED_COPY.folderOff(active.grantName)}</p>
                    ) : null}
                    {status.asking > 0 ? <p className="text-[12px] leading-5 text-primary">{COPY.asking(status.asking)}</p> : null}
                    {status.unreadable ? <p className="text-[12px] leading-5 text-primary" role="status">{COPY.unreadable(status.unreadable)}</p> : null}
                    {status.unreadableFolders ? <p className="text-[12px] leading-5 text-primary" role="status">{COPY.unreadableFolders(status.unreadableFolders)}</p> : null}
                    <UnattendedTick
                      busy={tick.busy}
                      failed={tick.failed ?? false}
                      folderName={active.grantName}
                      on={tick.on}
                      onChange={tick.onChange}
                      variant="popover"
                    />
                    {mayChooseAgain ? (
                      <div className="pt-0.5">
                        <button
                          className={INLINE_CONTROL_BUTTON_CLASS}
                          onClick={() => { void chooseAgain(); }}
                          ref={recoverFolderButtonRef}
                          type="button"
                        >
                          {COPY.chooseFolder}
                        </button>
                      </div>
                    ) : null}
                  </div>
                </section>

                {countsUnknown ? null : <section aria-label={UI.activityHeading} className="space-y-2 border-t border-hairline pt-3">
                  <h3 className={DIALOG_SECTION_LABEL_CLASS}>{UI.activityHeading}</h3>
                  {noPhotos ? (
                    <p className="text-[12px] leading-5 text-muted">{COPY.noPhotosYet}</p>
                  ) : <DialogStatRow
                    label={UI.activityHeading}
                    stats={[
                      { label: UI.statQueued, value: countText(status.queued) },
                      { label: UI.statSaved, value: countText(status.done) },
                    ]}
                  />}
                  {/* Their own row: four across would cut the labels off. */}
                  {status.failed + status.notStarted + (status.unsaved ?? 0) > 0 ? <>
                    <DialogStatRow
                      label={UI.problemsLabel}
                      stats={[
                        ...(status.failed > 0 ? [{ label: UI.statFailed, value: countText(status.failed) }] : []),
                        ...(status.notStarted > 0 ? [{ label: UI.statNotStarted, value: countText(status.notStarted) }] : []),
                        ...(status.unsaved ? [{ label: UI.statUnsaved, value: countText(status.unsaved) }] : []),
                      ]}
                    />
                    {status.failed + status.notStarted > 0 ? <p className="text-[12px] leading-5 text-secondary">{COPY.tryAgain(status.kind === 'paused')}</p> : null}
                    {status.unsaved ? <p className="text-[12px] leading-5 text-secondary">{COPY.unsaved(status.unsaved, active.outputSubfolder, status.kind === 'paused')}</p> : null}
                  </> : null}
                  {/* A failure is spoken at once; saved and waiting counts at most every five seconds. */}
                  <SpokenProgress phase={`failed-${status.failed.toString()}-${status.notStarted.toString()}-${(status.unsaved ?? 0).toString()}`}
                    text={COPY.counts(status.queued, status.done, status.failed, status.notStarted, status.unsaved)} />
                </section>}

                {activeAlert ? (
                  <div className="flex items-start gap-2 rounded-floating bg-danger-surface px-3 py-2 text-[12px] leading-4 text-primary" role="alert">
                    <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" strokeWidth={2} />
                    <span>{activeAlert}</span>
                  </div>
                ) : null}
              </>
            ) : looks === null ? (
              <WaitRows local className="py-2" name="your saved Looks" rows={3} status={UI.loadingLooks} />
            ) : !canWatch ? (
              readError ? (
                <div role="alert">
                  <DialogEmptyState icon={TriangleAlert} message={COPY.looksUnavailable} />
                </div>
              ) : (
                <DialogEmptyState spot="looks" message={COPY.noLooks} />
              )
            ) : (
              <>
                {saved && grant?.id === saved.grantId ? (
                  <p className="flex items-start gap-2 rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-5 text-primary">
                    <TriangleAlert aria-hidden="true" className="mt-[3px] h-3.5 w-3.5 shrink-0 text-warn" />
                    <span>{COPY.notWatched(saved.grantName)}</span>
                  </p>
                ) : (
                  <div className="space-y-1 text-[12px] leading-5 text-secondary">
                    <p>{COPY.intro}</p>
                    <p>{COPY.whileOpen}</p>
                  </div>
                )}

                <div className="space-y-1.5">
                  <span className={DIALOG_SECTION_LABEL_CLASS}>{UI.folderHeading}</span>
                  <div className="flex min-h-10 items-center justify-between gap-2 rounded-floating bg-control-fill py-1.5 pl-3 pr-1.5">
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <FolderOpen
                        aria-hidden="true"
                        className={`h-4 w-4 shrink-0 ${grant ? 'text-accent' : 'text-muted'}`}
                        strokeWidth={2}
                      />
                      <span className={`min-w-0 truncate text-[13px] ${grant ? 'font-medium text-primary' : 'text-muted'}`}>
                        {folderName || COPY.noFolder}
                      </span>
                    </div>
                    <button
                      className={INLINE_CONTROL_BUTTON_CLASS}
                      onClick={() => { void choose(); }}
                      ref={chooseFolderButtonRef}
                      type="button"
                    >
                      {grant ? COPY.changeFolder : COPY.chooseFolder}
                    </button>
                  </div>
                  {blocked === COPY.chooseFolderFirst ? (
                    <p className="text-[11px] leading-4 text-muted" id={reasonId}>{blocked}</p>
                  ) : null}
                </div>

                <div className="space-y-1.5">
                  <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.look}</span>
                  <Select
                    className="h-8 w-full text-[13px]"
                    label={COPY.look}
                    onChange={(next) => { setMethodId(next); setMessage(null); }}
                    options={[...looks]}
                    triggerRef={lookTriggerRef}
                    value={methodId}
                  />
                  {blocked === COPY.chooseLook ? (
                    <p className="text-[11px] leading-4 text-muted" id={reasonId}>{blocked}</p>
                  ) : null}
                </div>

                {grant ? (
                  <UnattendedTick
                    busy={tick.busy}
                    failed={tick.failed ?? false}
                    folderName={grant.name}
                    on={tick.on}
                    onChange={tick.onChange}
                    variant="popover"
                  />
                ) : null}

                <label className="block space-y-1.5">
                  <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.outputFolder}</span>
                  <input
                    aria-describedby={outputName ? undefined : outputReasonId}
                    aria-invalid={outputName ? undefined : true}
                    className={TEXT_FIELD_CLASS.dialog}
                    onChange={event => setOutput(event.currentTarget.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        startFromForm();
                      }
                    }}
                    type="text"
                    value={output}
                  />
                  {!outputName ? (
                    <p className="text-[11px] leading-4 text-ai-error-raised" id={outputReasonId}>{COPY.outputInvalid}</p>
                  ) : grant ? (
                    <p className="text-[11px] leading-4 text-muted">{COPY.outputHint(grant.name, outputName)}</p>
                  ) : null}
                </label>

                {message ? (
                  <div className="flex items-start gap-2 rounded-floating bg-danger-surface px-3 py-2 text-[12px] leading-4 text-primary" role="alert">
                    <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" strokeWidth={2} />
                    <span>{message}</span>
                  </div>
                ) : null}
              </>
            )}
          </div>

          <div className={DIALOG_PINNED_FOOTER_CLASS}>
            {active && status.kind !== 'off' ? (
              <>
                <button className={DANGER_FOOTER_BUTTON_CLASS} onClick={() => { void stop(); }} type="button">
                  {COPY.stop}
                </button>
                <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => setOpen(false)} type="button">
                  {UI.cancel}
                </button>
                {status.kind === 'watching' ? (
                  <button
                    className={SECONDARY_FOOTER_BUTTON_CLASS}
                    onClick={() => { void runningHotFolder(project.id)?.pause(); }}
                    ref={primaryActionRef}
                    type="button"
                  >
                    {COPY.pause}
                  </button>
                ) : (
                  <button
                    className={DIALOG_SUBMIT_BUTTON_CLASS}
                    onClick={() => { void runningHotFolder(project.id)?.start(); }}
                    ref={primaryActionRef}
                    type="button"
                  >
                    {COPY.resume}
                  </button>
                )}
              </>
            ) : looks === null ? (
              <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => setOpen(false)} type="button">
                {UI.cancel}
              </button>
            ) : !canWatch ? (
              <>
                {saved ? (
                  <button className={DANGER_FOOTER_BUTTON_CLASS} onClick={() => { void removeSaved(); }} type="button">
                    {COPY.removeSaved}
                  </button>
                ) : null}
                {readError ? (
                  <>
                    <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => setOpen(false)} type="button">
                      {UI.cancel}
                    </button>
                    <button
                      className={DIALOG_SUBMIT_BUTTON_CLASS}
                      onClick={() => { setLooks(null); setLoadNonce(n => n + 1); }}
                      ref={emptyPrimaryRef}
                      type="button"
                    >
                      {UI.retry}
                    </button>
                  </>
                ) : canOpenLooks ? (
                  <>
                    <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => setOpen(false)} type="button">
                      {UI.cancel}
                    </button>
                    <button
                      className={DIALOG_SUBMIT_BUTTON_CLASS}
                      onClick={handleOpenLooks}
                      ref={emptyPrimaryRef}
                      type="button"
                    >
                      {UI.openLooks}
                    </button>
                  </>
                ) : (
                  <button
                    className={DIALOG_SUBMIT_BUTTON_CLASS}
                    onClick={() => setOpen(false)}
                    ref={emptyPrimaryRef}
                    type="button"
                  >
                    {UI.cancel}
                  </button>
                )}
              </>
            ) : (
              <>
                {saved ? (
                  <button className={DANGER_FOOTER_BUTTON_CLASS} onClick={() => { void removeSaved(); }} type="button">
                    {COPY.removeSaved}
                  </button>
                ) : null}
                <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => setOpen(false)} type="button">
                  {UI.cancel}
                </button>
                <button
                  aria-describedby={blocked ? blockedId : undefined}
                  aria-disabled={blocked ? 'true' : undefined}
                  className={blocked ? `${DIALOG_SUBMIT_BUTTON_CLASS} ${SUBMIT_REASON_CLASS}` : DIALOG_SUBMIT_BUTTON_CLASS}
                  onClick={startFromForm}
                  ref={primaryActionRef}
                  type="button"
                >
                  {COPY.start}
                </button>
              </>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
