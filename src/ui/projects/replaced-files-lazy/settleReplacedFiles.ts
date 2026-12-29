import { sha256Blob } from '@/lib/automation/core/digest';
import { copyAdjustmentsOf, documentWithAdjustments } from '@/lib/effect/copiedAdjustments';
import { ingestFilesToProject, type IngestSource } from '@/lib/library/bulkIngest';
import { classifyFileName, readCaptureForKind, readHandleMeta } from '@/lib/library/bulkIngestRead';
import { libraryThumbnailDataUrl, loadProjectStrict, mutateProjectTileReferences } from '@/lib/library/libraryDb';
import { datesInFolder, type FolderDates } from '@/lib/library/linkedFolderDates';
import { linkedFileFacts, linkedSourceName, readLinkedFile } from '@/lib/library/linkedSource';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { loadProjectDocumentSnapshotHeader } from '@/lib/library/projectDocuments';
import { matchesProjectPhotoHead, projectPhotoHead } from '@/lib/library/projectPhotoHead';
import { withProjectPhotoWrite } from '@/lib/library/projectPhotoOpenLock';
import { pixelsToLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef, LibraryProject, LinkedFileFacts } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { editPhotos, giveEditChange, PhotoRefused, type GiveEditActions } from '@/ui/projects/give-edit-lazy/giveEdit';
import { swapHead } from '@/ui/projects/photosBackToOriginal';
import { projectEditorSession } from '@/ui/projects/projectEditorSession';
import { projectExportOriginalSource } from '@/ui/projects/projectEditExport';
import { projectLinkedFailureMessage } from '@/ui/projects/projectLinkedCopy';
import { refreshProjectPhotoCache } from '@/ui/projects/saveProjectEdit';
import { REPLACED_FILES_COPY as COPY } from './replacedFilesCopy';

export type ReplacedFileAnswer = 'same' | 'another';

/** The file that lies under a photo's name now, as the person was shown it. */
export interface FileNow {
  readonly file: File;
  readonly facts: Required<Omit<LinkedFileFacts, 'another'>>;
  /** The photo as it was shown beside the file, with its picture: another window can answer before this one does. */
  readonly shown: LibraryDocumentRef;
  readonly width: number;
  readonly height: number;
  readonly layerCount: number;
  readonly thumbnail: string | null;
}

type ProjectKey = Pick<LibraryProject, 'id' | 'createdAt'>;

/** `folders` keeps each desktop folder's listing for the photos after this one: only there a file in it has a date. */
export async function readFileNow(ref: LibraryDocumentRef, folders: Map<string, Promise<FolderDates>>): Promise<FileNow> {
  const source = projectExportOriginalSource(ref);
  const read = source && await readLinkedFile(source, { mustBe: 'whatever-is-there', prompt: true });
  if (!source || !read?.ok) throw new PhotoRefused(COPY.refused.unreadable);
  const { file } = read;
  const kind = classifyFileName(file.name);
  if (!kind) throw new PhotoRefused(COPY.refused.kind);
  const [hash, thumbnail] = await Promise.all([sha256Blob(file), libraryThumbnailDataUrl(ref.thumbnail)]);
  const { height, layerCount, thumbnailSource, width } = await readHandleMeta(file, kind, undefined, hash);
  if (source.kind === 'folder' && !folders.has(source.grantId)) folders.set(source.grantId, datesInFolder(source.grantId));
  const modified = (source.kind === 'folder' ? (await folders.get(source.grantId)!).get(source.path)?.modified : undefined) ?? file.lastModified;
  return { file, facts: { hash, size: file.size, modified }, shown: { ...ref, thumbnail }, width, height, layerCount, thumbnail: pixelsToLibraryThumbnail(thumbnailSource) };
}

/** What a settled photo's record holds other than before. Undo puts these back. */
const FIELDS = ['linkedFile', 'sourceByteHash', 'width', 'height', 'layerCount', 'thumbnail', 'revisionAtAdd', 'capture', 'photoMeasurements'] as const;
type Settled = Partial<Pick<LibraryDocumentRef, typeof FIELDS[number]>>;

