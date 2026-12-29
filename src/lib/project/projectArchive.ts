/**
 * Portable one-file project codec (IMP9 pillar 5). A `.gatesproject` file (older
 * ones end in `.gimpshoproj`) is an outer fflate ZIP holding a `manifest.json`
 * plus, per document, either a full-fidelity project file (snapshot sources; its
 * entry name ends in `.gimpshop` in every version) or the original file
 * bytes verbatim (handle sources). It is a separate, local-first transfer
 * format: no account or cloud service is required, and a whole project
 * (culling metadata included) moves between devices as one file within the
 * archive safety limits enforced below. Each document's library thumbnail
 * travels beside it so an import does not render thumbnails again; archives
 * written before thumbnails were carried still open and regenerate them. It is not a strict Cloud-backup
 * superset because unreadable and remote-only documents can be excluded.
 *
 * Archives are written and read one entry at a time (see `projectArchiveZip`),
 * so a project of thousands of photos never needs the whole file in memory.
 *
 * Everything here is pure/CPU-only and reached exclusively via dynamic import so
 * it stays out of the entry chunk. All IndexedDB/DOM contact — loading a
 * snapshot's pixels, re-persisting it, re-granting a handle's permission,
 * decoding original files — is injected via {@link BuildProjectArchiveDeps} /
 * {@link ImportProjectArchiveDeps}, so the round-trip is node-unit-testable with
 * fakes and no canvas.
 *
 * Deliberate exclusions (see the IMP9 design brief):
 *   • `versions[]` — LOCAL-ONLY history-class data; never exported (size + the
 *     AGENTS.md promise that history never leaves the device);
 *   • analytics (`storageBytes`, `openCount`, `lastOpenedAt`, `revisionAtAdd`) —
 *     device-local bookkeeping, re-derived on the destination device;
 *   • placeholder docs — their bytes are not on this device, so they are
 *     excluded and reported in `manifest.excluded`.
 * `rating`/`flag` ARE exported: culling decisions that evaporated on a device
 * move would gut the PM moat. So are product details, product groups, Instructions
 * for Ask, saved decisions, the grid's view and saved looks (`projectArchiveDetails`).
 */

import { strFromU8, strToU8 } from 'fflate';

