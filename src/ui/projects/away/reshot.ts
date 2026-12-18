import { useMemo, useSyncExternalStore } from 'react';
import type {
  ImportUpgradeActionPorts,
  ProjectImportUpgradeRunResult,
  ProjectImportUpgradeUndoReceipt,
  ProjectImportUpgradeUndoResult,
  ReplaceProjectImportUpgradesRequest,
} from '@/lib/library/organization-lazy/projectImportUpgradeActions';
import type { ImportUpgradeMatchPair } from '@/lib/library/organization-lazy/projectImportUpgradeMatch';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';

// A watched folder's file that comes back under the same name with new contents (a re-shot product) is asked
// about before it is read: until the person answers, the folder neither reads nor adds it, so nothing counts it as
// new. Replace installs it as the newest version of the earlier photo through the library's own
// replace-with-newer-file action, which keeps the earlier one in the photo's versions and can be undone.
// Nothing here compares pictures, and nothing here ever deletes a file in the watched folder.
//
// The two shapes below mirror the hot folder's (`HotFolderDeps.reshot` and `HotFolderAddResult`); only two modules
// may import `hotFolder.ts`, so this one declares what it needs.

/** A file in the watched folder whose name belongs to an earlier photo (`documentId`) but whose contents changed. */
export interface ReshotFile {
  readonly path: string;
  readonly size: number;
  readonly modified: number;
  readonly documentId: string;
}

export type ReshotAnswer = 'ask' | 'replace' | 'add';

export type ReshotAddResult =
  | { readonly kind: 'added'; readonly documentId: string; readonly head: string }
  | { readonly kind: 'already-in-project'; readonly documentId: string; readonly head: string }
  | { readonly kind: 'failed' };

interface ReshotEntry {
  readonly key: string;
  readonly path: string;
  readonly size: number;
  readonly modified: number;
  readonly documentId: string;
  readonly answer: 'pending' | 'replace' | 'add';
}

export interface ReshotQuestionView {
  readonly key: string;
  /** The earlier photo's title. */
  readonly title: string;
}

/** The last Replace on this project, for the band's after-line. */
export type ReshotOutcome =
  | { readonly kind: 'replaced'; readonly documentId: string; readonly title: string }
  | { readonly kind: 'refused'; readonly key: string; readonly title: string; readonly whileOpen: boolean }
  | { readonly kind: 'undo-refused'; readonly title: string };

/** The library moves a Replace needs; tests pass fakes, the app uses `reshotLibrary()`. */
export interface ReshotLibrary {
  loadProject(projectId: string): Promise<LibraryProject | null>;
  replace(request: ReplaceProjectImportUpgradesRequest): Promise<ProjectImportUpgradeRunResult>;
  undo(receipt: ProjectImportUpgradeUndoReceipt): Promise<ProjectImportUpgradeUndoResult>;
  /** Takes the just-added copy back out of the project; the file in the watched folder is never touched. */
  removePhoto(projectId: string, documentId: string): Promise<void>;
  /** True for a refusal reason that means the photo is open somewhere. */
  refusedWhileOpen(reason: string): boolean;
}

const STORAGE_PREFIX = 'gimpshop.reshot.v1:';
/** Most questions kept per project; the oldest go first. A dropped pending question is asked again on the folder's next look. */
export const RESHOT_MAX_QUESTIONS = 200;

const lists = new Map<string, ReshotEntry[]>();
/** Answered Replace questions handed to the folder and not yet settled, by project and earlier photo. */
const inFlight = new Map<string, ReshotEntry>();
const outcomes = new Map<string, ReshotOutcome>();
const receipts = new Map<string, { readonly receipt: ProjectImportUpgradeUndoReceipt; readonly title: string }>();
const listeners = new Set<() => void>();
let version = 0;

const storage = (): Storage | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };
const flightKey = (projectId: string, documentId: string) => `${projectId}\n${documentId}`;

export function reshotKey(file: Pick<ReshotFile, 'path' | 'size' | 'modified'>): string {
  return `${file.path}\n${file.size}\n${file.modified}`;
}

function isEntry(value: unknown): value is ReshotEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Record<string, unknown>;
  return typeof entry.path === 'string' && entry.path.length > 0
    && typeof entry.size === 'number' && Number.isFinite(entry.size) && entry.size >= 0
    && typeof entry.modified === 'number' && Number.isFinite(entry.modified)
    && typeof entry.documentId === 'string' && entry.documentId.length > 0
    && (entry.answer === 'pending' || entry.answer === 'replace' || entry.answer === 'add')
    && entry.key === reshotKey({ path: entry.path, size: entry.size, modified: entry.modified });
}

