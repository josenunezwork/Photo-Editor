import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { FolderOpen } from 'lucide-react';
import { useAutomationJobCoordinator } from '@/automationRuntime/automationJobCoordinatorStore';
import {
  HOT_FOLDER_DEFAULT_OUTPUT,
  forgetSavedHotFolder,
  hotFolderOutputName,
  readSavedHotFolder,
  runningHotFolder,
  saveHotFolder,
  subscribeHotFolders,
  switchOffHotFolder,
  switchOnHotFolder,
  type HotFolderConfig,
  type HotFolderDeps,
  type HotFolderStatus,
} from '@/lib/automation/project/hotFolder/hotFolder';
import { projectPhotoHead } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { getPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import { useLibraryStore } from '@/state/libraryStore';
import { Select } from '@/ui/primitives';
import { PRIMARY, SECONDARY, GHOST, DANGER_GHOST } from './projectButtonStyles';
import { HOT_FOLDER_COPY as COPY, hotFolderLaunchLabel } from './hotFolderCopy';

// The project page's watched folder (desktop app only). A person picks the folder, the Look and the
// output folder name, then starts watching. Nothing renders in a browser: there is no `host.folders`.

const storage = (): Storage | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };
const currentProject = (projectId: string): LibraryProject | null => useLibraryStore.getState().projects.find(p => p.id === projectId) ?? null;