function withFields(ref: LibraryDocumentRef, fields: Settled): LibraryDocumentRef {
  const next = { ...ref, ...fields };
  for (const field of FIELDS) if (field in fields && fields[field] === undefined) delete next[field as 'linkedFile'];
  return next;
}

/** Writes into one photo's record while it is still the one `expected` tells of. */
async function writePhoto(project: ProjectKey, expected: LibraryDocumentRef, fields: Settled): Promise<LibraryDocumentRef> {
  const head = projectPhotoHead(expected);
  const written = await withProjectPhotoWrite(project.id, expected.id, () => mutateProjectTileReferences(project.id, (fresh) => {
    const target = fresh.documents.find(({ id }) => id === expected.id);
    if (!target || !head || !matchesProjectPhotoHead(target, head) || fresh.createdAt !== project.createdAt || fresh.deletedAt !== undefined
      || linkedFileFacts(target)?.hash !== linkedFileFacts(expected)?.hash) return null;
    return { ...fresh, updatedAt: Math.max(Date.now(), fresh.updatedAt + 1), documents: fresh.documents.map((item) => (item === target ? withFields(item, fields) : item)) };
  }, 'version-eviction'));
  if (typeof written === 'string' || written.status !== 'changed') throw new PhotoRefused(COPY.refused.changed);
  refreshProjectPhotoCache(written.project);
  return written.project.documents.find(({ id }) => id === expected.id)!;
}

/** `swapped`: the version put in front, and the one that was. */
interface Settlement { readonly after: LibraryDocumentRef; readonly before: Settled; readonly swapped?: { readonly from: string; readonly to: string } }

async function settle(project: ProjectKey, ref: LibraryDocumentRef, fields: Settled): Promise<Settlement> {
  const thumbnail = await libraryThumbnailDataUrl(ref.thumbnail);
  const before: Settled = Object.fromEntries(Object.keys(fields).map((field) => [field, field === 'thumbnail' ? thumbnail : ref[field as keyof Settled]]));
  return { after: await writePhoto(project, ref, fields), before };
}

async function moveHead({ createdAt, id }: ProjectKey, refId: string, from: string, to: string): Promise<LibraryDocumentRef> {
  const moved = await withProjectPhotoWrite(id, refId, () => swapHead(id, createdAt, refId, from, to));
  const ref = moved === 'changed' ? (await loadProjectStrict(id))?.documents.find((item) => item.id === refId) : undefined;
  if (!ref) throw new PhotoRefused(COPY.refused.changed);
  return ref;
}

/**
 * The file is another photo. Where another window gave it to this photo as the same product, the photo first goes back to
 * what this window showed: the last answer about the file that lies there counts.
 */
async function settleAsAnother(project: ProjectKey, ref: LibraryDocumentRef, { facts: { hash, modified, size }, shown }: FileNow): Promise<Settlement> {
  const another = { modified, size };
  if (linkedFileFacts(ref)?.hash !== hash) return settle(project, ref, { linkedFile: { ...linkedFileFacts(ref), another } });
  const linkedFile = { ...linkedFileFacts(shown), another };
  if (linkedFile.hash === hash) throw new PhotoRefused(COPY.refused.changed);
  if (ref.source.kind === 'snapshot' && shown.source.kind === 'snapshot') {
    const swapped = { from: ref.source.tileDocumentId, to: shown.source.tileDocumentId };
    const back = await moveHead(project, ref.id, swapped.from, swapped.to);
    try { return { ...await settle(project, back, { linkedFile }), swapped }; } catch (error) {
      await moveHead(project, ref.id, swapped.to, swapped.from);
      throw error;
    }
  }
  if (ref.source.kind === 'snapshot' || shown.source.kind === 'snapshot') throw new PhotoRefused(COPY.refused.changed);
  const { capture, height, layerCount, photoMeasurements, sourceByteHash, thumbnail, width } = shown;
  return settle(project, ref, { linkedFile, sourceByteHash, width, height, layerCount, thumbnail, capture, photoMeasurements, revisionAtAdd: (ref.revisionAtAdd ?? 0) + 1 });
}