/** A saved list that is not exactly a list of well-formed questions is not trusted: it reads as empty. */
function readStored(projectId: string): ReshotEntry[] {
  try {
    const raw = storage()?.getItem(STORAGE_PREFIX + projectId);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length > RESHOT_MAX_QUESTIONS || !parsed.every(isEntry)) return [];
    return parsed.map(entry => ({ key: entry.key, path: entry.path, size: entry.size, modified: entry.modified, documentId: entry.documentId, answer: entry.answer }));
  } catch {
    return [];
  }
}

function list(projectId: string): ReshotEntry[] {
  let entries = lists.get(projectId);
  if (!entries) {
    entries = readStored(projectId);
    lists.set(projectId, entries);
  }
  return entries;
}

function save(projectId: string, entries: ReshotEntry[]): void {
  const kept = entries.slice(-RESHOT_MAX_QUESTIONS);
  lists.set(projectId, kept);
  try {
    if (kept.length) storage()?.setItem(STORAGE_PREFIX + projectId, JSON.stringify(kept));
    else storage()?.removeItem(STORAGE_PREFIX + projectId);
  } catch {
    // Storage full or blocked: the questions still hold in memory for this session.
  }
}

function notify(): void {
  version += 1;
  for (const listener of listeners) listener();
}

export function subscribeReshots(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function storedPhoto(projectId: string, documentId: string): LibraryDocumentRef | undefined {
  return useLibraryStore.getState().projects.find(project => project.id === projectId)?.documents.find(ref => ref.id === documentId);
}

/**
 * The folder's question port for one project, asked before a re-shot file is read. An unseen file becomes a pending
 * question and answers `ask`, and so does a pending one: there is no default answer and no timeout. An answered one
 * gives its answer once and is then forgotten. A file whose earlier photo is no longer in the project is simply new.
 */
export function reshotPort(projectId: string, hasPhoto: (projectId: string, documentId: string) => boolean = (id, doc) => storedPhoto(id, doc) !== undefined) {
  return (file: ReshotFile): ReshotAnswer => {
    const entries = list(projectId);
    const key = reshotKey(file);
    if (!hasPhoto(projectId, file.documentId)) {
      if (entries.some(entry => entry.key === key)) {
        save(projectId, entries.filter(entry => entry.key !== key));
        notify();
      }
      return 'add';
    }
    const entry = entries.find(candidate => candidate.key === key);
    if (!entry) {
      // A newer save of the same file replaces its older question rather than asking twice.
      const others = entries.filter(candidate => candidate.path !== file.path);
      save(projectId, [...others, { key, path: file.path, size: file.size, modified: file.modified, documentId: file.documentId, answer: 'pending' }]);
      notify();
      return 'ask';
    }
    if (entry.answer === 'pending') return 'ask';
    save(projectId, entries.filter(candidate => candidate.key !== key));
    if (entry.answer === 'replace') inFlight.set(flightKey(projectId, entry.documentId), entry);
    notify();
    return entry.answer;
  };
}

export function pendingReshots(projectId: string): readonly ReshotFile[] {
  return list(projectId).filter(entry => entry.answer === 'pending');
}

/** Stores the person's answers and asks the folder to look again once. Call only from the person's click. */
export function answerReshots(projectId: string, keys: readonly string[], answer: 'replace' | 'add', recheck: () => void): void {
  const wanted = new Set(keys);
  const entries = list(projectId);
  if (!entries.some(entry => entry.answer === 'pending' && wanted.has(entry.key))) return;
  save(projectId, entries.map(entry => (entry.answer === 'pending' && wanted.has(entry.key) ? { ...entry, answer } : entry)));
  const outcome = outcomes.get(projectId);
  if (outcome?.kind === 'refused' && wanted.has(outcome.key)) outcomes.delete(projectId);
  notify();
  recheck();
}

/** One question's answer. Call only from the person's click. */
export function answerReshot(projectId: string, key: string, answer: 'replace' | 'add', recheck: () => void): void {
  answerReshots(projectId, [key], answer, recheck);
}

/** The pair the library's replace action takes, for this earlier photo and the copy just added from its new file. */
export async function reshotPair(existing: LibraryDocumentRef, incoming: LibraryDocumentRef): Promise<ImportUpgradeMatchPair | null> {
  const [{ projectPhotoHead }, { classifyImportUpgradeDimensions, photoHasKeptEdits }] = await Promise.all([
    import('@/lib/library/projectPhotoHead'),
    import('@/lib/library/organization-lazy/projectImportUpgradeMatch'),
  ]);
  const existingHead = projectPhotoHead(existing);
  const incomingHead = projectPhotoHead(incoming);
  if (!existingHead || !incomingHead) return null;
  const size = classifyImportUpgradeDimensions(existing.width, existing.height, incoming.width, incoming.height);
  const fileName = incoming.source.kind === 'handle' ? incoming.source.handle.name : incoming.title;
  return {
    stem: existing.title,
    existingId: existing.id,
    incomingId: incoming.id,
    title: existing.title,
    incomingFileName: fileName,
    existingWidth: existing.width,
    existingHeight: existing.height,
    incomingWidth: incoming.width,
    incomingHeight: incoming.height,
    existingHead,
    incomingHead,
    sizeChange: size.sizeChange,
    matchedAsCopy: false,
    looksDifferent: false,
    // The person chose this pair by name; nothing compared the pictures.
    comparisonUnavailable: true,
    hasEdits: photoHasKeptEdits(existing),
    warning: size.warning,
    defaultSelected: true,
  };
}

/** The real library moves, loaded on first use. `overrides` reach the library's replace and undo (tests). */
export async function reshotLibrary(overrides: ImportUpgradeActionPorts = {}): Promise<ReshotLibrary> {
  const [actions, { PROJECT_IMPORT_UPGRADE_COPY }, { loadProjectStrict }, { useDocumentTabsStore }, { useEditorStore }, { projectEditorSession }] = await Promise.all([
    import('@/lib/library/organization-lazy/projectImportUpgradeActions'),
    import('@/lib/library/organization-lazy/projectImportUpgradeCopy'),
    import('@/lib/library/libraryDb'),
    import('@/state/documentTabsStore'),
    import('@/state/editorStore'),
    import('@/ui/projects/projectEditorSession'),
  ]);
  const isPhotoOpenInCurrentTab = (projectId: string, refId: string) => {
    const tabs = useDocumentTabsStore.getState();
    return projectEditorSession(projectId, refId, tabs.tabs, tabs.activeTabId, useEditorStore.getState().document) !== null;
  };
  const ports: ImportUpgradeActionPorts = { isPhotoOpenInCurrentTab, ...overrides };
  const refusal = PROJECT_IMPORT_UPGRADE_COPY.refusal;
  const openReasons = new Set<string>([refusal.openInEditor, refusal.openInOtherTab, refusal.peerTab, refusal.editorBusy]);
  return {
    loadProject: overrides.loadProject ?? loadProjectStrict,
    replace: request => actions.replaceProjectImportUpgrades(request, ports),
    undo: receipt => actions.undoProjectImportUpgrades(receipt, ports),
    async removePhoto(projectId, documentId) { await useLibraryStore.getState().removeDocumentFromProject(projectId, documentId); },
    refusedWhileOpen: reason => openReasons.has(reason),
  };
}

/** The head key the hot folder compares to tell a kept result from the photo it added (`HotFolderPanel`'s `headOf`). */
function headKey(head: { readonly tileDocumentId: string | null; readonly revisionAtAdd: number | null }): string {
  return `${head.tileDocumentId ?? 'snapshot'}:${head.revisionAtAdd ?? ''}`;
}

/**
 * The folder's replace port: adds the new file as a photo the way the folder adds any photo, then installs it as the
 * newest version of the earlier photo, so the project ends with one photo, not two. On success it answers with the
 * earlier photo's id and its new head. A refused replace takes the just-added copy back out, leaves the earlier
 * photo as it was, and puts the question back.
 */
export function replacePort(project: Pick<LibraryProject, 'id'>, addPhoto: (file: File) => Promise<ReshotAddResult>,
  library: () => Promise<ReshotLibrary> = () => reshotLibrary()) {
  return async (documentId: string, file: File): Promise<ReshotAddResult> => {
    const projectId = project.id;
    const question = inFlight.get(flightKey(projectId, documentId));
    inFlight.delete(flightKey(projectId, documentId));
    let title = storedPhoto(projectId, documentId)?.title ?? file.name;
    const refuse = (whileOpen: boolean): ReshotAddResult => {
      if (question) {
        save(projectId, [...list(projectId).filter(entry => entry.key !== question.key), { ...question, answer: 'pending' }]);
        outcomes.set(projectId, { kind: 'refused', key: question.key, title, whileOpen });
      }
      notify();
      return { kind: 'failed' };
    };
    const added = await addPhoto(file);
    // The same bytes are already in the project (saved again unchanged): nothing to replace, the question is done.
    if (added.kind === 'already-in-project') return added;
    if (added.kind === 'failed') return refuse(false);
    const ports = await library();
    let whileOpen = false;
    try {
      const fresh = await ports.loadProject(projectId);
      const existing = fresh?.documents.find(ref => ref.id === documentId);
      if (existing?.title) title = existing.title;
      const incoming = fresh?.documents.find(ref => ref.id === added.documentId);
      const pair = existing && incoming ? await reshotPair(existing, incoming) : null;
      if (fresh && pair) {
        const result = await ports.replace({ projectId, projectCreatedAt: fresh.createdAt, pairs: [pair] });
        const entry = result.undoReceipt?.entries.find(candidate => candidate.existingId === documentId);
        if (result.replacedCount === 1 && result.undoReceipt && entry) {
          receipts.set(projectId, { receipt: result.undoReceipt, title: entry.title || title });
          outcomes.set(projectId, { kind: 'replaced', documentId, title: entry.title || title });
          notify();
          return { kind: 'added', documentId, head: headKey(entry.installedHead) };
        }
        whileOpen = result.skipped.some(skip => ports.refusedWhileOpen(skip.reason));
      }
    } catch {
      // A failed replace is a refused one: the library leaves both photos untouched.
    }
    try {
      await ports.removePhoto(projectId, added.documentId);
    } catch {
      // The copy stays as a second photo; the question is still asked again.
    }
    return refuse(whileOpen);
  };
}

/** Runs a move with the watched folder's writes held for these photos (`watchRuntime.holdWatchedPhotosWhile`). */
export type ReshotHold = <T>(projectId: string, documentIds: readonly string[], run: () => Promise<T>) => Promise<T>;
const watchedHold: ReshotHold = async (projectId, documentIds, run) =>
  (await import('./watchRuntime')).holdWatchedPhotosWhile(projectId, documentIds, run);

/**
 * Puts the last replaced photo back as it was. `none` when there is nothing to undo. Undo is not a Keep: the watched
 * folder holds its writes for the photo while it runs and then waits for a real Keep, so the earlier photo is never
 * written to the output folder because Undo put it back.
 */
export async function undoLastReplace(project: Pick<LibraryProject, 'id'>,
  library: () => Promise<ReshotLibrary> = () => reshotLibrary(), hold: ReshotHold = watchedHold): Promise<'undone' | 'refused' | 'none'> {
  const last = receipts.get(project.id);
  if (!last) return 'none';
  let outcome = null as ProjectImportUpgradeUndoResult | null;
  try {
    const ports = await library();
    outcome = await hold(project.id, last.receipt.entries.map(entry => entry.existingId), () => ports.undo(last.receipt));
  } catch {
    outcome = null;
  }
  if (outcome?.status === 'undone') {
    receipts.delete(project.id);
    outcomes.delete(project.id);
    notify();
    return 'undone';
  }
  outcomes.set(project.id, { kind: 'undo-refused', title: last.title });
  notify();
  return 'refused';
}

export function reshotOutcome(projectId: string): ReshotOutcome | null {
  return outcomes.get(projectId) ?? null;
}

/** Clears the after-line once the person has read it (for example when the band closes). */
export function dismissReshotOutcome(projectId: string): void {
  if (outcomes.delete(projectId)) notify();
}

const getVersion = () => version;

export function useReshots(project: Pick<LibraryProject, 'id' | 'documents'>): readonly ReshotQuestionView[] {
  const current = useSyncExternalStore(subscribeReshots, getVersion, getVersion);
  return useMemo(() => {
    void current;
    return pendingReshots(project.id).flatMap(file => {
      const ref = project.documents.find(candidate => candidate.id === file.documentId);
      return ref ? [{ key: reshotKey(file), title: ref.title }] : [];
    });
  }, [current, project.id, project.documents]);
}

export function useReshotOutcome(projectId: string): ReshotOutcome | null {
  const current = useSyncExternalStore(subscribeReshots, getVersion, getVersion);
  return useMemo(() => { void current; return reshotOutcome(projectId); }, [current, projectId]);
}

/** Forgets everything in memory (tests). */
export function resetReshotsForTests(): void {
  lists.clear();
  inFlight.clear();
  outcomes.clear();
  receipts.clear();
  notify();
}
