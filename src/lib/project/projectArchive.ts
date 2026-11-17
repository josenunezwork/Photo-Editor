/**
 * Portable one-file project codec (IMP9 pillar 5). A `.gimpshoproj` file is an
 * outer fflate ZIP holding a `manifest.json` plus, per document, either a
 * full-fidelity `.gimpshop` archive (snapshot sources) or the original file
 * bytes verbatim (handle sources). It is a separate, local-first transfer
 * format: no account or cloud service is required, and a whole project
 * (culling metadata included) moves between devices as one file within the
 * archive safety limits enforced below. It is not a strict Cloud-backup
 * superset because unreadable and remote-only documents can be excluded.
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
 * move would gut the PM moat.
 */

import { strFromU8, strToU8, zipSync } from 'fflate';

import { isRecord } from '@/lib/guards';
import { createId } from '@/model/Layer';
import { PROJECT_COLOR_TAG_SET } from '@/model/projectColorTags';
import type { ReadbackPixels } from '@/engine/Compositor';
import {
  ArchiveLimitError,
  assertArchiveCompressedSize,
  DEFAULT_ARCHIVE_LIMITS,
  limitedUnzipSync,
  resolveArchiveLimits,
  type ArchiveLimits,
} from '@/lib/platform/archiveLimits';
import { snapshotToSyncArchive, type SyncArchiveSnapshot } from '@/lib/library/syncArchive';
import type { LoadedProjectDocumentSnapshot } from '@/lib/library/projectDocuments';
import type {
  ProjectDocumentSnapshotInput,
  SavedProjectDocumentSnapshot,
} from '@/lib/library/projectDocuments';
import type { IngestSource, IngestSummary } from '@/lib/library/bulkIngest';
import { pixelsToLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type {
  LibraryDocumentRef,
  LibraryProject,
  ProjectColorTag,
} from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';

const ARCHIVE_FORMAT = 'gimpshop-project';
const ARCHIVE_VERSION = 1;
const MANIFEST_PATH = 'manifest.json';
const ARCHIVE_LABEL = '.gimpshoproj archive';
const PROJECT_ARCHIVE_EXTENSION = '.gimpshoproj';
const PROJECT_ARCHIVE_MIME = 'application/x-gimpshop-project';

/** Bounds per-document import work independently from ZIP entry-count limits. */
export const MAX_PROJECT_ARCHIVE_DOCUMENTS = 512;

class ProjectArchiveDocumentLimitError extends Error {
  constructor(count: number) {
    super(
      `This .gimpshoproj manifest declares ${countNoun(count, 'document')}, above the ${MAX_PROJECT_ARCHIVE_DOCUMENTS.toString()}-document limit.`,
    );
    this.name = 'ProjectArchiveDocumentLimitError';
  }
}

/** How a document's bytes are stored inside the archive. */
export type ProjectArchiveSourceKind = 'snapshot' | 'handle';

/** Per-document manifest entry — whitelisted fields only (no analytics, no versions). */
export interface ProjectArchiveDocumentEntry {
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
  sourceKind: ProjectArchiveSourceKind;
  /** ZIP entry path holding this document's bytes. */
  entry: string;
}

/** A document that could not be included, with a short human-readable reason. */
export interface ProjectArchiveExclusion {
  title: string;
  reason: string;
}

/** The `manifest.json` at the root of a `.gimpshoproj` archive. */
export interface ProjectArchiveManifest {
  format: typeof ARCHIVE_FORMAT;
  version: typeof ARCHIVE_VERSION;
  project: {
    name: string;
    notes?: string;
    colorTag?: ProjectColorTag;
    createdAt: number;
    updatedAt: number;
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
  /** Test/host encode seam threaded into the per-document `.gimpshop` writer. */
  encodePixels?: (pixels: ReadbackPixels) => Promise<Uint8Array>;
}

/** Optional archive-writing seams used by tests and constrained callers. */
export interface BuildProjectArchiveOptions {
  /** Limits that the resulting archive must also pass when parsed. */
  limits?: Partial<ArchiveLimits>;
  /** ZIP implementation seam; production uses fflate's synchronous encoder. */
  zip?: (files: Record<string, Uint8Array>) => Uint8Array;
}

/** The bytes and manifest produced by one archive build, without a re-parse. */
export interface BuiltProjectArchive {
  bytes: Uint8Array;
  manifest: ProjectArchiveManifest;
}

/**
 * Packs an entire project into a portable `.gimpshoproj` byte array. Each
 * document is exported at full fidelity — snapshot sources as a `.gimpshop`
 * archive (per-layer pixels, independent of cloud-object limits), handle sources as their
 * original bytes verbatim — and placeholder or unreadable documents are
 * excluded and recorded in `manifest.excluded`. A document read failure remains
 * an exclusion, but an archive policy limit rejects the entire export: silently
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
  const files: Record<string, Uint8Array> = {};
  const documents: ProjectArchiveDocumentEntry[] = [];
  const excluded: ProjectArchiveExclusion[] = [];
  const limits = resolveArchiveLimits(options.limits);
  let expandedBytes = 0;

  const addFile = (entry: string, bytes: Uint8Array, reserveManifest: boolean): void => {
    const entryCount = Object.keys(files).length + 1 + (reserveManifest ? 1 : 0);

    if (entryCount > limits.maxEntries) {
      throw new ArchiveLimitError({
        actual: entryCount,
        code: 'entry-count-limit',
        label: ARCHIVE_LABEL,
        limit: limits.maxEntries,
      });
    }

    if (bytes.byteLength > limits.maxEntryExpandedBytes) {
      throw new ArchiveLimitError({
        actual: bytes.byteLength,
        code: 'entry-expanded-limit',
        entryName: entry,
        label: ARCHIVE_LABEL,
        limit: limits.maxEntryExpandedBytes,
      });
    }

    const nextExpandedBytes = expandedBytes + bytes.byteLength;
    if (nextExpandedBytes > limits.maxTotalExpandedBytes) {
      throw new ArchiveLimitError({
        actual: nextExpandedBytes,
        code: 'total-expanded-limit',
        entryName: entry,
        label: ARCHIVE_LABEL,
        limit: limits.maxTotalExpandedBytes,
      });
    }

    files[entry] = bytes;
    expandedBytes = nextExpandedBytes;
  };

  for (const ref of project.documents) {
    try {
      if (ref.source.kind === 'snapshot') {
        const snapshot = await deps.loadSnapshot(ref.source.tileDocumentId);

        if (!snapshot) {
          excluded.push({ title: ref.title, reason: 'Its pixels are not on this device.' });
          continue;
        }

        const entry = `documents/${ref.id}.gimpshop`;
        const bytes = await snapshotToSyncArchive(snapshot, {
          // Cloud objects have a separate 50 MiB cap. Portable projects use
          // their own archive limits, checked immediately below.
          maxObjectBytes: Number.POSITIVE_INFINITY,
          ...(deps.encodePixels ? { encodePixels: deps.encodePixels } : {}),
        });
        addFile(entry, bytes, true);
        assertProjectArchiveDocumentCount(documents.length + 1);
        documents.push(documentEntry(ref, 'snapshot', entry));
      } else if (ref.source.kind === 'handle') {
        const file = await deps.resolveHandleFile(ref);

        if (!file) {
          excluded.push({ title: ref.title, reason: 'Its file could not be read (permission denied).' });
          continue;
        }

        const entry = `files/${ref.id}/${sanitizePathSegment(file.name)}`;
        addFile(entry, new Uint8Array(await file.arrayBuffer()), true);
        assertProjectArchiveDocumentCount(documents.length + 1);
        documents.push(documentEntry(ref, 'handle', entry));
      } else {
        excluded.push({ title: ref.title, reason: placeholderReason(ref.source.reason) });
      }
    } catch (error) {
      if (error instanceof ArchiveLimitError || error instanceof ProjectArchiveDocumentLimitError) {
        throw error;
      }
      excluded.push({ title: ref.title, reason: messageOf(error) });
    }
  }

  const manifest: ProjectArchiveManifest = {
    format: ARCHIVE_FORMAT,
    version: ARCHIVE_VERSION,
    project: {
      name: project.name,
      ...(project.notes !== undefined ? { notes: project.notes } : {}),
      ...(project.colorTag !== undefined ? { colorTag: project.colorTag } : {}),
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
    },
    documents,
    excluded,
  };

  addFile(MANIFEST_PATH, strToU8(JSON.stringify(manifest, null, 2)), false);
  const archive = (options.zip ?? ((entries) => zipSync(entries, { level: 6 })))(files);
  assertArchiveCompressedSize(archive.byteLength, ARCHIVE_LABEL, limits);
  return { bytes: archive, manifest };
}

/** A parsed archive: its validated manifest plus every inflated ZIP entry. */
export interface ParsedProjectArchive {
  manifest: ProjectArchiveManifest;
  files: Record<string, Uint8Array>;
}

/**
 * Inflates and validates a `.gimpshoproj` archive. The existing archive-bomb
 * guards ({@link limitedUnzipSync}) bound every allocation; the manifest is then
 * validated strictly (unknown-narrowing, no `any`) so a junk or foreign file is
 * rejected with a clear message rather than mis-imported.
 */
export function parseProjectArchive(
  bytes: Uint8Array,
  limits: Partial<ArchiveLimits> = DEFAULT_ARCHIVE_LIMITS,
): ParsedProjectArchive {
  const files = limitedUnzipSync(bytes, ARCHIVE_LABEL, limits);
  const manifestBytes = files[MANIFEST_PATH];

  if (!manifestBytes) {
    throw new Error('This .gimpshoproj file is missing manifest.json.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(strFromU8(manifestBytes));
  } catch {
    throw new Error('This .gimpshoproj file has a damaged manifest.json.');
  }
  const manifest = parseManifest(parsed);
  return { manifest, files };
}

/** Injected side effects for {@link importProjectArchive} (store + persistence seams). */
export interface ImportProjectArchiveDeps {
  /** Names of projects already in the Library, for ` (2)` de-collision. */
  existingProjectNames: readonly string[];
  /** Creates a fresh Local project (mints its own id; sync meta absent) and returns it. */
  createProject: (input: CreateImportedProjectInput) => Promise<LibraryProject>;
  /** Appends a document ref to a project (shared by the snapshot + bulk-ingest paths). */
  addDocumentToProject: (projectId: string, ref: LibraryDocumentRef) => Promise<void>;
  /** Rehydrates a `.gimpshop` snapshot archive to pixel buffers (wraps `syncArchiveToSnapshot`). */
  archiveToSnapshot: (archiveBytes: Uint8Array) => Promise<SyncArchiveSnapshot>;
  /** Persists a rehydrated snapshot to the durable tile store (wraps `saveProjectDocumentSnapshotDetailed`). */
  saveSnapshot: (input: ProjectDocumentSnapshotInput) => Promise<SavedProjectDocumentSnapshot>;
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
  added: number;
  /** Documents materialized into the new Local project during this import. */
  addedDocuments: ProjectArchiveExclusion[];
  skipped: ProjectArchiveExclusion[];
}

/**
 * Materializes a parsed archive as a fresh Local project. Fresh ids are minted
 * for the project and every document (safe re-import / cross-device), the
 * project name is de-collided with the ` (2)` convention, and each document is
 * re-persisted through the same paths the live app uses: snapshot entries via
 * `syncArchiveToSnapshot` → `saveProjectDocumentSnapshotDetailed` (the sync
 * engine's download path), original files via bulk ingest. Placeholder/excluded
 * documents from the manifest are reported as skipped. Sequential, per-doc
 * try/catch; never opens an editor tab.
 */
export async function importProjectArchive(
  parsed: ParsedProjectArchive,
  deps: ImportProjectArchiveDeps,
): Promise<ImportProjectArchiveResult> {
  const { manifest, files } = parsed;
  const name = decollideProjectName(manifest.project.name, deps.existingProjectNames);
  const project = await deps.createProject({
    name,
    ...(manifest.project.notes !== undefined ? { notes: manifest.project.notes } : {}),
    ...(manifest.project.colorTag !== undefined ? { colorTag: manifest.project.colorTag } : {}),
  });

  // Documents excluded at export time can never be materialized; report them.
  const skipped: ProjectArchiveExclusion[] = manifest.excluded.map((entry) => ({ ...entry }));
  const addedDocuments: ProjectArchiveExclusion[] = [];
  let added = 0;

  for (const entry of manifest.documents) {
    try {
      const bytes = files[entry.entry];

      if (!bytes) {
        skipped.push({ title: entry.title, reason: 'Its bytes are missing from the archive.' });
        continue;
      }

      if (entry.sourceKind === 'snapshot') {
        await importSnapshotDocument(entry, bytes, project.id, deps);
        added += 1;
        addedDocuments.push({ title: entry.title, reason: 'Added to the Local project.' });
      } else {
        const summary = await deps.ingestFiles(
          [{
            file: new File([toArrayBuffer(bytes)], basePath(entry.entry)),
            title: entry.title,
            addedAt: entry.addedAt,
            ...(entry.rating !== undefined ? { rating: entry.rating } : {}),
            ...(entry.flag !== undefined ? { flag: entry.flag } : {}),
          }],
          project.id,
        );
        added += summary.added;
        if (summary.added > 0) {
          addedDocuments.push({ title: entry.title, reason: 'Added to the Local project.' });
        }
        for (const failure of summary.skipped) {
          skipped.push({ title: failure.name, reason: failure.reason });
        }
      }
    } catch (error) {
      skipped.push({ title: entry.title, reason: messageOf(error) });
    }
  }

  return { projectId: project.id, added, addedDocuments, skipped };
}

/** `.gimpshoproj` sniff, mirroring `isGimpshopProjectFile` (gimpshop.ts). */
export function isProjectArchiveFile(file: File): boolean {
  return file.name.toLowerCase().endsWith(PROJECT_ARCHIVE_EXTENSION) || file.type === PROJECT_ARCHIVE_MIME;
}

async function importSnapshotDocument(
  entry: ProjectArchiveDocumentEntry,
  archiveBytes: Uint8Array,
  projectId: string,
  deps: ImportProjectArchiveDeps,
): Promise<void> {
  const snapshot = await deps.archiveToSnapshot(archiveBytes);
  const saved = await deps.saveSnapshot({
    document: snapshot.document,
    composite: snapshot.composite,
    readLayerPixels: (layer) => snapshot.layerPixels.get(layer.id) ?? null,
    readMaskPixels: (layer) => snapshot.maskPixels.get(layer.id) ?? null,
  });

  const ref: LibraryDocumentRef = {
    id: createId('library-doc-ref'),
    title: entry.title,
    width: entry.width,
    height: entry.height,
    layerCount: entry.layerCount,
    thumbnail: pixelsToLibraryThumbnail(snapshot.composite),
    source: {
      kind: 'snapshot',
      tileDocumentId: saved.tileDocumentId,
      ...(saved.fidelity !== undefined ? { fidelity: saved.fidelity } : {}),
    },
    addedAt: entry.addedAt,
    revisionAtAdd: snapshot.document.revision,
    storageBytes: saved.estimatedBytes,
    ...(entry.rating !== undefined ? { rating: entry.rating } : {}),
    ...(entry.flag !== undefined ? { flag: entry.flag } : {}),
  };

  await deps.addDocumentToProject(projectId, ref);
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

  if (!used.has(name.toLowerCase())) {
    return name;
  }

  let suffix = 2;
  let candidate = `${name} (${suffix.toString()})`;

  while (used.has(candidate.toLowerCase())) {
    suffix += 1;
    candidate = `${name} (${suffix.toString()})`;
  }

  return candidate;
}

/** Collapses path/reserved characters in a stored original filename to one safe segment. */
function sanitizePathSegment(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|]+/g, '_').replace(/^\.+/, '').trim();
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

function parseManifest(value: unknown): ProjectArchiveManifest {
  if (!isRecord(value)) {
    throw new Error('This .gimpshoproj file has an invalid manifest.');
  }

  if (value.format !== ARCHIVE_FORMAT || value.version !== ARCHIVE_VERSION) {
    throw new Error('This is not a supported .gimpshoproj project archive.');
  }

  if (!isRecord(value.project)) {
    throw new Error('This .gimpshoproj manifest is missing its project record.');
  }

  const project = value.project;

  return {
    format: ARCHIVE_FORMAT,
    version: ARCHIVE_VERSION,
    project: {
      name: requiredString(project.name, 'project.name'),
      ...(typeof project.notes === 'string' ? { notes: project.notes } : {}),
      ...(isColorTag(project.colorTag) ? { colorTag: project.colorTag } : {}),
      createdAt: finiteNumber(project.createdAt, 'project.createdAt'),
      updatedAt: finiteNumber(project.updatedAt, 'project.updatedAt'),
    },
    documents: parseDocuments(value.documents),
    excluded: parseArray(value.excluded, 'excluded').map(parseExclusion),
  };
}

function parseDocuments(value: unknown): ProjectArchiveDocumentEntry[] {
  const documents = parseArray(value, 'documents');
  assertProjectArchiveDocumentCount(documents.length);

  const parsed = documents.map(parseDocumentEntry);
  const ids = new Set<string>();
  const entries = new Set<string>();

  for (const document of parsed) {
    if (ids.has(document.id)) {
      throw new Error(`This .gimpshoproj manifest contains duplicate document id "${document.id}".`);
    }

    if (entries.has(document.entry)) {
      throw new Error(`This .gimpshoproj manifest contains duplicate document entry path "${document.entry}".`);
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

function parseDocumentEntry(value: unknown): ProjectArchiveDocumentEntry {
  if (!isRecord(value)) {
    throw new Error('This .gimpshoproj manifest has an invalid document entry.');
  }

  const sourceKind = value.sourceKind;

  if (sourceKind !== 'snapshot' && sourceKind !== 'handle') {
    throw new Error('This .gimpshoproj manifest has an unknown document source kind.');
  }

  return {
    id: requiredString(value.id, 'document.id'),
    title: requiredString(value.title, 'document.title'),
    width: finiteNumber(value.width, 'document.width'),
    height: finiteNumber(value.height, 'document.height'),
    layerCount: finiteNumber(value.layerCount, 'document.layerCount'),
    addedAt: finiteNumber(value.addedAt, 'document.addedAt'),
    ...(isRating(value.rating) ? { rating: value.rating } : {}),
    ...(value.flag === 'pick' || value.flag === 'reject' ? { flag: value.flag } : {}),
    sourceKind,
    entry: requiredString(value.entry, 'document.entry'),
  };
}

function parseExclusion(value: unknown): ProjectArchiveExclusion {
  if (!isRecord(value)) {
    throw new Error('This .gimpshoproj manifest has an invalid exclusion entry.');
  }

  return {
    title: requiredString(value.title, 'exclusion.title'),
    reason: typeof value.reason === 'string' ? value.reason : '',
  };
}

function parseArray(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new Error(`This .gimpshoproj manifest field "${label}" must be an array.`);
  }

  return value;
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`This .gimpshoproj manifest field "${label}" must be a non-empty string.`);
  }

  return value;
}

function finiteNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`This .gimpshoproj manifest field "${label}" must be a finite number.`);
  }

  return value;
}

function isRating(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5;
}

function isColorTag(value: unknown): value is ProjectColorTag {
  return typeof value === 'string' && PROJECT_COLOR_TAG_SET.has(value as ProjectColorTag);
}