async function takeBack(project: ProjectKey, { after, before, swapped }: Settlement): Promise<void> {
  await writePhoto(project, after, before);
  if (swapped) await moveHead(project, after.id, swapped.to, swapped.from);
}

/** The photo's file comes in as a photo of its own. Resolves with its id. */
async function addAsNew(project: ProjectKey, ref: LibraryDocumentRef, now: FileNow): Promise<string> {
  const source = projectExportOriginalSource(ref)!;
  const name = linkedSourceName({ source }) ?? now.file.name;
  const incoming: IngestSource = source.kind === 'handle' ? { file: now.file, handle: source.handle }
    : { file: new File([], name, { lastModified: now.facts.modified }), folder: { grantId: source.grantId, path: source.path, size: now.facts.size } };
  const { addDocumentToProject, addDocumentsToProject } = useLibraryStore.getState();
  let added: string | null = null;
  // Without the project's photos beside it: this very file is linked there already, by the photo it is not.
  const summary = await ingestFilesToProject([incoming], project.id, { addDocumentToProject, addDocumentsToProject },
    { onWritten: ([entry]) => { added = entry?.ref.id ?? null; } });
  if (added === null) throw new PhotoRefused(summary.skipped[0]?.reason ?? COPY.refused.unreadable);
  return added;
}

export interface SettledFiles {
  readonly accepted: readonly string[];
  readonly given: readonly string[];
  readonly added: readonly string[];
  readonly refused: readonly { readonly title: string; readonly reason: string }[];
  /** One step for the whole run; null when nothing was changed. */
  readonly change: ProjectChange | null;
}

interface SettleRun {
  readonly project: ProjectKey;
  readonly answers: readonly { readonly refId: string; readonly answer: ReplacedFileAnswer; readonly now: FileNow }[];
  readonly actions: GiveEditActions;
  readonly signal: AbortSignal;
  readonly onDone: (done: number) => void;
}

/** One window at a time, so that the answer of the second one meets what the first one made of the photo. */
export async function settleReplacedFiles(run: SettleRun): Promise<SettledFiles> {
  const settled = await withProjectPhotoWrite(run.project.id, 'replaced-files', () => settleAnswers(run));
  if (typeof settled !== 'string') return settled;
  return { accepted: [], given: [], added: [], change: null, refused: run.answers.map(({ now }) => ({ title: now.shown.title, reason: COPY.refused.busy })) };
}