import { APP_SHORT_NAME } from '@/lib/brand';
import { isRecord } from '@/lib/guards';
import { createId } from '@/model/Layer';
import { PROJECT_COLOR_TAG_SET } from '@/model/projectColorTags';
import { fittingProjectName } from '@/model/projectName';
import type { ReadbackPixels } from '@/engine/Compositor';
import {
  ArchiveLimitError,
  MAX_ARCHIVE_ENTRY_EXPANDED_BYTES,
  resolveArchiveLimits,
  type ArchiveLimits,
} from '@/lib/platform/archiveLimits';
import { DocumentFileRefusal, type DocumentFileRefusalReason } from '@/lib/project/documentFileRefusal';
import { openZipReader, StreamingZipWriter } from '@/lib/project/projectArchiveZip';
import {
  documentDetailsForArchive,
  emptyUnread,
  MAX_ARCHIVE_TIME,
  parseDocumentDetails,
  parseProjectDetails,
  photoHasOwnEdit,
  PROJECT_ARCHIVE_DETAILS_VERSION,
  projectDetailsForArchive,
  remapProductFamily,
  type ProjectArchiveDocumentDetails,
  type ProjectArchiveProjectDetails,
  type ProjectArchiveUnread,
} from '@/lib/project/projectArchiveDetails';
import { archiveRecordOf, remapArchiveRecord } from '@/lib/project/projectArchiveRecord';
import { PROJECT_ARCHIVE_MIME } from '@/lib/project/projectFileKinds';
import { snapshotToSyncArchive, type SyncArchiveSnapshot } from '@/lib/library/syncArchive';
import type { LoadedProjectDocumentSnapshot } from '@/lib/library/projectDocuments';
import type {
  ProjectDocumentSnapshotInput,
  SavedProjectDocumentSnapshot,
} from '@/lib/library/projectDocuments';
import type { IngestSource, IngestSummary } from '@/lib/library/bulkIngest';
import { isBoundedLocalLibraryThumbnail, pixelsToLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { refsWithLibraryThumbnailDataUrls } from '@/lib/library/libraryDb';
import type {
  LibraryDocumentRef,
  LibraryProject,
  ProjectColorTag,
} from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';

const ARCHIVE_FORMAT = 'gimpshop-project';
const ARCHIVE_VERSION = 1;
const MANIFEST_PATH = 'manifest.json';
const ARCHIVE_LABEL = 'project archive';

/**
 * Bounds per-document import work independently from ZIP entry-count limits.
 * Matches the Library's own per-project cap (`MAX_LIBRARY_PROJECT_DOCUMENTS`),
 * so any project the Library holds can be exported whole.
 */
export const MAX_PROJECT_ARCHIVE_DOCUMENTS = 5_000;

const GIB = 1024 * 1024 * 1024;

/**
 * Limits for portable project archives. A full project is one entry per photo,
 * one thumbnail per photo and the manifest. The byte ceilings are far above the
 * shared archive defaults because entries are read one at a time and the
 * browser's own storage is the real bound; they still stop a hostile file from
 * claiming impossible sizes before anything is inflated.
 */
export const PROJECT_ARCHIVE_LIMITS: Readonly<ArchiveLimits> = Object.freeze({
  maxCompressedBytes: 64 * GIB,
  maxEntries: MAX_PROJECT_ARCHIVE_DOCUMENTS * 2 + 1,
  maxEntryExpandedBytes: MAX_ARCHIVE_ENTRY_EXPANDED_BYTES,
  maxTotalExpandedBytes: 64 * GIB,
});

/** The manifest is read whole; 5,000 entries take a few megabytes. */
const MAX_MANIFEST_BYTES = 64 * 1024 * 1024;
/**
 * Read ceiling for a thumbnail entry. The Library's own 48 KB cap is checked
 * after reading; this only stops an absurd entry from being inflated at all.
 */
const MAX_THUMBNAIL_ENTRY_BYTES = 512 * 1024;

/**
 * For a photo record this build cannot read; also read in the copy the backup opens as, so it names the original project.
 * `projectArchiveExcludedReason` knows it by its last sentence: the app's name before it is the one of the day it was written.
 */
const UNREADABLE_PHOTO_REASON = `The version of ${APP_SHORT_NAME} that made this backup can’t read this photo. It is still in the original project.`;
/** Matched by `projectArchiveExcludedReason`, which adds the way out; also shown as they are when the file is imported. */
const UNWRITABLE_DOCUMENT_REASONS = {
  size: 'It is too large for a file that opens again.',
  content: 'It has details a file could not be opened with again.',
} as const satisfies Record<DocumentFileRefusalReason, string>;

class ProjectArchiveDocumentLimitError extends Error {
  constructor(count: number) {
    super(
      `This project archive’s manifest declares ${countNoun(count, 'document')}, above the ${MAX_PROJECT_ARCHIVE_DOCUMENTS.toLocaleString('en-US')}-document limit.`,
    );
    this.name = 'ProjectArchiveDocumentLimitError';
  }
}

/** How a document's bytes are stored inside the archive. */
export type ProjectArchiveSourceKind = 'snapshot' | 'handle';

/** Per-document manifest entry — whitelisted fields only (no analytics, no versions). */
export interface ProjectArchiveDocumentEntry extends ProjectArchiveDocumentDetails {
  id: string;
  title: string;
  width: number;
  height: number;
  layerCount: number;
  addedAt: number;
  /** Star rating (integer 1–5); omitted when unrated. */
  rating?: number;
  /** Cull flag; omitted when unflagged. */
  flag?: 'pick' | 'reject';
  /** True when the photo already had saved edits on the device that made the copy. */
  edited?: boolean;
  sourceKind: ProjectArchiveSourceKind;
  /** ZIP entry path holding this document's bytes. */
  entry: string;
  /** ZIP entry path holding the library thumbnail as a data URL; absent in older archives. */
  thumbnail?: string;
  /** The 16-bit copy on this device could not be read, so this photo was backed up in 8 bits. */
  depthUnreadable?: true;
}

/** A document that could not be included, with a short human-readable reason. */
export interface ProjectArchiveExclusion {
  title: string;
  reason: string;
}

/** The `manifest.json` at the root of a project archive. */
export interface ProjectArchiveManifest {
  format: typeof ARCHIVE_FORMAT;
  version: typeof ARCHIVE_VERSION;
  /** See {@link PROJECT_ARCHIVE_DETAILS_VERSION}; absent in files written before it existed. */
  detailsVersion?: number;
  project: ProjectArchiveProjectDetails & {
    name: string;
    notes?: string;
    colorTag?: ProjectColorTag;
    createdAt: number;
    updatedAt: number;
    /** Some saved looks could not be put in the file. */
    looksLeftOut?: boolean;
  };
  documents: ProjectArchiveDocumentEntry[];
  excluded: ProjectArchiveExclusion[];
}

/** Injected side effects for {@link buildProjectArchive} (keeps the codec DOM-free). */
export interface BuildProjectArchiveDeps {
  /** Rehydrates a snapshot's pixels (wraps `loadProjectDocumentSnapshot`). */
  loadSnapshot: (tileDocumentId: string) => Promise<LoadedProjectDocumentSnapshot | null>;
  /**
   * Resolves a handle-source ref to its original {@link File} AFTER re-granting
   * read permission. Return `null` when permission is denied or the file is
   * gone; the document is then excluded and reported.
   */
  resolveHandleFile: (ref: LibraryDocumentRef) => Promise<File | null>;
  /** Test/host encode seam threaded into the per-document project file writer. */
  encodePixels?: (pixels: ReadbackPixels) => Promise<Uint8Array>;
}

/** Optional archive-writing seams used by tests and constrained callers. */
export interface BuildProjectArchiveOptions {
  /** Limits that the resulting archive must also pass when opened; defaults to {@link PROJECT_ARCHIVE_LIMITS}. */
  limits?: Partial<ArchiveLimits>;
  /**
   * Makes the person's own full backup: adds product details, product groups, the product list and shots, Instructions
   * for Ask, decisions, and these parts kept outside the Library record. Only Back Up Project sets it. Without it the
   * file holds none of them, because a portable file may be handed to someone else.
   */
  fullBackup?: Pick<ProjectArchiveProjectDetails, 'view' | 'looks'> & { readonly looksLeftOut?: boolean };
  /** Called with the photos finished so far, included or left out. */
  onProgress?: (done: number, total: number) => void;
  /** Writes ZIP64 records even when the archive is small, so tests can prove that path. */
  forceZip64?: boolean;
}

/** The archive and manifest produced by one archive build, without a re-parse. */
export interface BuiltProjectArchive {
  /** The finished file; a Blob so a large project need not sit in memory. */
  archive: Blob;
  manifest: ProjectArchiveManifest;
}

type PreparedProjectArchiveEntry =
  | { document: Omit<ProjectArchiveDocumentEntry, 'entry' | 'thumbnail'>; bytes: Uint8Array; fileName?: string }
  | { excluded: ProjectArchiveExclusion };

/** Packages detached documents whose bytes are already in the portable import format. */
export async function buildPreparedProjectArchive(
  project: ProjectArchiveManifest['project'],
  contents: AsyncIterable<PreparedProjectArchiveEntry>,
): Promise<BuiltProjectArchive> {
  const writer = new StreamingZipWriter({ label: ARCHIVE_LABEL, limits: PROJECT_ARCHIVE_LIMITS });
  const documents: ProjectArchiveDocumentEntry[] = [];
  const excluded: ProjectArchiveExclusion[] = [];
  for await (const item of contents) {
    if ('excluded' in item) {
      excluded.push(item.excluded);
      continue;
    }
    assertProjectArchiveDocumentCount(documents.length + 1);
    const { document, bytes, fileName } = item;
    if (!/^[a-z\d_-]+$/iu.test(document.id)) throw new Error('A portable document has an invalid archive id.');
    if (document.sourceKind === 'handle' && !fileName) throw new Error('A portable original must have a filename.');
    const entry = document.sourceKind === 'snapshot'
      ? `documents/${document.id}.gimpshop`
      : `files/${document.id}/${sanitizePathSegment(fileName!)}`;
    writer.add(entry, { bytes }, 1);
    documents.push({ ...document, entry });
  }
  return finishProjectArchive(writer, project, documents, excluded);
}

/** The manifest as it will be read back: opening reads it under its own cap and strict shape, so both are checked before a file exists. */
function checkedProjectArchiveManifest(
  project: ProjectArchiveManifest['project'],
  documents: ProjectArchiveDocumentEntry[],
  excluded: ProjectArchiveExclusion[],
): { manifest: ProjectArchiveManifest; bytes: Uint8Array } {
  const manifest = { format: ARCHIVE_FORMAT, version: ARCHIVE_VERSION, detailsVersion: PROJECT_ARCHIVE_DETAILS_VERSION, project, documents, excluded } satisfies ProjectArchiveManifest;
  const bytes = strToU8(JSON.stringify(manifest));
  // Opening reads the manifest under its own cap and strict shape, so both are checked here before the file exists.
  if (bytes.byteLength > MAX_MANIFEST_BYTES) {
    throw new ArchiveLimitError({ actual: bytes.byteLength, code: 'entry-expanded-limit', entryName: MANIFEST_PATH, label: ARCHIVE_LABEL, limit: MAX_MANIFEST_BYTES });
  }
  parseProjectArchiveManifest(JSON.parse(strFromU8(bytes)));
  return { manifest, bytes };
}

/** A project's own details as a full backup holds them. */
function projectForArchive(project: LibraryProject, fullBackup: BuildProjectArchiveOptions['fullBackup']): ProjectArchiveManifest['project'] {
  return {
    name: project.name,
    ...(project.notes !== undefined ? { notes: project.notes } : {}),
    ...(project.colorTag !== undefined ? { colorTag: project.colorTag } : {}),
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    ...(fullBackup ? projectDetailsForArchive(project, fullBackup) : {}),
    ...(fullBackup?.looksLeftOut ? { looksLeftOut: true } : {}),
  };
}

/** Where a photo's bytes go inside an archive, or beside a manifest that lies in a folder (`safetyCopies/`). */
export function projectArchiveEntryPath(refId: string, sourceKind: ProjectArchiveSourceKind, fileName: string): string {
  return sourceKind === 'snapshot' ? `documents/${refId}.gimpshop` : `files/${refId}/${sanitizePathSegment(fileName)}`;
}

/** The manifest of a full backup whose photos are stored outside a ZIP, checked as strictly as one inside. */
export function fullBackupManifest(
  project: LibraryProject,
  photos: readonly { ref: LibraryDocumentRef; sourceKind: ProjectArchiveSourceKind; entry: string }[],
  excluded: ProjectArchiveExclusion[],
  details: NonNullable<BuildProjectArchiveOptions['fullBackup']>,
): ProjectArchiveManifest {
  assertProjectArchiveDocumentCount(photos.length);
  const documents = photos.map(({ ref, sourceKind, entry }) => ({ ...documentEntry(ref, sourceKind, entry), ...documentDetailsForArchive(ref) }));
  return checkedProjectArchiveManifest(projectForArchive(project, details), documents, excluded).manifest;
}

function finishProjectArchive(
  writer: StreamingZipWriter,
  project: ProjectArchiveManifest['project'],
  documents: ProjectArchiveDocumentEntry[],
  excluded: ProjectArchiveExclusion[],
): BuiltProjectArchive {
  const { manifest, bytes } = checkedProjectArchiveManifest(project, documents, excluded);
  writer.add(MANIFEST_PATH, { bytes, deflate: true });
  return { archive: writer.finish(PROJECT_ARCHIVE_MIME), manifest };
}

/**
 * Packs an entire project into a portable project archive. Each
 * document is exported at full fidelity — snapshot sources as a project file
 * (per-layer pixels, independent of cloud-object limits), handle sources as their
 * original bytes verbatim — and placeholder or unreadable documents are
 * excluded and recorded in `manifest.excluded`. A document read failure, or a
 * document too large for a project file of its own, is an exclusion, but an archive policy limit rejects the entire export: silently
 * dropping a readable document because the project budget is full would produce
 * an incomplete portable project. The returned bytes always meet the supplied
 * parser limits.
 *
 * The exact manifest is returned alongside the bytes. Callers that need to
 * describe a partial export must read it instead of inferring exclusions from
 * the project or parsing/rebuilding the result.
 */
export async function buildProjectArchiveWithManifest(
  project: LibraryProject,
  deps: BuildProjectArchiveDeps,
  options: BuildProjectArchiveOptions = {},
): Promise<BuiltProjectArchive> {
  const documents: ProjectArchiveDocumentEntry[] = [];
  const excluded: ProjectArchiveExclusion[] = [];
  const limits = projectArchiveLimits(options.limits);
  const writer = new StreamingZipWriter({
    label: ARCHIVE_LABEL,
    limits,
    ...(options.forceZip64 ? { forceZip64: true } : {}),
  });

  // Room is always kept for the manifest, and for a document's thumbnail
  // before the document itself is written, so a limit never strands a
  // half-written document.
  // Project reads name stored thumbnails by reference; the archive carries the
  // thumbnails themselves, read a batch at a time so a large project never holds
  // all of them at once.
  const THUMBNAIL_BATCH = 200;
  let thumbnails = new Map<string, string | null>();
  const thumbnailFor = async (index: number): Promise<string | null> => {
    if (index % THUMBNAIL_BATCH === 0) {
      const batch = project.documents.slice(index, index + THUMBNAIL_BATCH);
      // A thumbnail that cannot be read leaves its photo without one; the photo itself is still exported.
      const resolved = await refsWithLibraryThumbnailDataUrls(batch).catch(() => batch.map((ref) => ({ ...ref, thumbnail: null })));
      thumbnails = new Map(resolved.map((ref) => [ref.id, ref.thumbnail]));
    }
    return thumbnails.get(project.documents[index]!.id) ?? null;
  };
  const addDocument = (
    ref: LibraryDocumentRef,
    storedThumbnail: string | null,
    sourceKind: ProjectArchiveSourceKind,
    entry: string,
    bytes: Uint8Array,
    depthUnreadable?: true,
  ) => {
    assertProjectArchiveDocumentCount(documents.length + 1);
    const thumbnail = isBoundedLocalLibraryThumbnail(storedThumbnail) ? strToU8(storedThumbnail) : null;
    const thumbnailEntry = thumbnail ? `thumbnails/${ref.id}.txt` : null;
    writer.add(entry, { bytes }, thumbnail ? 2 : 1);
    if (thumbnail && thumbnailEntry) {
      writer.add(thumbnailEntry, { bytes: thumbnail, deflate: true }, 1);
    }
    documents.push({
      ...documentEntry(ref, sourceKind, entry),
      ...(options.fullBackup ? documentDetailsForArchive(ref) : {}),
      ...(thumbnailEntry ? { thumbnail: thumbnailEntry } : {}),
      ...(depthUnreadable ? { depthUnreadable: true as const } : {}),
    });
  };

  for (const [index, ref] of project.documents.entries()) {
    options.onProgress?.(index, project.documents.length);
    try {
      const storedThumbnail = await thumbnailFor(index);
      if (ref.source.kind === 'snapshot') {
        const snapshot = await deps.loadSnapshot(ref.source.tileDocumentId);

        if (!snapshot) {
          excluded.push({ title: ref.title, reason: 'Its pixels are not on this device.' });
          continue;
        }

        const bytes = await snapshotToSyncArchive(snapshot, {
          // Cloud objects have a separate 50 MiB cap. Portable projects use
          // their own archive limits, checked as the entry is written.
          maxObjectBytes: Number.POSITIVE_INFINITY,
          ...(deps.encodePixels ? { encodePixels: deps.encodePixels } : {}),
        });
        addDocument(ref, storedThumbnail, 'snapshot', `documents/${ref.id}.gimpshop`, bytes, snapshot.depthUnreadable);
      } else if (ref.source.kind === 'handle' || ref.source.kind === 'folder') {
        const file = await deps.resolveHandleFile(ref);

        if (!file) {
          excluded.push({ title: ref.title, reason: 'Its file could not be read (permission denied).' });
          continue;
        }

        const entry = projectArchiveEntryPath(ref.id, 'handle', file.name);
        addDocument(ref, storedThumbnail, 'handle', entry, new Uint8Array(await file.arrayBuffer()));
      } else {
        excluded.push({ title: ref.title, reason: placeholderReason(ref.source.reason) });
      }
    } catch (error) {
      if (error instanceof ArchiveLimitError || error instanceof ProjectArchiveDocumentLimitError) {
        throw error;
      }
      // One photo that cannot be written as a file that opens again must not cost the person the rest of the project:
      // it is named with its own reason. The writer's sentence is about saving an open document, so it is not used here.
      const reason = error instanceof DocumentFileRefusal ? UNWRITABLE_DOCUMENT_REASONS[error.reason] : messageOf(error);
      excluded.push({ title: ref.title, reason });
    }
  }

  for (const photo of project.unreadablePhotos ?? []) {
    excluded.push({ title: photo.title?.slice(0, 256) ?? 'Untitled photo', reason: UNREADABLE_PHOTO_REASON });
  }
  options.onProgress?.(project.documents.length, project.documents.length);
  return finishProjectArchive(writer, projectForArchive(project, options.fullBackup), documents, excluded);
}

/** Whether the project or a photo has something stored that no rule lets into a backup and the person should hear about. */
export function projectRecordFieldsLeftOut(project: LibraryProject): boolean {
  return archiveRecordOf('project', project).leftOut > 0 || project.documents.some(ref => archiveRecordOf('document', ref).leftOut > 0);
}

/** An opened archive: its validated manifest, with entries read one at a time on demand. */
export interface OpenedProjectArchive {
  manifest: ProjectArchiveManifest;
  unread: ProjectArchiveUnread;
  /** Inflates one entry, or `null` when the archive has none by that name. */
  readEntry: (path: string, maxBytes?: number) => Promise<Uint8Array | null>;
}

/**
 * Opens and validates a project archive without inflating its
 * documents. The central directory is checked against the archive limits
 * before anything is inflated, every entry is checked against its declared
 * size and checksum when it is read, and the manifest is validated strictly
 * (unknown-narrowing, no `any`) so a junk or foreign file is rejected with a
 * clear message rather than mis-imported. Archives written by older builds
 * (one fflate ZIP, no thumbnails) open the same way.
 */
export async function openProjectArchive(
  source: Blob,
  limits: Partial<ArchiveLimits> = {},
): Promise<OpenedProjectArchive> {
  const reader = await openZipReader(source, ARCHIVE_LABEL, projectArchiveLimits(limits));
  for (const name of reader.entries.keys()) {
    // A restore writes nothing to disk by name, but a name that climbs out was made for a reader that does.
    if (/^[\\/]|^[a-z]:|(?:^|[\\/])\.\.(?:[\\/]|$)|\0/iu.test(name)) {
      throw new Error('This project archive holds an entry whose name points outside it, so nothing was restored.');
    }
  }
  const manifestBytes = await reader.read(MANIFEST_PATH, MAX_MANIFEST_BYTES);

  if (!manifestBytes) {
    throw new Error('This project archive is missing manifest.json.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(strFromU8(manifestBytes));
  } catch {
    throw new Error('This project archive has a damaged manifest.json.');
  }
  return { ...parseProjectArchiveManifest(parsed), readEntry: reader.read };
}

/** Injected side effects for {@link importProjectArchive} (store + persistence seams). */
export interface ImportProjectArchiveDeps {
  /** Names of projects already in the Library, for ` (2)` de-collision. */
  existingProjectNames: readonly string[];
  /** The new id of each photo of the whole project, when the caller brings only some of them or goes on where it stopped. */
  newIds?: ReadonlyMap<string, string>;
  /** Creates a fresh Local project (mints its own id; sync meta absent) and returns it. */
  createProject: (input: CreateImportedProjectInput) => Promise<LibraryProject>;
  /** Saves the project's details; answers the parts this device could not save. Without it, none of them count as restored. */
  saveDetails?: (projectId: string, details: ProjectArchiveProjectDetails) => Promise<readonly (keyof ProjectArchiveProjectDetails)[]>;
  /** Called with the photos finished so far, added or skipped. */
  onProgress?: (done: number, total: number) => void;
  /** Appends a document ref to a project (shared by the snapshot + bulk-ingest paths). */
  addDocumentToProject: (projectId: string, ref: LibraryDocumentRef) => Promise<void>;
  /** Rehydrates a `.gimpshop` snapshot archive to pixel buffers (wraps `syncArchiveToSnapshot`). */
  archiveToSnapshot: (archiveBytes: Uint8Array) => Promise<SyncArchiveSnapshot>;
  /** Persists a rehydrated snapshot to the durable tile store as a fresh, reclaimable snapshot. */
  saveSnapshot: (input: ProjectDocumentSnapshotInput) => Promise<SavedProjectDocumentSnapshot>;
  /** Reclaims a snapshot saved for a document whose ref could not be added. */
  discardSnapshot?: (saved: SavedProjectDocumentSnapshot) => Promise<void>;
  /**
   * The sentence for the person when `error` means storage (or the project's
   * own capacity) is full, or `null` for an ordinary per-document failure.
   * Defaults to recognizing the browser's quota error.
   */
  storageFullSentence?: (error: unknown) => Promise<string | null>;
  /**
   * Ingests original-file bytes as no-handle sources (wraps
   * `bulkIngest.ingestFilesToProject`). The snapshot path — per-layer fidelity
   * for layered formats — is exactly what the bulk-ingest module already owns.
   */
  ingestFiles: (sources: readonly IngestSource[], projectId: string) => Promise<IngestSummary>;
}

/** Metadata the caller mints a fresh Local project from on import. */
export interface CreateImportedProjectInput {
  name: string;
  notes?: string;
  colorTag?: ProjectColorTag;
}

/** Outcome of an import: the new project id plus per-document tallies. */
export interface ImportProjectArchiveResult {
  projectId: string;
  /** Documents confirmed written to the new project. */
  added: number;
  /** Documents the archive's manifest lists. */
  total: number;
  /** Documents materialized into the new Local project during this import. */
  addedDocuments: ProjectArchiveExclusion[];
  skipped: ProjectArchiveExclusion[];
  /** Why the import stopped early because storage ran out; absent when it did not. */
  storageFull?: string;
  details: RestoredProjectDetails;
}

/** What came back beyond the photos, and what the file held that did not. */
export interface RestoredProjectDetails {
  readonly unread: ProjectArchiveUnread;
  readonly unsaved: readonly (keyof ProjectArchiveProjectDetails)[];
  readonly brief: boolean;
  readonly decisions: number;
  readonly view: boolean;
  readonly looks: number;
  /** Photos that came back with product details, and with a product group. */
  products: number;
  families: number;
  /** The project's product list, and photos that came back with their shot. */
  readonly productSheet: boolean;
  shots: number;
}

/** Skip reason for documents an import never reached because storage ran out. */
export const PROJECT_ARCHIVE_NOT_REACHED_REASON = 'Not imported: the import stopped when storage ran out.';

/**
 * Materializes an opened archive as a fresh Local project. Fresh ids are minted
 * for the project and every document (safe re-import / cross-device), the
 * project name is de-collided with the ` (2)` convention, and each document is
 * re-persisted through the same paths the live app uses: snapshot entries via
 * `syncArchiveToSnapshot` → the snapshot store (the sync engine's download
 * path), original files via bulk ingest. Thumbnails carried in the archive are
 * used as they are. Placeholder/excluded documents from the manifest are
 * reported as skipped. Sequential, one entry in memory at a time; never opens
 * an editor tab.
 *
 * An ordinary per-document failure is skipped and the import continues. When
 * storage runs out the import stops there: every document already written
 * stays, the document that hit the limit keeps no orphaned snapshot, and the
 * rest are reported as not reached.
 */
export async function importProjectArchive(
  opened: OpenedProjectArchive,
  deps: ImportProjectArchiveDeps,
): Promise<ImportProjectArchiveResult> {
  const { manifest } = opened;
  const name = decollideProjectName(manifest.project.name, deps.existingProjectNames);
  const project = await deps.createProject({
    name,
    ...(manifest.project.notes !== undefined ? { notes: manifest.project.notes } : {}),
    ...(manifest.project.colorTag !== undefined ? { colorTag: manifest.project.colorTag } : {}),
  });

  // Minted before any photo is read: a photo's product group can be named after a later photo.
  const newIds = deps.newIds ?? new Map(manifest.documents.map((entry) => [entry.id, createId('library-doc-ref')]));
  const { brief, decisions, view, looks } = manifest.project;
  const record = manifest.project.record && remapArchiveRecord(manifest.project.record, newIds);
  const wanted: ProjectArchiveProjectDetails = {
    ...(brief ? { brief } : {}), ...(decisions ? { decisions } : {}), ...(view ? { view } : {}), ...(looks ? { looks } : {}),
    ...(record ? { record } : {}),
  };
  const parts = Object.keys(wanted) as (keyof ProjectArchiveProjectDetails)[];
  // The photos matter more than any of these, so a failure here is reported and never stops them.
  const unsaved = parts.length > 0 && deps.saveDetails ? await deps.saveDetails(project.id, wanted).catch(() => parts) : parts;
  const details: RestoredProjectDetails = {
    unread: opened.unread,
    unsaved,
    brief: brief !== undefined && !unsaved.includes('brief'),
    decisions: unsaved.includes('decisions') ? 0 : decisions?.length ?? 0,
    view: view !== undefined && !unsaved.includes('view'),
    looks: unsaved.includes('looks') ? 0 : looks?.length ?? 0,
    products: 0,
    families: 0,
    productSheet: record?.productSheet !== undefined && !unsaved.includes('record'),
    shots: 0,
  };

  // Documents excluded at export time can never be materialized; report them.
  const skipped: ProjectArchiveExclusion[] = manifest.excluded.map((entry) => ({ ...entry }));
  const addedDocuments: ProjectArchiveExclusion[] = [];
  const total = manifest.documents.length;
  const storageFullOf = deps.storageFullSentence ?? defaultStorageFullSentence;
  let added = 0;

  for (let index = 0; index < total; index += 1) {
    const entry = manifest.documents[index]!;
    const refId = newIds.get(entry.id)!;
    const { product } = entry;
    const productFamily = entry.productFamily && remapProductFamily(entry.productFamily, newIds);
    const documentRecord = entry.record && remapArchiveRecord(entry.record, newIds);
    const documentDetails: ProjectArchiveDocumentDetails = {
      ...(product ? { product } : {}), ...(productFamily ? { productFamily } : {}), ...(documentRecord ? { record: documentRecord } : {}),
    };
    const countDetails = () => {
      if (product) details.products += 1;
      if (productFamily) details.families += 1;
      if (documentRecord?.shot !== undefined) details.shots += 1;
    };
    let full: string | null = null;
    deps.onProgress?.(index, total);

    try {
      const bytes = await opened.readEntry(entry.entry);

      if (!bytes) {
        skipped.push({ title: entry.title, reason: 'Its bytes are missing from the archive.' });
        continue;
      }

      const thumbnail = await readThumbnail(opened, entry);

      if (entry.sourceKind === 'snapshot') {
        await importSnapshotDocument(entry, refId, documentDetails, bytes, thumbnail, project.id, deps);
        added += 1;
        countDetails();
        addedDocuments.push({
          title: entry.title,
          reason: entry.depthUnreadable
            ? 'Saved in 8 bits, its 16-bit copy cannot be read.'
            : 'Added to the Local project.',
        });
      } else {
        const summary = await deps.ingestFiles(
          [{
            file: new File([toArrayBuffer(bytes)], basePath(entry.entry)),
            refId,
            title: entry.title,
            addedAt: entry.addedAt,
            ...documentDetails,
            ...(thumbnail !== null ? { thumbnail } : {}),
            ...(entry.rating !== undefined ? { rating: entry.rating } : {}),
            ...(entry.flag !== undefined ? { flag: entry.flag } : {}),
          }],
          project.id,
        );
        added += summary.added;
        if (summary.added > 0) {
          countDetails();
          addedDocuments.push({ title: entry.title, reason: 'Added to the Local project.' });
        }
        if (summary.storageFull) {
          full = withoutStoppedPrefix(summary.storageFull);
          skipped.push({ title: entry.title, reason: full });
        } else {
          for (const failure of summary.skipped) {
            skipped.push({ title: failure.name, reason: failure.reason });
          }
        }
      }
    } catch (error) {
      const sentence = await storageFullOf(error);
      if (sentence) {
        full = withoutStoppedPrefix(sentence);
        skipped.push({ title: entry.title, reason: full });
      } else {
        skipped.push({ title: entry.title, reason: messageOf(error) });
      }
    }

    if (full !== null) {
      for (const rest of manifest.documents.slice(index + 1)) {
        skipped.push({ title: rest.title, reason: PROJECT_ARCHIVE_NOT_REACHED_REASON });
      }
      return { projectId: project.id, added, total, addedDocuments, skipped, storageFull: full, details };
    }
  }

  deps.onProgress?.(total, total);
  return { projectId: project.id, added, total, addedDocuments, skipped, details };
}

async function importSnapshotDocument(
  entry: ProjectArchiveDocumentEntry,
  refId: string,
  { record, ...documentDetails }: ProjectArchiveDocumentDetails,
  archiveBytes: Uint8Array,
  thumbnail: string | null,
  projectId: string,
  deps: ImportProjectArchiveDeps,
): Promise<void> {
  const snapshot = await deps.archiveToSnapshot(archiveBytes);
  const saved = await deps.saveSnapshot({
    document: snapshot.document,
    ...(snapshot.savedSelections !== undefined ? { savedSelections: snapshot.savedSelections } : {}),
    composite: snapshot.composite,
    readLayerPixels: (layer) => snapshot.layerPixels.get(layer.id) ?? null,
    ...(snapshot.layerDeepPixels?.size
      ? { readLayerDeepPixels: (layer) => snapshot.layerDeepPixels?.get(layer.id) ?? null }
      : {}),
    readMaskPixels: (layer) => snapshot.maskPixels.get(layer.id) ?? null,
  });

  const ref: LibraryDocumentRef = {
    ...record,
    id: refId,
    title: entry.title,
    width: entry.width,
    height: entry.height,
    layerCount: entry.layerCount,
    thumbnail: thumbnail ?? pixelsToLibraryThumbnail(snapshot.composite),
    source: {
      kind: 'snapshot',
      tileDocumentId: saved.tileDocumentId,
      ...(saved.fidelity !== undefined ? { fidelity: saved.fidelity } : {}),
    },
    addedAt: entry.addedAt,
    revisionAtAdd: snapshot.document.revision,
    storageBytes: saved.estimatedBytes,
    ...documentDetails,
    ...(entry.rating !== undefined ? { rating: entry.rating } : {}),
    ...(entry.flag !== undefined ? { flag: entry.flag } : {}),
    ...(entry.edited ? { edited: true } : {}),
  };

  try {
    await deps.addDocumentToProject(projectId, ref);
  } catch (error) {
    // The ref never landed, so its pixels must not stay behind unreferenced.
    try {
      await deps.discardSnapshot?.(saved);
    } catch {
      // Tile maintenance reclaims an unreferenced snapshot after its grace period.
    }
    throw error;
  }
}

/** The archived thumbnail, or `null` to render one from pixels (older archives, damaged entries). */
async function readThumbnail(opened: OpenedProjectArchive, entry: ProjectArchiveDocumentEntry): Promise<string | null> {
  if (entry.thumbnail === undefined) return null;
  try {
    const bytes = await opened.readEntry(entry.thumbnail, MAX_THUMBNAIL_ENTRY_BYTES);
    const text = bytes ? strFromU8(bytes) : null;
    // Only a thumbnail the Library would store as it is; anything else is rendered again from pixels.
    return isBoundedLocalLibraryThumbnail(text) ? text : null;
  } catch {
    return null;
  }
}

function defaultStorageFullSentence(error: unknown): Promise<string | null> {
  const name = error && typeof error === 'object' ? (error as { name?: unknown }).name : undefined;
  return Promise.resolve(name === 'QuotaExceededError' ? 'This browser has no room left to save more photos.' : null);
}

function withoutStoppedPrefix(sentence: string): string {
  return sentence.replace(/^Stopped\. /u, '');
}

function projectArchiveLimits(overrides: Partial<ArchiveLimits> = {}): ArchiveLimits {
  return resolveArchiveLimits({ ...PROJECT_ARCHIVE_LIMITS, ...overrides });
}

function documentEntry(
  ref: LibraryDocumentRef,
  sourceKind: ProjectArchiveSourceKind,
  entry: string,
): ProjectArchiveDocumentEntry {
  return {
    id: ref.id,
    title: ref.title,
    width: ref.width,
    height: ref.height,
    layerCount: ref.layerCount,
    addedAt: ref.addedAt,
    ...(ref.rating !== undefined ? { rating: ref.rating } : {}),
    ...(ref.flag !== undefined ? { flag: ref.flag } : {}),
    ...(photoHasOwnEdit(ref) ? { edited: true } : {}),
    sourceKind,
    entry,
  };
}

function placeholderReason(reason: 'remote-handle' | 'remote-pending'): string {
  return reason === 'remote-handle'
    ? 'It lives on another device (a file handle that never left its origin).'
    : 'Its cloud copy has not been downloaded to this device yet.';
}

/**
 * De-collides an imported project name against the existing library, appending
 * ` (2)`, ` (3)`… — the same convention `planProjectExport` uses for filenames.
 */
function decollideProjectName(name: string, existing: readonly string[]): string {
  const used = new Set(existing.map((value) => value.toLowerCase()));
  const plain = fittingProjectName(name);

  if (!used.has(plain.toLowerCase())) {
    return plain;
  }

  let suffix = 2;
  let candidate = fittingProjectName(name, ` (${suffix.toString()})`);

  while (used.has(candidate.toLowerCase())) {
    suffix += 1;
    candidate = fittingProjectName(name, ` (${suffix.toString()})`);
  }

  return candidate;
}

/**
 * Collapses path/reserved characters in a stored original filename to one safe segment. Its result must always pass
 * safeArchiveEntryPath, or the archive is written and then cannot be opened: so NUL is replaced too, and leading
 * dots and spaces go together (`"  .."` must not come out as `".."`).
 */
function sanitizePathSegment(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|\u0000]+/g, '_').replace(/^[.\s]+/, '').trim();
  return cleaned.length > 0 ? cleaned : 'file';
}