/** A kept result changes the photo's head; the hot folder compares this key to the one it saw on add. */
function headOf(ref: LibraryDocumentRef): string {
  const head = projectPhotoHead(ref);
  return `${head?.tileDocumentId ?? ref.source.kind}:${head?.revisionAtAdd ?? ''}`;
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

/** The real collaborators: the existing import path and the existing Look run entry, loaded on first use. */
function hotFolderDeps(folders: PlatformFoldersSection, projectId: string, methodId: string,
  submit: ReturnType<typeof useAutomationJobCoordinator>['submitProjectMethod']): HotFolderDeps {
  let ingestable = null as ((name: string) => boolean) | null;
  void import('@/lib/library/bulkIngest').then(({ isIngestableFileName }) => { ingestable = isIngestableFileName; });
  return {
    folders,
    isIngestable: name => (ingestable ? ingestable(name) : /\.(jpe?g|png|webp|tiff?|heic)$/iu.test(name)),
    async addPhoto(file) {
      const { ingestFilesToProject } = await import('@/lib/library/bulkIngest');
      const store = useLibraryStore.getState();
      const written: LibraryDocumentRef[] = [];
      const summary = await ingestFilesToProject([{ file }], projectId,
        { addDocumentToProject: store.addDocumentToProject, addDocumentsToProject: store.addDocumentsToProject },
        { existingDocuments: currentProject(projectId)?.documents, onWritten: entries => { for (const entry of entries) written.push(entry.ref); } });
      const ref = written[0];
      if (ref) {
        return { kind: 'added', documentId: ref.id, head: headOf(ref) };
      }
      if ((summary.alreadyInProject ?? 0) === 0) return { kind: 'failed' };
      // Already there untouched (for example added just before the app closed): find which photo, so it still gets the Look.
      const existing = await untouchedProjectCopy(file, currentProject(projectId)?.documents);
      return existing ? { kind: 'already-in-project', documentId: existing.id, head: headOf(existing) } : { kind: 'failed' };
    },
    async runLook(documentIds) {
      const [{ readSavedProjectMethods, projectMethodRunSubmission, startProjectMethodRun }, { readSource }, { readValidPhotoPreps }, { ensureReadPermission }] = await Promise.all([
        import('@/ui/projects/project-methods-lazy/projectMethodFlow'),
        import('@/ui/projects/catalogue-flow/useProjectLookAuthoring'),
        import('@/lib/library/projectPhotoPrepStore'),
        import('@/lib/platform/fsAccess'),
      ]);
      const project = currentProject(projectId);
      const saved = await readSavedProjectMethods(projectId);
      const entry = saved?.methods.find(method => method.methodId === methodId)?.versions.at(-1);
      if (!project || !entry || entry.stale) return 'failed';
      const ids = documentIds.filter(id => project.documents.some(ref => ref.id === id));
      if (!ids.length) return 'failed';
      // The same policy as applying a Look to photos it has not covered yet: on this device, drafts to review.
      const outcome = await startProjectMethodRun(projectId, ids.length, async (progress, signal) => {
        const { submission, unreadable } = await projectMethodRunSubmission(project, entry.version, entry.proof, ids, readSource, progress, {
          browserOnly: true,
          reviewDrafts: true,
          ...(entry.markLearningDocumentIds?.length ? { markLearningDocumentIds: entry.markLearningDocumentIds } : {}),
          ...(entry.provedWithLearnedMarks ? { provedWithLearnedMarks: true } : {}),
        }, signal, readValidPhotoPreps, ensureReadPermission);
        signal.throwIfAborted();
        const result = await submit(submission);
        if (result.status === 'conflict') throw new Error('conflict');
        return { jobId: result.job.id, unreadable };
      });
      return outcome === null ? 'busy' : outcome.state === 'submitted' ? 'started' : 'failed';
    },
    photoHead(documentId) {
      const ref = currentProject(projectId)?.documents.find(candidate => candidate.id === documentId);
      return ref ? headOf(ref) : null;
    },
    async exportPhoto(documentId) {
      const ref = currentProject(projectId)?.documents.find(candidate => candidate.id === documentId);
      if (!ref) return null;
      const { projectDocumentToFile } = await import('@/lib/library/projectDocuments');
      return projectDocumentToFile(ref);
    },
  };
}

function useHotFolderStatus(projectId: string): HotFolderStatus {
  return useSyncExternalStore(subscribeHotFolders, () => runningHotFolder(projectId)?.status() ?? OFF, () => OFF);
}
const OFF: HotFolderStatus = { kind: 'off' };

/** Renders nothing unless the desktop shell offers folders. */
export function HotFolderPanel({ project }: { readonly project: LibraryProject }) {
  const folders = getPlatformHost().folders;
  return folders ? <HotFolderPanelBody folders={folders} project={project} /> : null;
}

function HotFolderPanelBody({ folders, project }: { readonly folders: PlatformFoldersSection; readonly project: LibraryProject }) {
  const coordinator = useAutomationJobCoordinator();
  const status = useHotFolderStatus(project.id);
  const [saved, setSaved] = useState(() => readSavedHotFolder(storage(), project.id));
  const [grant, setGrant] = useState(() => (saved ? { id: saved.grantId, name: saved.grantName } : null));
  const [methodId, setMethodId] = useState(saved?.methodId ?? '');
  const [output, setOutput] = useState(saved?.outputSubfolder ?? HOT_FOLDER_DEFAULT_OUTPUT);
  const [looks, setLooks] = useState<readonly { value: string; label: string }[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const live = useRef(true);
  const reasonId = useId();
  const outputReasonId = useId();
  useEffect(() => () => { live.current = false; }, []);

  // Results kept from a hot-folder run are written out when the project changes.
  useEffect(() => useLibraryStore.subscribe(() => { void runningHotFolder(project.id)?.collectKept(); }), [project.id]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setMessage(null);
    void import('@/ui/projects/project-methods-lazy/projectMethodFlow')
      .then(({ readSavedProjectMethods }) => readSavedProjectMethods(project.id))
      .then((list) => {
        if (cancelled) return;
        if (!list) { setMessage(COPY.looksUnavailable); setLooks([]); return; }
        const options = list.methods.filter(method => method.versions.length > 0).map(method => ({ value: method.methodId, label: method.name }));
        setMessage(null);
        setLooks(options);
        setMethodId(current => (options.some(option => option.value === current) ? current : options[0]?.value ?? ''));
      }, () => { if (!cancelled) { setMessage(COPY.looksUnavailable); setLooks([]); } });
    return () => { cancelled = true; };
  }, [open, project.id]);

  const outputName = hotFolderOutputName(output);
  const folderName = grant?.name ?? '';
  // Why Start Watching cannot go yet. The output reason is the line under its field, so it is not repeated.
  const blocked = !grant ? COPY.chooseFolderFirst : !methodId ? COPY.chooseLook : !outputName ? COPY.outputInvalid : null;
  const blockedId = blocked === COPY.outputInvalid ? outputReasonId : reasonId;

  const choose = async () => {
    setMessage(null);
    const picked = await folders.pick({});
    if (!live.current) return;
    if (picked.ok) setGrant({ id: picked.value.id, name: picked.value.name });
    else if (picked.code !== 'cancelled') setMessage(COPY.pickFailed);
  };

  const start = async (config: HotFolderConfig) => {
    saveHotFolder(storage(), config);
    setSaved(config);
    await switchOnHotFolder(config, hotFolderDeps(folders, project.id, config.methodId, coordinator.submitProjectMethod));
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

  const active = status.kind !== 'off' ? runningHotFolder(project.id)?.config ?? saved : saved;
  // The running Look's name, from the running config; null while Looks load or when it is no longer saved.
  const runningLookName = active ? looks?.find(look => look.value === active.methodId)?.label ?? null : null;
  const folderGone = status.kind === 'paused' && status.reason === 'gone';

  // The watched folder was moved or deleted: pick it again and keep the same Look and output folder.
  const chooseAgain = async () => {
    if (!active) return;
    setMessage(null);
    const picked = await folders.pick({});
    if (!live.current) return;
    if (picked.ok) await start({ ...active, grantId: picked.value.id, grantName: picked.value.name });
    else if (picked.code !== 'cancelled') setMessage(COPY.pickFailed);
  };

  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger asChild>
      <button className={GHOST} type="button" aria-label={hotFolderLaunchLabel(status)}>
        <FolderOpen aria-hidden="true" className="h-3.5 w-3.5" />
        {hotFolderLaunchLabel(status)}
      </button>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content align="end" aria-label={COPY.title} sideOffset={6}
        className="z-40 w-[340px] space-y-3 rounded border border-border bg-panel-raised p-3 text-[12px] text-secondary shadow-xl">
        <p className="font-medium text-primary">{COPY.title}</p>
        {active && status.kind !== 'off' ? <>
          <p className="text-primary">{status.kind === 'paused'
            ? COPY.paused(status.reason, active.grantName, active.outputSubfolder)
            : runningLookName ? COPY.watching(active.grantName, runningLookName) : COPY.watchingNoLook(active.grantName)}</p>
          <p aria-live="polite">{COPY.counts(status.queued, status.done, status.failed)}</p>
          {message ? <p className="text-danger" role="alert">{message}</p> : null}
          <div className="flex justify-end gap-2">
            <button className={DANGER_GHOST} type="button" onClick={() => { void stop(); }}>{COPY.stop}</button>
            {folderGone ? <button className={SECONDARY} type="button" onClick={() => { void chooseAgain(); }}>{COPY.chooseFolder}</button> : null}
            {status.kind === 'watching'
              ? <button className={SECONDARY} type="button" onClick={() => { void runningHotFolder(project.id)?.pause(); }}>{COPY.pause}</button>
              : <button className={PRIMARY} type="button" onClick={() => { void runningHotFolder(project.id)?.start(); }}>{COPY.resume}</button>}
          </div>
        </> : <>
          <p>{COPY.intro}</p>
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-primary">{folderName || COPY.noFolder}</span>
            <button className={SECONDARY} type="button" onClick={() => { void choose(); }}>{grant ? COPY.changeFolder : COPY.chooseFolder}</button>
          </div>
          {looks && looks.length === 0 ? <p>{COPY.noLooks}</p> : null}
          {looks && looks.length > 0
            ? <Select label={COPY.look} options={[...looks]} value={methodId} onChange={setMethodId} />
            : null}
          <label className="block space-y-1">
            <span>{COPY.outputFolder}</span>
            <input className="focus-ring h-7 w-full rounded border border-control bg-input px-2 text-primary" value={output}
              aria-invalid={outputName ? undefined : true} aria-describedby={outputName ? undefined : outputReasonId} onChange={event => setOutput(event.currentTarget.value)} />
          </label>
          {!outputName ? <p className="text-danger" id={outputReasonId}>{COPY.outputInvalid}</p>
            : grant ? <p>{COPY.outputHint(grant.name, outputName)}</p> : null}
          {message ? <p className="text-danger" role="alert">{message}</p> : null}
          <div className="flex justify-end gap-2">
            {saved ? <button className={DANGER_GHOST} type="button" onClick={() => { void stop(); }}>{COPY.stop}</button> : null}
            <button className={PRIMARY} type="button" aria-disabled={blocked ? true : undefined} aria-describedby={blocked ? blockedId : undefined}
              onClick={startFromForm}>
              {saved ? COPY.resume : COPY.start}
            </button>
          </div>
          {blocked && blocked !== COPY.outputInvalid ? <p className="text-right" id={reasonId}>{blocked}</p> : null}
        </>}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
