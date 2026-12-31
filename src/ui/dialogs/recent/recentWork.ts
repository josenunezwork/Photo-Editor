/**
 * What Recents lists: pieces of work, not files. Nothing here is stored. The list is read from the records each kind
 * of saving already keeps: the recent files, each project's photos, and the recovery copies of unsaved work.
 */
import { projectOpenedAt } from '@/lib/library/projectOpenedAt';
import { matchesProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { RecoveryCheckpointWitness } from '@/lib/platform/lazySessionRecovery';
import { isRecentWorkHidden, type HiddenRecentWorkMap } from '@/lib/recent/hiddenRecentWork';
import type { RecentFileEntry } from '@/lib/recent/recentFiles';
import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import type { RecoveryCopy } from '@/ui/canvas/hooks/useRecoveryCheckpointsWaiting';

interface WorkBase { readonly id: string; readonly name: string; readonly at: number }
export interface RecentFileWork extends WorkBase { readonly kind: 'file'; readonly entry: RecentFileEntry; readonly under?: RecentUnder;
  /** The one open tab made from a file of this name. */
  readonly tab?: DocumentTabSummary }
export interface RecentPhotoWork extends WorkBase { readonly kind: 'photo'; readonly project: LibraryProject; readonly ref: LibraryDocumentRef; readonly under?: RecentUnder }
/** A project nobody has opened a photo of yet: just imported, or worked on as a whole. */
export interface RecentProjectWork extends WorkBase { readonly kind: 'project'; readonly project: LibraryProject }
/** Edits with no save behind them: a recovery copy of an earlier session, or a tab that is open now. */
export interface RecentUnsavedWork extends WorkBase { readonly kind: 'unsaved'; readonly tab?: DocumentTabSummary; readonly under?: RecentUnder;
  /** The `RecoveryCopy` to restore; absent for a tab that is open now. */
  readonly copyKey?: string;
  /** Exact offered checkpoint identity for reviewed deletion; absent for an open tab or legacy record. */
  readonly witness?: RecoveryCheckpointWitness;
  /** The recovery copy's own picture, and the project its photo is in. */
  readonly picture?: string; readonly projectName?: string; readonly photo?: Readonly<{ projectId: string; refId: string }> }
export type RecentWork = RecentFileWork | RecentPhotoWork | RecentProjectWork | RecentUnsavedWork;
/** The earlier state a piece of work was made from. It is reached from that card and has no card of its own. */
export type RecentUnder = RecentFileWork | RecentPhotoWork | { readonly kind: 'original'; readonly ref: LibraryDocumentRef };

export const RECENT_WORK_LIMIT = 24;
/** A batch can touch every photo of a project at once; the project page is the place for the rest. */
const PHOTOS_PER_PROJECT = 6;

/** An opened file names its document after itself without the extension. */
const sameName = (fileName: string, title: string) => fileName === title
  || fileName.replace(/\.[^.]+$/u, '').trim().toLowerCase() === title.trim().toLowerCase();

/** A saved state, rather than the untouched file the work began with. */
export const isSavedUnder = (under: RecentUnder): boolean => under.kind === 'photo' || (under.kind === 'file' && under.entry.kind === 'project');

/** What the state under a piece of work is itself called. */
export const recentUnderName = (under: RecentUnder): string => (under.kind === 'original' ? linkedFileName(under.ref) ?? under.ref.title : under.name);

function linkedFileName(ref: LibraryDocumentRef): string | undefined {
  if (ref.source.kind === 'handle') return ref.source.handle.name;
  if (ref.originalHandle) return ref.originalHandle.name;
  const path = ref.source.kind === 'folder' ? ref.source.path : ref.originalFolder?.path;
  return path?.slice(path.lastIndexOf('/') + 1);
}

/** Saved from the editor, rather than brought in by an import. */
function savedFromEditor(ref: LibraryDocumentRef): boolean {
  return ref.source.kind === 'snapshot' && ref.source.fidelity === 'editable'
    && !ref.importedSnapshot && !ref.sourceByteHash && linkedFileName(ref) === undefined;
}

/** When a person last opened or saved this photo; null for one that was only imported. */
function photoWorkedAt(ref: LibraryDocumentRef): number | null {
  if (ref.source.kind === 'placeholder' || (ref.lastOpenedAt === undefined && !savedFromEditor(ref))) return null;
  // Each save archives the copy before it, so the newest version's time is the time of the last save.
  return Math.max(ref.lastOpenedAt ?? ref.addedAt, ...(ref.versions ?? []).map(version => version.savedAt));
}

/**
 * Whether opening this file led to this project photo. Names repeat ("front.jpg"), so the times must agree too: a file
 * opened after its copy was saved may be another picture, and stays on the list where it can be found.
 */
function madeFrom(photo: RecentPhotoWork, entry: RecentFileEntry): boolean {
  const { ref } = photo;
  const file = linkedFileName(ref);
  if (file !== undefined) return file === entry.name && entry.timestamp <= photo.at;
  return sameName(entry.name, ref.title) && entry.timestamp <= ref.addedAt;
}

function fileWork(entry: RecentFileEntry): RecentFileWork {
  return { kind: 'file', id: entry.id, name: entry.name, at: entry.timestamp, entry };
}

function withUnder<T extends RecentFileWork | RecentPhotoWork | RecentUnsavedWork>(work: T, under: RecentUnder | undefined): T {
  return under ? { ...work, under } : work;
}

/** The one open tab holding unsaved edits of this file. */
function unsavedTab(work: RecentFileWork, photos: readonly RecentPhotoWork[], tabs: readonly DocumentTabSummary[]): DocumentTabSummary | undefined {
  if (work.entry.kind === 'export' || photos.some(photo => sameName(work.name, photo.name))) return undefined;
  const edited = tabs.filter(tab => tab.kind === 'document' && tab.dirty && sameName(work.name, tab.title));
  return edited.length === 1 ? edited[0] : undefined;
}

const originalUnder = (ref: LibraryDocumentRef): RecentUnder | undefined =>
  (ref.originalHandle || ref.originalFolder ? { kind: 'original', ref } : undefined);

/** A project photo as a piece of work, for a place that lists photos nobody has opened lately too. */
export function projectPhotoWork(project: LibraryProject, ref: LibraryDocumentRef): RecentPhotoWork {
  return withUnder<RecentPhotoWork>({ kind: 'photo', id: `photo:${project.id}:${ref.id}`, name: ref.title, at: photoWorkedAt(ref) ?? ref.addedAt, project, ref }, originalUnder(ref));
}

function openedTab({ entry }: RecentFileWork, tabs: readonly DocumentTabSummary[]): DocumentTabSummary | undefined {
  const origin = entry.kind === 'project' ? 'project' : 'opened-file';
  const opened = entry.kind === 'export' ? [] : tabs.filter(tab => tab.kind === 'document' && tab.origin?.kind === origin && tab.origin.name === entry.name);
  return opened.length === 1 ? opened[0] : undefined;
}

const worked = new WeakMap<LibraryProject, readonly RecentPhotoWork[]>();

/** A project's newest worked photos. A project changes by being replaced, so only the one just saved is looked through again. */
function newestWorked(project: LibraryProject): readonly RecentPhotoWork[] {
  let newest = worked.get(project);
  if (!newest) {
    newest = project.documents.flatMap(ref => {
      const at = photoWorkedAt(ref);
      return at === null ? [] : [{ ref, at }];
    }).sort((a, b) => b.at - a.at).slice(0, PHOTOS_PER_PROJECT)
      .map(({ ref, at }): RecentPhotoWork => ({ kind: 'photo', id: `photo:${project.id}:${ref.id}`, name: ref.title, at, project, ref }));
    worked.set(project, newest);
  }
  return newest;
}

/** Every piece of work, unsaved work first and then the newest. */
export function recentWork(
  entries: readonly RecentFileEntry[],
  projects: readonly LibraryProject[],
  copies: readonly RecoveryCopy[] = [],
  tabs: readonly DocumentTabSummary[] = [],
  hidden?: HiddenRecentWorkMap,
): RecentWork[] {
  let photos: RecentPhotoWork[] = [];
  const untouched: RecentProjectWork[] = [];
  for (const project of projects) {
    if (project.archivedAt !== undefined || project.deletedAt !== undefined) continue;
    const worked = newestWorked(project);
    if (worked.length > 0) photos.push(...worked);
    else if (project.documents.length > 0) {
      untouched.push({ kind: 'project', id: `project:${project.id}`, name: project.name, project,
        at: Math.max(project.updatedAt, projectOpenedAt(project) ?? 0) });
    }
  }

  // A photo opened from a file, and the project photo or .gates file saved from it, are one piece of work.
  const originals = new Map<string, RecentFileWork>();
  const oldestFirst = [...photos].sort((a, b) => a.ref.addedAt - b.ref.addedAt);
  let files: RecentFileWork[] = [];
  for (const entry of entries) {
    const work = fileWork(entry);
    const made = entry.kind !== 'image' ? undefined
      : oldestFirst.find(photo => !originals.has(photo.id) && madeFrom(photo, entry))
        ?? entries.find(file => file.kind === 'project' && sameName(file.name, entry.name.replace(/\.[^.]+$/u, '')) && entry.timestamp <= file.timestamp);
    if (made && !originals.has(made.id)) originals.set(made.id, work);
    else files.push(work);
  }
  files = files.map((work) => {
    const tab = openedTab(work, tabs);
    return withUnder(tab ? { ...work, tab } : work, originals.get(work.id));
  });
  photos = photos.map(photo => withUnder(photo, originals.get(photo.id) ?? originalUnder(photo.ref)));

  const covered = new Set<string>();
  const unsaved: RecentUnsavedWork[] = [];
  for (const copy of [...copies].sort((a, b) => b.savedAt - a.savedAt)) {
    const { link } = copy;
    const photo = link && photos.find(work => work.project.id === link.projectId && work.ref.id === link.refId);
    // The saved photo has moved past this copy, so it is no longer the newest state; Recovery Copies still lists it.
    if (photo && link.head && !matchesProjectPhotoHead(photo.ref, link.head)) continue;
    const saved = photo ?? (link ? undefined
      : files.find(work => work.entry.kind !== 'export' && !covered.has(work.id) && sameName(work.name, copy.name) && work.at <= copy.savedAt));
    if (saved) covered.add(saved.id);
    // A restore reconnects the photo only to a project that still holds it, so only that one is named.
    const project = link && projects.find(item => item.id === link.projectId && item.deletedAt === undefined && item.documents.some(ref => ref.id === link.refId));
    unsaved.push(withUnder({ kind: 'unsaved', id: `unsaved:${copy.key}`, name: copy.name.trim() || 'Untitled', at: copy.savedAt, copyKey: copy.key,
      ...(copy.witness ? { witness: copy.witness } : {}),
      ...(copy.picture ? { picture: copy.picture } : {}), ...(project ? { projectName: project.name, photo: { projectId: project.id, refId: link.refId } } : {}) }, saved));
  }
  for (const work of files) {
    const tab = covered.has(work.id) ? undefined : unsavedTab(work, photos, tabs);
    if (!tab) continue;
    covered.add(work.id);
    unsaved.push({ kind: 'unsaved', id: `open:${tab.id}`, name: tab.title, at: work.at, tab, under: work });
  }
  const saved = [...photos, ...files, ...untouched]
    .filter(work => !covered.has(work.id) && !isRecentWorkHidden(hidden, work.id, work.at))
    .sort((a, b) => b.at - a.at);
  return [...unsaved, ...saved].slice(0, RECENT_WORK_LIMIT);
}

/** Whether a Recents card/row can be safely removed (false for unwitnessed legacy recovery records). */
export function canRemoveRecentWork(work: RecentWork): boolean {
  if (work.kind !== 'unsaved') return true;
  if (work.tab) return work.under?.kind === 'file';
  return work.copyKey !== undefined && work.witness !== undefined;
}

/** The works whose own name, original, project or kind holds the words typed. */
export function filterRecentWork(works: readonly RecentWork[], query: string): readonly RecentWork[] {
  const words = query.trim().toLowerCase();
  if (!words) return works;
  return works.filter((work) => {
    const under = work.kind === 'project' ? undefined : work.under;
    const kind = work.kind === 'file' ? work.entry.kind : work.kind === 'photo' ? 'image' : work.kind;
    return [work.name, under ? recentUnderName(under) : '', work.kind === 'photo' ? work.project.name : work.kind === 'unsaved' ? work.projectName ?? '' : ''].some(name => name.toLowerCase().includes(words))
      || kind.startsWith(words);
  });
}