/** Last path segment of a ZIP entry (the original filename for handle documents). */
function basePath(entry: string): string {
  const segments = entry.split('/');
  const last = segments[segments.length - 1];
  return last && last.length > 0 ? last : 'file';
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function messageOf(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'It could not be read.';
}

// ---------------------------------------------------------------------------
// Strict manifest validation (unknown-narrowing, no `any`).
// ---------------------------------------------------------------------------

/** Reads a manifest strictly, wherever it was stored. */
export function parseProjectArchiveManifest(value: unknown): { manifest: ProjectArchiveManifest; unread: ProjectArchiveUnread } {
  if (!isRecord(value)) {
    throw new Error('This project archive has an invalid manifest.');
  }

  if (value.format !== ARCHIVE_FORMAT || value.version !== ARCHIVE_VERSION) {
    throw new Error('This is not a supported project archive.');
  }

  if (!isRecord(value.project)) {
    throw new Error('This project archive’s manifest is missing its project record.');
  }

  const project = value.project;
  const unread = emptyUnread(value.detailsVersion);

  const manifest: ProjectArchiveManifest = {
    format: ARCHIVE_FORMAT,
    version: ARCHIVE_VERSION,
    ...(typeof value.detailsVersion === 'number' ? { detailsVersion: value.detailsVersion } : {}),
    project: {
      name: titleText(project.name, 'project.name'),
      ...(typeof project.notes === 'string' ? { notes: project.notes } : {}),
      ...(isColorTag(project.colorTag) ? { colorTag: project.colorTag } : {}),
      createdAt: finiteNumber(project.createdAt, 'project.createdAt'),
      updatedAt: finiteNumber(project.updatedAt, 'project.updatedAt'),
      ...parseProjectDetails(project, unread),
    },
    documents: parseDocuments(value.documents, unread),
    // Every row is listed on screen, and a manifest has room for millions of them.
    excluded: parseArray(value.excluded, 'excluded').slice(0, MAX_PROJECT_ARCHIVE_DOCUMENTS).map(parseExclusion),
  };
  return { manifest, unread };
}

function parseDocuments(value: unknown, unread: ProjectArchiveUnread): ProjectArchiveDocumentEntry[] {
  const documents = parseArray(value, 'documents');
  assertProjectArchiveDocumentCount(documents.length);

  const parsed = documents.map((document) => parseDocumentEntry(document, unread));
  const ids = new Set<string>();
  const entries = new Set<string>();

  for (const document of parsed) {
    if (ids.has(document.id)) {
      throw new Error(`This project archive’s manifest contains duplicate document id "${document.id}".`);
    }

    if (entries.has(document.entry)) {
      throw new Error(`This project archive’s manifest contains duplicate document entry path "${document.entry}".`);
    }

    ids.add(document.id);
    entries.add(document.entry);
  }

  return parsed;
}

function assertProjectArchiveDocumentCount(count: number): void {
  if (count > MAX_PROJECT_ARCHIVE_DOCUMENTS) {
    throw new ProjectArchiveDocumentLimitError(count);
  }
}

function parseDocumentEntry(value: unknown, unread: ProjectArchiveUnread): ProjectArchiveDocumentEntry {
  if (!isRecord(value)) {
    throw new Error('This project archive’s manifest has an invalid document entry.');
  }

  const sourceKind = value.sourceKind;

  if (sourceKind !== 'snapshot' && sourceKind !== 'handle') {
    throw new Error('This project archive’s manifest has an unknown document source kind.');
  }
  if ((value.rating !== undefined && !isRating(value.rating))
    || (value.flag !== undefined && value.flag !== 'pick' && value.flag !== 'reject')) unread.marks += 1;

  return {
    id: requiredString(value.id, 'document.id'),
    title: titleText(value.title, 'document.title'),
    width: finiteNumber(value.width, 'document.width'),
    height: finiteNumber(value.height, 'document.height'),
    layerCount: finiteNumber(value.layerCount, 'document.layerCount'),
    addedAt: archiveTime(value.addedAt, 'document.addedAt'),
    ...(isRating(value.rating) ? { rating: value.rating } : {}),
    ...(value.flag === 'pick' || value.flag === 'reject' ? { flag: value.flag } : {}),
    ...(value.edited === true ? { edited: true } : {}),
    ...parseDocumentDetails(value, unread),
    sourceKind,
    entry: safeArchiveEntryPath(requiredString(value.entry, 'document.entry'), 'document.entry'),
    ...(typeof value.thumbnail === 'string' && value.thumbnail.length > 0
      ? { thumbnail: safeArchiveEntryPath(value.thumbnail, 'document.thumbnail') }
      : {}),
    ...(value.depthUnreadable === true ? { depthUnreadable: true as const } : {}),
  };
}

function safeArchiveEntryPath(value: string, label: string): string {
  // Only NUL is refused among control characters: sanitizePathSegment keeps other control characters in a handle
  // file's name, so archives this app already wrote can hold a tab in an entry name.
  if (value.startsWith('/') || value.includes('\\') || value.includes('\u0000')) {
    throw new Error(`This project archive’s manifest field "${label}" contains an unsafe archive path.`);
  }
  const segments = value.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new Error(`This project archive’s manifest field "${label}" contains an unsafe archive path.`);
  }
  return value;
}