async function settleAnswers({ actions, answers, onDone, project, signal }: SettleRun): Promise<SettledFiles> {
  const settled: Settlement[] = [];
  const accepted: string[] = [], added: string[] = [];
  const refused: { title: string; reason: string }[] = [];
  const toGive = new Map<string, FileNow>();
  let done = 0;
  for (const { answer, now, refId } of answers) {
    if (signal.aborted) break;
    const stored = await loadProjectStrict(project.id);
    const ref = stored?.createdAt === project.createdAt ? stored.documents.find(({ id }) => id === refId) : undefined;
    try {
      if (!ref) throw new PhotoRefused(COPY.refused.changed);
      // What the person looked at must still lie there.
      const again = await readLinkedFile(projectExportOriginalSource(ref)!, { mustBe: 'whatever-is-there', prompt: true });
      if (!again.ok || again.file.size !== now.facts.size || await sha256Blob(again.file) !== now.facts.hash) throw new PhotoRefused(COPY.refused.changed);
      const { activeTabId, tabs } = useDocumentTabsStore.getState();
      if (projectEditorSession(project.id, refId, tabs, activeTabId, useEditorStore.getState().document)) throw new PhotoRefused(COPY.refused.open);
      const facts = linkedFileFacts(ref);
      if (answer === 'another') {
        // Said in another window already: the file is in the project as a photo of its own.
        if (facts?.another?.size === now.facts.size && facts.another.modified === now.facts.modified) throw new PhotoRefused(COPY.refused.changed);
        const step = await settleAsAnother(project, ref, now);
        try { added.push(await addAsNew(project, ref, now)); } catch (error) {
          await takeBack(project, step);
          throw error;
        }
        settled.push(step);
      } else if (facts?.hash === now.facts.hash) {
        // Said in another window already.
        accepted.push(refId);
      } else if (ref.source.kind === 'snapshot') {
        toGive.set(refId, now);
        continue;
      } else {
        settled.push(await settle(project, ref, {
          linkedFile: now.facts, sourceByteHash: now.facts.hash, width: now.width, height: now.height, layerCount: now.layerCount, thumbnail: now.thumbnail,
          // Another picture than the one delivered before, also when it has the same size.
          revisionAtAdd: (ref.revisionAtAdd ?? 0) + 1,
          capture: await readCaptureForKind(now.file, classifyFileName(now.file.name)!) ?? undefined, photoMeasurements: undefined,
        }));
        accepted.push(refId);
      }
    } catch (error) {
      refused.push({ title: ref?.title ?? '', reason: error instanceof PhotoRefused ? error.message : projectLinkedFailureMessage(error, COPY.refused.unreadable) });
    }
    onDone(done += 1);
  }

  const run = await editPhotos({ project, photoIds: [...toGive.keys()], actions, signal, onDone: (count) => onDone(done + count), edit: {
    name: COPY.step,
    fileFor: (ref) => Promise.resolve(toGive.get(ref.id)!.file),
    offscreen: async ({ document }, { ref }) => {
      const header = ref.source.kind === 'snapshot' ? await loadProjectDocumentSnapshotHeader(ref.source.tileDocumentId) : null;
      const copied = header && copyAdjustmentsOf(header.document);
      const edited = copied ? documentWithAdjustments(document, copied.items) : null;
      if (edited && !edited.ok) throw new PhotoRefused(COPY.refused.changed);
      return edited?.document ?? document;
    },
    inEditor: () => { throw new PhotoRefused(COPY.refused.open); },
  } });
  refused.push(...run.refused);
  const stored = await loadProjectStrict(project.id);
  for (const { refId } of run.given) {
    const ref = stored?.documents.find(({ id }) => id === refId);
    if (ref) settled.push(await settle(project, ref, { linkedFile: toGive.get(refId)!.facts }));
  }

  const edits = run.given.length > 0 ? giveEditChange(project, run.given, run.steps, actions, COPY.step) : null;
  const undo = async () => {
    let restored = 0, changedSince = 0;
    for (const step of settled) {
      try { await takeBack(project, step); if (!toGive.has(step.after.id)) restored += 1; } catch { changedSince += 1; }
    }
    const now = await loadProjectStrict(project.id);
    for (const id of added) {
      // A photo that was worked on since stays.
      const ref = now?.documents.find((item) => item.id === id);
      if (ref && ref.source.kind !== 'snapshot') await useLibraryStore.getState().removeDocumentFromProject(project.id, id, undefined, true);
    }
    const back = await edits?.kept?.undo();
    return { status: 'done' as const, restored: restored + (back?.restored ?? 0), changedSince: changedSince + (back?.changedSince ?? 0), missing: back?.missing ?? 0 };
  };
  return { accepted, added, refused, given: run.given.map(({ refId }) => refId),
    change: settled.length === 0 ? null : { projectId: project.id, createdAt: project.createdAt, field: 'photos',
      changes: settled.map(({ after }) => ({ id: after.id, before: null, after: 'settled' })), kept: { name: COPY.step, undo, redo: () => null, noRedo: COPY.noRedo } } };
}