function parseExclusion(value: unknown): ProjectArchiveExclusion {
  if (!isRecord(value)) {
    throw new Error('This project archive’s manifest has an invalid exclusion entry.');
  }

  return {
    title: titleText(value.title, 'exclusion.title'),
    reason: typeof value.reason === 'string' ? value.reason : '',
  };
}

function parseArray(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new Error(`This project archive’s manifest field "${label}" must be an array.`);
  }

  return value;
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`This project archive’s manifest field "${label}" must be a non-empty string.`);
  }

  return value;
}

/** A project or photo may have an empty name; the archive that carries one still opens. */
function titleText(value: unknown, label: string): string {
  return value === '' ? 'Untitled' : requiredString(value, label);
}

function finiteNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`This project archive’s manifest field "${label}" must be a finite number.`);
  }

  return value;
}

function archiveTime(value: unknown, label: string): number {
  const time = finiteNumber(value, label);
  if (Math.abs(time) > MAX_ARCHIVE_TIME) throw new Error(`This project archive’s manifest field "${label}" is not a date.`);
  return time;
}

function isRating(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5;
}

function isColorTag(value: unknown): value is ProjectColorTag {
  return typeof value === 'string' && PROJECT_COLOR_TAG_SET.has(value as ProjectColorTag);
}
