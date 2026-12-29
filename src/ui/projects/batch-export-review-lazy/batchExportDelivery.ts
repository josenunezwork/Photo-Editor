import { createStoredZip } from '@/lib/export/storedZip';
import { saveToDownloads } from '@/lib/export/saveToDownloads';
import { sha256Blob } from '@/lib/automation/core/digest';
import type { FolderReceipts } from '@/lib/library/exportReceipts';
import { FOLDER_EXPORT_LOCK, FolderConflictWriteError, folderNameKey, isValidFolderFileName, writeFolderFile } from '@/lib/export/folderConflictWriter';
import { batchExportPrepareWindow } from '@/lib/export/exportEncodePool';
import { batchExportBaseName, reserveExportFileName, type BatchExportPlanEntry, type ProjectExportDeps, type ProjectExportFence, type ProjectExportWriter } from '@/lib/library/batchExport';
import {
  BATCH_EXPORT_LIST_FILE_NAME,
  batchExportConflictPolicy,
  type BatchExportConflictPolicy,
  altTextTemplateNeedsLook,
  parseAltTextTemplate,
  renderBatchExportAltText,
  resolveBatchExportLongEdgePx,
  serializeBatchExportListCsv,
  type BatchExportDestination,
  type BatchExportListRow,
  type BatchExportSettings,
} from '@/lib/library/batchExportSettings';
import { isAsDelivered, loadProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import type { KnownOriginals } from '@/lib/library/knownOriginals';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { BATCH_EXPORT_FAILURE_COPY, BatchExportRefusal, PROJECT_EXPORT_DELIVERY_COPY as DELIVERY_COPY } from '@/lib/library/batchExportCopy';
import { setExportWrittenNameResolver } from '@/lib/library/exportRecord/exportTee';
import { STORAGE_FULL_OPERATION, storageFullErrorFor } from '@/lib/platform/storageFullCopy';
import { projectExportFailureMessage } from '@/ui/projects/projectDocumentBatch';
import {
  type ProjectBatchExportOutcome,
  type ProjectExportRecordHold,
  type ProjectExportReservation,
  type SettledProjectExport,
} from '@/ui/projects/useProjectBatchExportWorkflow';
import { createProjectExportRecordHold, recordAggregatePresetExport, recordDroppedArchiveReceipt } from '@/ui/projects/projectBatchExportRecords';

import { BATCH_EXPORT_AUDIT_FILE_NAME, buildExportAuditCsv, type BatchExportAuditContext } from './batchExportAudit';
import { findEarlierExportFilesNotWritten, REPLACE_EVIDENCE, replaceCheck, type ReplaceEvidenceSource } from './replaceOwnExports';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { exportConfiguredProjectPhotoDetailed } from './convertBatchExportFile';
import { exportsKeptPicturesExactly, openKeptMethodPictures } from './keptMethodPictures';
import { MIN_PRESET_BATCH, mergePresetOutcomes, presetRunPhotoIds, runPresetSequence, type PresetExportRun } from './exportPresetBatch';

const ZIP_STAGING_DIRECTORY = 'batch-export-zips';
const ZIP_STAGING_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const nameKey = folderNameKey;

function folderWriteRefusal(error: FolderConflictWriteError): string {
  switch (error.code) {
    case 'invalid-name': return COPY.folderInvalidName(error.fileName);
    case 'target-is-directory': return COPY.folderTargetIsFolder(error.fileName);
    case 'write-unavailable': return COPY.folderWriteUnavailable;
  }
}

function folderDomRefusal(error: unknown): BatchExportRefusal | null {
  if (!(error instanceof DOMException)) return null;
  if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
    return new BatchExportRefusal(BATCH_EXPORT_FAILURE_COPY.folderPermissionDenied, { cause: error, fatalDestination: true });
  }
  if (error.name === 'NotFoundError') {
    return new BatchExportRefusal(BATCH_EXPORT_FAILURE_COPY.folderNotFound, { cause: error, fatalDestination: true });
  }
  return null;
}

function zipKnownRefusal(error: unknown): BatchExportRefusal | null {
  if (error instanceof BatchExportRefusal) return error;
  if (error instanceof Error && (error.message === COPY.zipWriteFailed || error.message === COPY.zipFileNameTooLong)) {
    return new BatchExportRefusal(error.message, { cause: error });
  }
  return null;
}

export interface BatchExportDeliveryOptions {
  readonly plannedNames?: readonly string[];
  /** Folder destinations only; absent means 'keep-both'. */
  readonly conflictPolicy?: BatchExportConflictPolicy;
  /** Files without a receipt the person agreed to replace, by planned path; and what this folder's path starts with there. */
  readonly agreed?: ReadonlyMap<string, string>;
  readonly agreedPrefix?: string;
  /** Under "Replace it": a file that was not the app's own stayed, and the new one went beside it. */
  readonly onFileStayed?: (path: string) => void;
  readonly evidence?: ReplaceEvidenceSource;
  readonly onFileWritten?: (plannedName: string, actualName: string, file?: File) => void;
  readonly buildManifest?: () => File | null;
  readonly buildManifests?: () => File[];
  readonly manifestNames?: readonly string[];
}

function resolveManifests(options?: BatchExportDeliveryOptions): File[] {
  if (options?.buildManifests) return options.buildManifests();
  const manifest = options?.buildManifest?.();
  return manifest ? [manifest] : [];
}

const sessionDownloadedNames = new Set<string>();

export function resetSessionDownloadedNamesForTests(): void {
  sessionDownloadedNames.clear();
}

function reserveUniqueName(
  requestedName: string,
  seenNames: Set<string>,
  reservedNames?: ReadonlySet<string>,
): string {
  const dot = requestedName.lastIndexOf('.');
  return reserveExportFileName(
    dot >= 0 ? requestedName.slice(0, dot) : requestedName,
    dot >= 0 ? requestedName.slice(dot) : '',
    seenNames,
    reservedNames,
  );
}

export interface DownloadsDeliverer {
  readonly download: (file: File, fileName: string) => void | Promise<void>;
  readonly finish: () => Promise<void>;
}

/**
 * De-collides filenames across individual browser downloads before handing them
 * over so the browser does not silently suffix duplicates behind the CSV manifest's back.
 */
export function createDownloadsDeliverer(
  downloadFn: (blob: Blob, fileName: string) => void | Promise<void>,
  options?: BatchExportDeliveryOptions & {
    readonly seenNames?: Set<string>;
  },
): DownloadsDeliverer {
  const seen = options?.seenNames ?? sessionDownloadedNames;
  const reserved = new Set((options?.plannedNames ?? []).map((name) => nameKey(name)));
  const manifestNames = options?.manifestNames ?? (options?.buildManifests
    ? [BATCH_EXPORT_LIST_FILE_NAME, BATCH_EXPORT_AUDIT_FILE_NAME]
    : options?.buildManifest ? [BATCH_EXPORT_LIST_FILE_NAME] : []);
  manifestNames.forEach(name => reserved.add(nameKey(name)));
  return {
    async download(file, fileName) {
      const actualName = reserveUniqueName(fileName, seen, reserved);
      const namedFile =
        file.name === actualName
          ? file
          : new File([file], actualName, { type: file.type, lastModified: file.lastModified });
      await downloadFn(namedFile, actualName);
      options?.onFileWritten?.(fileName, actualName, file);
    },
    async finish() {
      for (const manifest of resolveManifests(options)) {
        const actualManifestName = reserveUniqueName(manifest.name, seen);
        const namedManifest =
          manifest.name === actualManifestName
            ? manifest
            : new File([manifest], actualManifestName, { type: manifest.type });
        await downloadFn(namedManifest, actualManifestName);
      }
    },
  };
}

/** A planned name `folder/name` from a subfolder pattern, split; a plain name has folder ''. */
export function splitBatchExportPath(plannedName: string): { readonly folder: string; readonly name: string } {
  const slash = plannedName.lastIndexOf('/');
  return slash < 0 ? { folder: '', name: plannedName } : { folder: plannedName.slice(0, slash), name: plannedName.slice(slash + 1) };
}

interface FolderTarget {
  readonly directory: FileSystemDirectoryHandle;
  readonly receipts: FolderReceipts;
  readonly names: Set<string>;
  readonly plannedNames: ReadonlySet<string>;
}

async function existingNames(directory: FileSystemDirectoryHandle): Promise<Set<string>> {
  const names = new Set<string>();
  for await (const name of directory.keys()) names.add(nameKey(name));
  return names;
}

/**
 * Writes into the chosen folder. A planned name `folder/name` (a subfolder pattern) goes into that subfolder, made
 * the first time a photo needs it and reused after; existing names, planned names and the clash choice apply inside
 * each folder on its own. Manifests stay at the top.
 */
export async function createFolderDelivery(
  directory: FileSystemDirectoryHandle,
  options?: BatchExportDeliveryOptions,
): Promise<ProjectExportWriter> {
  const policy = options?.conflictPolicy ?? 'keep-both';
  const evidence = options?.evidence ?? REPLACE_EVIDENCE;
  let originals = null as Promise<KnownOriginals> | null;
  const loadOriginals = () => originals ??= evidence.originals();
  const plannedByFolder = new Map<string, Set<string>>();
  for (const planned of options?.plannedNames ?? []) {
    const { folder, name } = splitBatchExportPath(planned);
    const key = nameKey(folder);
    const bucket = plannedByFolder.get(key) ?? new Set<string>();
    bucket.add(nameKey(name));
    plannedByFolder.set(key, bucket);
  }
  const root: FolderTarget = {
    directory,
    receipts: evidence.receipts(directory),
    names: await existingNames(directory).catch((error: unknown) => {
      throw folderDomRefusal(error) ?? error;
    }),
    plannedNames: plannedByFolder.get('') ?? new Set(),
  };
  const subfolders = new Map<string, Promise<FolderTarget>>();
  const targetFor = (folder: string): Promise<FolderTarget> => {
    if (!folder) return Promise.resolve(root);
    const key = nameKey(folder);
    let target = subfolders.get(key);
    if (!target) {
      target = (async () => {
        const handle = await directory.getDirectoryHandle(folder, { create: true }).catch((error: unknown) => {
          if (error instanceof DOMException && error.name === 'TypeMismatchError') {
            throw new BatchExportRefusal(COPY.folderSubfolderIsFile(folder), { cause: error });
          }
          throw folderDomRefusal(error) ?? storageFullErrorFor(error, STORAGE_FULL_OPERATION.exportFile, undefined, 'drive') ?? error;
        });
        const names = await existingNames(handle).catch((error: unknown) => {
          throw folderDomRefusal(error) ?? error;
        });
        return { directory: handle, receipts: evidence.receipts(handle), names, plannedNames: plannedByFolder.get(key) ?? new Set() };
      })();
      subfolders.set(key, target);
    }
    return target;
  };
  const writeToDirectory = async (
    file: File,
    plannedName: string,
    current: ProjectExportFence,
    notifyWritten: boolean,
  ): Promise<boolean> => {
    const { folder, name: fileName } = splitBatchExportPath(plannedName);
    // One level only, and never `..` or `.`: anything else is refused as the whole name before a folder is made.
    if (folder && !isValidFolderFileName(folder)) throw new BatchExportRefusal(COPY.folderInvalidName(plannedName));
    if (folder && !await current()) return false;
    const target = await targetFor(folder);
    const write = async () => {
      const facts = { current, names: target.names, plannedNames: target.plannedNames };
      const result = await writeFolderFile(target.directory, file, fileName, policy === 'replace' ? {
        ...facts, policy,
        mayReplace: replaceCheck(target.directory, target.receipts, loadOriginals,
          () => options?.agreed?.get(`${options.agreedPrefix ?? ''}${plannedName}`)),
      } : { ...facts, policy });
      if (result.status === 'stopped') return false;
      if (result.status === 'skipped-existing') {
        // A manifest left alone is not an error; a photo left alone by "Skip it" is reported as already there, not a fault.
        if (notifyWritten) throw new BatchExportRefusal(COPY.skippedExisting(folder ? `${folder}/${result.name}` : result.name), { skippedExisting: true });
        return true;
      }
      // Without its receipt the file only counts as somebody's next time, so a full or blocked store stops nothing.
      // A numbered copy made under "Keep both" is one the person chose to have: no later "Replace it" may take its place.
      const planned = policy === 'replace' ? fileName : result.name;
      await sha256Blob(file).then(sha256 => target.receipts.record(result.name, planned, sha256)).catch(() => {});
      if (policy === 'replace' && nameKey(result.name) !== nameKey(fileName)) options?.onFileStayed?.(plannedName);
      if (notifyWritten) options?.onFileWritten?.(plannedName, folder ? `${folder}/${result.name}` : result.name, file);
      return true;
    };
    // The picker has no create-if-absent operation. Serialize the lookup and write across app tabs.
    try {
      return await (navigator.locks ? navigator.locks.request(FOLDER_EXPORT_LOCK, write) : write());
    } catch (error) {
      if (error instanceof FolderConflictWriteError) throw new BatchExportRefusal(folderWriteRefusal(error), { cause: error });
      if (error instanceof BatchExportRefusal) throw error;
      throw folderDomRefusal(error) ?? storageFullErrorFor(error, STORAGE_FULL_OPERATION.exportFile, file.size, 'drive') ?? error;
    }
  };
  return {
    write: (file, fileName, current) => writeToDirectory(file, fileName, current, true),
    ...(options?.buildManifests || options?.buildManifest
      ? {
          async finish(current) {
            if (!await current()) return false;
            for (const manifest of resolveManifests(options)) {
              if (!await writeToDirectory(manifest, manifest.name, current, false)) return false;
            }
            return true;
          },
        }
      : {}),
  };
}

async function pruneStagedZips(directory: FileSystemDirectoryHandle) {
  const now = Date.now();
  for await (const name of directory.keys()) {
    const stamp = /^([0-9]+)-[0-9a-f-]+\.zip$/.exec(name)?.[1];
    if (stamp && now - Number(stamp) > ZIP_STAGING_MAX_AGE_MS) {
      await directory.removeEntry(name).catch(() => {});
    }
  }
}

interface StagedZipArchive {
  readonly add: (name: string, file: File, current: ProjectExportFence) => Promise<boolean>;
  /** Closes the archive and hands it to the browser as one download; false when the fence refused. */
  readonly publish: (current: ProjectExportFence) => Promise<boolean>;
  readonly dispose: () => Promise<void>;
}

async function openStagedZipArchive(projectName: string): Promise<StagedZipArchive> {
  if (typeof navigator.storage?.getDirectory !== 'function') throw new BatchExportRefusal(COPY.zipStorageUnavailable);
  const root = await navigator.storage.getDirectory().catch((error: unknown) => {
    throw storageFullErrorFor(error, STORAGE_FULL_OPERATION.exportArchive) ?? new BatchExportRefusal(COPY.zipStorageUnavailable, { cause: error });
  });
  const directory = await root.getDirectoryHandle(ZIP_STAGING_DIRECTORY, { create: true }).catch((error: unknown) => {
    throw storageFullErrorFor(error, STORAGE_FULL_OPERATION.exportArchive) ?? error;
  });
  await pruneStagedZips(directory);
  const tempName = `${Date.now()}-${crypto.randomUUID()}.zip`;
  const remove = () => directory.removeEntry(tempName).catch(() => {});
  const { handle, writer } = await (async () => {
    try {
      const handle = await directory.getFileHandle(tempName, { create: true });
      if (!handle.createWritable) throw new BatchExportRefusal(COPY.zipStorageUnavailable);
      return { handle, writer: await handle.createWritable() };
    } catch (error) {
      await remove();
      throw storageFullErrorFor(error, STORAGE_FULL_OPERATION.exportArchive) ?? error;
    }
  })();
  let closed = false;
  let requested = false;
  let stagedBytes = 0;
  let attemptedBytes = 0;
  const zip = createStoredZip({
    write: async bytes => {
      attemptedBytes = stagedBytes + bytes.byteLength;
      await writer.write(bytes);
      stagedBytes = attemptedBytes;
    },
    rewind: async offset => {
      await writer.truncate(offset);
      await writer.seek(offset);
      stagedBytes = offset;
    },
  }, { writeFailed: COPY.zipWriteFailed, fileNameTooLong: COPY.zipFileNameTooLong });
  return {
    async add(name, file, current) {
      const estimatedBytes = stagedBytes + file.size;
      try { return await zip.add(name, file, current); }
      catch (error) {
        throw zipKnownRefusal(error) ?? storageFullErrorFor(error, STORAGE_FULL_OPERATION.exportArchive, Math.max(estimatedBytes, attemptedBytes)) ?? error;
      }
    },
    async publish(current) {
      try {
        await zip.finish();
        if (!await current()) return false;
        await writer.close();
        closed = true;
        const archive = await handle.getFile();
        if (!await current()) return false;
        await saveToDownloads(archive, `${batchExportBaseName(projectName)}.zip`);
        requested = true;
        return true;
      } catch (error) {
        throw zipKnownRefusal(error) ?? storageFullErrorFor(error, STORAGE_FULL_OPERATION.exportArchive, attemptedBytes) ?? error;
      }
    },
    async dispose() {
      if (!closed) await writer.abort?.().catch(() => {});
      // The download still reads the disk-backed File after the anchor click.
      if (!requested) await remove();
    },
  };
}

/**
 * The writer for one part of an archive: photos and manifests go under `folder` (none for an ordinary ZIP), and only
 * a writer that owns the archive closes and downloads it at finish.
 */
function zipSectionWriter(
  archive: StagedZipArchive,
  folder: string,
  options: BatchExportDeliveryOptions | undefined,
  ownsArchive: boolean,
): ProjectExportWriter {
  const prefix = folder ? `${folder}/` : '';
  const writtenNames = new Set<string>();
  return {
    async write(file, name, current) {
      const actualName = reserveUniqueName(name, writtenNames);
      const ok = await archive.add(prefix + actualName, file, current);
      if (ok) {
        options?.onFileWritten?.(name, actualName, file);
      } else {
        writtenNames.delete(nameKey(actualName));
      }
      return ok;
    },
    async finish(current) {
      if (!await current()) return false;
      for (const manifest of resolveManifests(options)) {
        const manifestName = reserveUniqueName(manifest.name, writtenNames);
        if (!await archive.add(prefix + manifestName, manifest, current)) return false;
      }
      return ownsArchive ? archive.publish(current) : true;
    },
    ...(ownsArchive ? { dispose: archive.dispose } : {}),
  };
}

export async function createZipDelivery(
  projectName: string,
  options?: BatchExportDeliveryOptions,
): Promise<ProjectExportWriter> {
  return zipSectionWriter(await openStagedZipArchive(projectName), '', options, true);
}

export interface DeliveredExportPart {
  /** The part's place in `presetRuns`; 0 for a one-preset export. */
  readonly index: number;
  readonly receiptId: string;
  readonly via: BatchExportDestination['kind'];
  readonly photoIds: readonly string[];
  /** Subset of `photoIds` exported although no quality brought them under the file-size limit. */
  readonly overCapIds?: readonly string[];
}

/** One part of an export after it ended. A photo in none of the lists was not reached. */
export interface SettledExportPart {
  readonly index: number;
  readonly delivered: readonly string[];
  /** The file name each photo was written under. */
  readonly names: ReadonlyMap<string, string>;
  readonly problems: ReadonlyMap<string, string>;
  /** Photos exported although no quality brought them under the file-size limit. */
  readonly overCap: ReadonlySet<string>;
}

export interface ConfiguredBatchExportInput {
  readonly project: LibraryProject;
  readonly scope: string;
  readonly refs: readonly LibraryDocumentRef[];
  readonly names: readonly BatchExportPlanEntry[];
  readonly settings: BatchExportSettings;
  readonly destination: BatchExportDestination;
  readonly auditContext?: BatchExportAuditContext;
  /** The Look name of a Look export, which fills `{look}` in the alt text; absent for other exports. */
  readonly look?: string;
  /**
   * Two or more ticked presets: one export per preset, in order, each into its own subfolder (folder) or top folder
   * (ZIP). `settings` and `names` are then unused. Fewer than two, or a downloads destination, exports as one.
   */
  readonly presetRuns?: readonly PresetExportRun[];
  /** Called once a several-preset export ends, with one line naming each preset's count. */
  readonly onPresetsSettled?: (summary: string) => void;
  /**
   * Called once a one-preset export ends with photos the file-size limit could not bring under it, with the line
   * naming them. Not called when no limit was set or every written photo met it. A several-preset export adds its
   * presets' lines to the `onPresetsSettled` summary instead.
   */
  readonly onOverFileSizeCap?: (summary: string) => void;
  /** Called once when the export is over and kept photos went out as they were saved, because their look could not be drawn again, with the line naming them. */
  readonly onSavedPicturesUsed?: (summary: string) => void;
  /** Called once when the export is over and "Replace it" left files alone that were not the app's own, with the line naming them. */
  readonly onFilesStayed?: (summary: string) => void;
  /**
   * Called each time files are known to be delivered: once for a one-preset export and a ZIP, and after each preset of
   * a folder export, so a preset that finished stays counted when a later one is stopped. It is called even when the
   * page was left, and never for a ZIP that was not saved or a download run that did not finish.
   */
  readonly onPartDelivered?: (part: DeliveredExportPart) => void;
  /** Called once when the export is over, however it ended, with what became of each photo in each part. */
  readonly onPartsSettled?: (parts: readonly SettledExportPart[]) => void;
  readonly resolveDocumentFile: (ref: LibraryDocumentRef) => Promise<File | null>;
  readonly runBatch: (
    project: Pick<LibraryProject, 'id' | 'name' | 'createdAt'>,
    scope: string,
    documents: readonly LibraryDocumentRef[],
    deps: ProjectExportDeps,
    reservation: ProjectExportReservation,
    onProgress?: (done: number) => void,
    recordHold?: ProjectExportRecordHold,
    onSettled?: (settled: SettledProjectExport) => void,
  ) => Promise<ProjectBatchExportOutcome | null>;
  readonly request: ProjectExportReservation;
  readonly progress?: (done: number) => void;
}

export async function runConfiguredBatchExport(input: ConfiguredBatchExportInput): Promise<ProjectBatchExportOutcome | null> {
  const runs = input.presetRuns;
  if (runs && runs.length >= MIN_PRESET_BATCH && input.destination.kind !== 'downloads') {
    return runPresetBatchExport(input, runs);
  }
  const single = await runSingleConfiguredBatchExport(input, input.onPartDelivered || input.onPartsSettled ? { settled: true } : undefined);
  if (single.settled) {
    const { settled } = single;
    if (settled.delivered.length > 0) {
      input.onPartDelivered?.({
        index: 0, receiptId: settled.receiptId, via: input.destination.kind, photoIds: settled.delivered,
        ...(settled.overCap.size > 0 ? { overCapIds: [...settled.overCap] } : {}),
      });
    }
    input.onPartsSettled?.([{ ...settled, index: 0 }]);
  }
  if (single.overCapSummary) input.onOverFileSizeCap?.(single.overCapSummary);
  if (single.savedPictureNames.length > 0) input.onSavedPicturesUsed?.(COPY.savedPictureSummary(single.savedPictureNames));
  if (single.stayedNames.length > 0) input.onFilesStayed?.(COPY.filesStayed(single.stayedNames));
  if (single.earlierExportNames.length > 0) input.onFilesStayed?.(COPY.earlierExportFiles(single.earlierExportNames));
  return single.outcome;
}

/** The photos this export actually handed over: a folder or ZIP lists them; downloads count only a completed run. */
function writtenPhotoIds(refs: readonly LibraryDocumentRef[], outcome: ProjectBatchExportOutcome): ReadonlySet<string> {
  if (outcome.delivery) return new Set(outcome.delivery.written);
  if (outcome.termination !== 'completed' || outcome.unrequested !== 0) return new Set();
  const failed = new Set(outcome.summary.failed.map(failure => failure.id));
  return new Set(refs.filter(ref => !failed.has(ref.id)).map(ref => ref.id));
}

/**
 * Several presets in one export. Each preset runs the single-preset path unchanged; only where it writes differs: a
 * subfolder of the chosen folder (made when that preset starts, reused if it exists, the clash choice applying inside
 * it), or a top folder in one shared ZIP that is downloaded once every preset has finished.
 */
async function runPresetBatchExport(
  input: ConfiguredBatchExportInput,
  runs: readonly PresetExportRun[],
): Promise<ProjectBatchExportOutcome | null> {
  const { destination, project, request } = input;
  const askedIds = presetRunPhotoIds(runs);
  const settledParts: (SettledExportPart & { readonly receiptId: string })[] = [];
  /** The id the batch's one receipt will have: that of the first preset that settled. */
  const batchReceiptId = (settled: { readonly receiptId: string }) => recordHold.settlements?.()[0]?.receipt.id ?? settled.receiptId;
  const notePart = (index: number, single: SingleExportResult) => {
    if (!single.settled) return;
    settledParts.push({ ...single.settled, index });
    // A ZIP holds nothing until the whole archive is saved.
    if (destination.kind === 'folder' && single.settled.delivered.length > 0) {
      input.onPartDelivered?.({
        index, receiptId: batchReceiptId(single.settled), via: 'folder', photoIds: single.settled.delivered,
        ...(single.settled.overCap.size > 0 ? { overCapIds: [...single.settled.overCap] } : {}),
      });
    }
  };
  const settled = input.onPartDelivered || input.onPartsSettled ? { settled: true } : {};
  let archive = null as Promise<StagedZipArchive> | null;
  const sharedArchive = () => archive ??= openStagedZipArchive(project.name);
  // Each preset has its own limit, so each names its own photos on its own line.
  const keepOverCap = (index: number, presetName: string, single: SingleExportResult) => {
    notePart(index, single);
    if (single.overCapSummary) overCapLines.push(COPY.presets.several.overCap(presetName, single.overCapSummary));
    for (const name of single.savedPictureNames) savedPictureNames.add(name);
    stayedNames.push(...single.stayedNames);
    earlierExportNames.push(...single.earlierExportNames);
    return single.outcome;
  };
  let zipIssue = null as 'stopped' | 'failed' | null;
  const overCapLines: string[] = [];
  const savedPictureNames = new Set<string>();
  const stayedNames: string[] = [];
  const earlierExportNames: string[] = [];
  // Hold per-preset receipts, delivery heads and export records for BOTH folder and ZIP multi-preset runs so the batch
  // emits ONE aggregate receipt, ONE delivery-heads update (only photos written by every preset), and ONE export record.
  const recordHold = createProjectExportRecordHold();
  let archiveSaved = false;
  // How a ZIP dropped before it was saved ended, for its one receipt; null records nothing (it failed to save, wrote
  // nothing, or the preset that ended it never settled).
  let droppedOutcome = null as 'stopped' | 'unconfirmed' | null;
  try {
    const sequence = await runPresetSequence(runs, async (run, index) => {
      if (!request.current()) return null;
      const scope = run.progress ?? COPY.presets.several.progress(index + 1, runs.length, run.presetName);
      const single = { ...input, scope, settings: run.settings, names: run.names, ...(run.refs ? { refs: run.refs } : {}) };
      if (destination.kind === 'folder') {
        return keepOverCap(index, run.presetName, await runSingleConfiguredBatchExport(single, {
          openFolder: async options => {
            const directory = await destination.directory.getDirectoryHandle(run.folderName, { create: true }).catch((error: unknown) => {
              if (error instanceof DOMException && error.name === 'TypeMismatchError') {
                throw new BatchExportRefusal(COPY.folderSubfolderIsFile(run.folderName), { cause: error, fatalDestination: true });
              }
              throw folderDomRefusal(error) ?? storageFullErrorFor(error, STORAGE_FULL_OPERATION.exportFile, undefined, 'drive') ?? error;
            });
            return createFolderDelivery(directory, options);
          },
          recordHold,
          recordPathPrefix: `${run.folderName}/`,
          ...settled,
        }));
      }
      return keepOverCap(index, run.presetName, await runSingleConfiguredBatchExport(single, {
        openZip: async options => zipSectionWriter(await sharedArchive(), run.folderName, options, false),
        recordHold,
        recordPathPrefix: `${run.folderName}/`,
        ...settled,
      }));
    });
    const stopped = sequence.results.some(result => result.status !== 'completed');
    const allPresetsRan = sequence.outcomes.length === runs.length && sequence.outcomes.every(outcome => outcome !== null);
    const last = sequence.outcomes.at(-1) ?? null;
    if (destination.kind === 'zip') {
      const anyWritten = sequence.outcomes.some(outcome => (outcome?.delivery?.written.length ?? 0) > 0);
      if (stopped || !archive || !anyWritten) {
        zipIssue = 'stopped';
        if (stopped) droppedOutcome = endingOutcome(recordHold, sequence.outcomes.length, request);
      } else {
        const fence = async () => request.current() && (last?.current() ?? false);
        try {
          if (!await (await archive).publish(fence)) {
            zipIssue = 'stopped';
            droppedOutcome = 'stopped';
          } else {
            archiveSaved = true;
            for (const part of settledParts) {
              if (part.delivered.length > 0) {
                input.onPartDelivered?.({
                  index: part.index, receiptId: batchReceiptId(part), via: 'zip', photoIds: part.delivered,
                  ...(part.overCap.size > 0 ? { overCapIds: [...part.overCap] } : {}),
                });
              }
            }
          }
        } catch {
          zipIssue = 'failed';
        }
      }
    }
    const folderOutcome = destination.kind === 'folder'
      ? (!stopped ? 'completed'
        : endingOutcome(recordHold, sequence.outcomes.length, request)
          ?? (sequence.results.some(result => result.status === 'failed') ? 'unconfirmed' : 'stopped'))
      : null;
    // A folder export that stopped or failed before every chosen preset settled cannot mark any photo written, or
    // Export Remaining Photos would leave photos out of the missing preset's folder.
    const discardDelivered = zipIssue
      ? (zipIssue === 'stopped' ? DELIVERY_COPY.zipStopped : DELIVERY_COPY.failed)
      : (!allPresetsRan
        ? (folderOutcome === 'unconfirmed' ? DELIVERY_COPY.failed : DELIVERY_COPY.stopped)
        : undefined);
    const merged = mergePresetOutcomes(sequence.outcomes, {
      stopped,
      ...(discardDelivered !== undefined ? { discardDelivered } : {}),
      ...(askedIds ? { asked: { all: askedIds, byOutcome: runs.map(run => new Set((run.refs ?? input.refs).map(ref => ref.id))) } } : {}),
    });
    // Only photos written by every preset (when every preset ran, and the archive saved for ZIP) are marked delivered.
    const delivered = allPresetsRan && (destination.kind === 'folder' || archiveSaved)
      ? (merged?.delivery?.written ?? [])
      : [];
    if (destination.kind === 'zip') {
      if (archiveSaved) {
        recordAggregatePresetExport(recordHold, { outcome: 'completed', merged, delivered, filesSaved: true, ...(askedIds ? { askedIds } : {}) });
      } else if (droppedOutcome) {
        recordDroppedArchiveReceipt(recordHold, droppedOutcome);
      }
    } else if (folderOutcome) {
      recordAggregatePresetExport(recordHold, { outcome: folderOutcome, merged, delivered, filesSaved: true, ...(askedIds ? { askedIds } : {}) });
    }
    const summary = COPY.presets.several.summary(sequence.results, zipIssue !== null && destination.kind === 'zip');
    // A ZIP that was never downloaded wrote nothing, so it names no photo as over the limit.
    const shownOverCap = destination.kind === 'zip' && zipIssue !== null ? [] : overCapLines;
    if (input.onPresetsSettled) {
      input.onPresetsSettled([summary, ...shownOverCap].join(' '));
    } else if (shownOverCap.length > 0) {
      input.onOverFileSizeCap?.(shownOverCap.join(' '));
    }
    if (savedPictureNames.size > 0 && !(destination.kind === 'zip' && zipIssue !== null)) input.onSavedPicturesUsed?.(COPY.savedPictureSummary([...savedPictureNames]));
    if (stayedNames.length > 0) input.onFilesStayed?.(COPY.filesStayed(stayedNames));
    if (earlierExportNames.length > 0) input.onFilesStayed?.(COPY.earlierExportFiles(earlierExportNames));
    return merged;
  } finally {
    // Anything not released by a saved archive (stopped, failed, thrown) is never recorded.
    recordHold.drop();
    input.onPartsSettled?.(destination.kind === 'zip' && !archiveSaved
      ? settledParts.map(part => ({ ...part, delivered: [], names: new Map<string, string>(), overCap: new Set<string>() })) : settledParts);
    if (archive) await archive.then(opened => opened.dispose(), () => {});
  }
}

/**
 * How a several-preset ZIP ended when a preset did not complete, read from what the preset that ended it recorded:
 * its export gave no outcome ('unconfirmed', as a one-preset ZIP records), or it was stopped or left ('stopped').
 * A preset that never reached the export records nothing of its own: 'stopped' only when the request was withdrawn,
 * otherwise null (it failed before exporting, and the dropped ZIP records nothing, as before).
 */
function endingOutcome(recordHold: ProjectExportRecordHold, ran: number, request: ProjectExportReservation): 'stopped' | 'unconfirmed' | null {
  const held = recordHold.receipts();
  if (held.length === 0) return null;
  if (held.length >= ran) return held.at(-1)?.outcome === 'unconfirmed' ? 'unconfirmed' : 'stopped';
  return request.current() ? null : 'stopped';
}

interface SingleExportResult {
  readonly outcome: ProjectBatchExportOutcome | null;
  /** The end line naming written photos still over the file-size limit; null when there are none. */
  readonly overCapSummary: string | null;
  /** File names of written photos that went out as they were saved, because their look could not be drawn again. */
  readonly savedPictureNames: readonly string[];
  /** Files in the folder that "Replace it" left alone, by the path planned for the new one. */
  readonly stayedNames: readonly string[];
  readonly earlierExportNames: readonly string[];
  /** Only when asked for with `settled`; null when the export never started. */
  readonly settled?: (Omit<SettledExportPart, 'index'> & { readonly receiptId: string }) | null;
}

/**
 * Whether photos outside this export still have a good file from an earlier one. Then the export was only a part of the
 * project, such as the changed photos, and what else lies in the folder is not left over.
 */
async function leavesGoodFiles(project: LibraryProject, refs: readonly LibraryDocumentRef[]): Promise<boolean> {
  const ledger = await loadProjectDeliveryHeads({ projectId: project.id, projectCreatedAt: project.createdAt });
  // Unread marks: what else lies in the folder may be good, so nothing is called left over.
  if (!ledger) return ledger === undefined;
  const delivered = ledger.heads;
  const going = new Set(refs.map(ref => ref.id));
  return project.documents.some(ref => !going.has(ref.id) && isAsDelivered(ref, delivered[ref.id]));
}

async function runSingleConfiguredBatchExport(
  input: ConfiguredBatchExportInput,
  part?: {
    readonly openFolder?: (options: BatchExportDeliveryOptions | undefined) => Promise<ProjectExportWriter>;
    readonly openZip?: (options: BatchExportDeliveryOptions | undefined) => Promise<ProjectExportWriter>;
    /** Several presets in one export: per-preset records wait for aggregate settlement. */
    readonly recordHold?: ProjectExportRecordHold;
    /** Preset folder prefix (`Large/`) prepended to real written filenames in the export record. */
    readonly recordPathPrefix?: string;
    /** Report what became of each photo, even when the page was left. */
    readonly settled?: boolean;
  },
): Promise<SingleExportResult> {
  const { project, scope, refs, names: plan, settings, destination, resolveDocumentFile, runBatch, request, progress } = input;
  const longEdge = resolveBatchExportLongEdgePx(settings);
  const plannedNames = plan.map(entry => entry.fileName);
  const plannedById = new Map(plan.map(entry => [entry.id, entry.fileName]));
  type ResolvedPhoto = Omit<BatchExportListRow, 'fileName' | 'altText'> & {
    readonly refId: string;
    readonly title: string;
    readonly seq: number;
  };
  // The alt-text column exists only with the export list and a template that parses and can be filled (a `{look}`
  // template needs this export's Look; the dialog refuses it otherwise). Without one the CSV is as before, never an
  // empty render.
  const look = input.look?.trim() || undefined;
  const altTextParse = settings.includeExportListCsv && settings.altTextTemplate !== undefined
    ? parseAltTextTemplate(settings.altTextTemplate) : null;
  const altTextParts = altTextParse?.ok && !altTextTemplateNeedsLook(altTextParse.parts, look) ? altTextParse.parts : null;
  const seqDigits = Math.max(3, String(plan.length).length);
  const seqById = new Map(plan.map((entry, index) => [entry.id, index + 1]));
  // One render for the list's Alt Text cell and the file's Description, so the two never differ.
  const renderAltText = (parts: NonNullable<typeof altTextParts>, photo: {
    readonly title: string; readonly sku: string; readonly seq: number; readonly width: number; readonly height: number;
  }) => renderBatchExportAltText(parts, {
    title: photo.title, sku: photo.sku, project: project.name, seq: photo.seq, seqDigits, width: photo.width, height: photo.height,
    ...(look ? { look } : {}),
  });
  const resolvedByFile = new WeakMap<File, ResolvedPhoto>();
  const resolvedByPlannedName = new Map<string, ResolvedPhoto>();
  const writtenRows: BatchExportListRow[] = [];
  const written = new Map<string, string>();
  // Photos exported at their smallest because the file-size limit could not be met, by photo id.
  const overCapById = new Map<string, { readonly name: string; readonly capKb: number }>();
  // The name each photo was written under, which a clash rename makes differ from its planned name, by photo id.
  const refIdByFile = new WeakMap<File, string>();
  const refIdByPlannedName = new Map<string, string>();
  const writtenNameById = new Map<string, string>();
  const auditContext = settings.includeExportAuditCsv === true ? input.auditContext : undefined;
  const manifestNames = [
    ...(settings.includeExportListCsv ? [BATCH_EXPORT_LIST_FILE_NAME] : []),
    ...(auditContext ? [BATCH_EXPORT_AUDIT_FILE_NAME] : []),
  ];
  const recordWritten = (plannedName: string, actualName: string, file?: File) => {
    const meta = (file ? resolvedByFile.get(file) : undefined) ?? resolvedByPlannedName.get(plannedName);
    if (!meta) return;
    const { refId, sku, width, height } = meta;
    if (settings.includeExportListCsv) {
      writtenRows.push({
        fileName: actualName, sku, width, height,
        ...(altTextParts ? { altText: renderAltText(altTextParts, meta) } : {}),
      });
    }
    if (auditContext) written.set(refId, actualName);
  };
  const buildManifests = () => {
    const csv = { type: 'text/csv;charset=utf-8' };
    const manifests: File[] = [];
    if (writtenRows.length > 0) {
      manifests.push(new File([serializeBatchExportListCsv(writtenRows, altTextParts ? { altText: true } : {})], BATCH_EXPORT_LIST_FILE_NAME, csv));
    }
    if (auditContext && written.size > 0) {
      manifests.push(new File([buildExportAuditCsv({ ...auditContext, written })], BATCH_EXPORT_AUDIT_FILE_NAME, csv));
    }
    return manifests;
  };
  const recordPathPrefix = part?.recordPathPrefix ?? '';
  const stayedNames: string[] = [];
  const writtenFolderPaths: string[] = [];
  const recordPathByFile = new WeakMap<File, string>();
  const noteWrittenName = (plannedName: string, actualName: string, file?: File) => {
    const refId = (file ? refIdByFile.get(file) : undefined) ?? refIdByPlannedName.get(plannedName);
    if (refId !== undefined) writtenNameById.set(refId, actualName);
    writtenFolderPaths.push(actualName);
    if (file) recordPathByFile.set(file, `${recordPathPrefix}${actualName}`);
  };
  const deliveryOptions = manifestNames.length > 0
    ? {
      onFileWritten: (plannedName: string, actualName: string, file?: File) => {
        noteWrittenName(plannedName, actualName, file);
        recordWritten(plannedName, actualName, file);
      },
      buildManifests, manifestNames,
    }
    : undefined;
  // Without manifests the writers only report each written name; nothing else they do changes.
  const writerOptions = deliveryOptions ?? { onFileWritten: noteWrittenName };
  const downloadsDeliverer = destination.kind === 'downloads'
    ? createDownloadsDeliverer(saveToDownloads, {
      plannedNames,
      ...writerOptions,
    })
    : null;
  const delivery = destination.kind === 'downloads'
    ? { download: downloadsDeliverer!.download }
    : {
      delivery: {
        kind: destination.kind,
        ...(destination.kind === 'folder' && destination.directory.name ? { folderName: destination.directory.name } : {}),
        open: () => destination.kind === 'folder'
          ? (part?.openFolder ?? (options => createFolderDelivery(destination.directory, options)))({
            ...writerOptions, plannedNames, conflictPolicy: batchExportConflictPolicy(settings),
            ...(destination.kind === 'folder' && destination.agreed ? { agreed: destination.agreed, agreedPrefix: recordPathPrefix } : {}),
            onFileStayed: path => { stayedNames.push(`${recordPathPrefix}${path}`); },
          })
          : part?.openZip ? part.openZip(writerOptions) : createZipDelivery(project.name, writerOptions),
      },
    };
  // Downloads hand files to the browser one by one, so it gains nothing from preparing ahead.
  const prepareWindow = destination.kind === 'downloads' ? 0 : batchExportPrepareWindow(longEdge);
  const kept = exportsKeptPicturesExactly(settings) ? openKeptMethodPictures(project, refs) : null;
  const batchDeps: ProjectExportDeps = {
    planFileNames: () => [...plan],
    prepareAhead: prepareWindow > 0,
    ...(prepareWindow > 0 ? { prepareWindow } : {}),
    resolveFile: async (ref, current) => {
      const plannedName = plannedById.get(ref.id) ?? ref.title;
      const sku = ref.product?.sku ?? ref.product?.handle ?? '';
      const seq = seqById.get(ref.id) ?? 0;
      // A JPEG or PNG also carries its alt text as the file's Description; without the column, main's call exactly.
      const parts = altTextParts;
      const describe = parts
        ? ({ width, height }: { readonly width: number; readonly height: number }) => renderAltText(parts, { title: ref.title, sku, seq, width, height })
        : undefined;
      // The file carries only its own name; the delivery places it in its subfolder.
      const detailed = await exportConfiguredProjectPhotoDetailed(
        ref, splitBatchExportPath(plannedName).name, settings, resolveDocumentFile, current,
        ...(describe || kept ? [describe] as const : [] as const), ...(kept ? [kept.read] as const : [] as const),
      );
      if (!detailed) return null;
      refIdByFile.set(detailed.file, ref.id);
      refIdByPlannedName.set(plannedName, ref.id);
      if (detailed.overFileSizeCap) overCapById.set(ref.id, { name: plannedName, capKb: detailed.overFileSizeCap.capKb });
      else overCapById.delete(ref.id);
      if (deliveryOptions) {
        const meta = {
          refId: ref.id,
          title: ref.title,
          seq,
          sku,
          width: detailed.width,
          height: detailed.height,
        };
        resolvedByFile.set(detailed.file, meta);
        resolvedByPlannedName.set(plannedName, meta);
      }
      return detailed.file;
    },
    ...delivery,
  };
  setExportWrittenNameResolver(batchDeps, file => recordPathByFile.get(file));
  let settledExport = null as SettledProjectExport | null;
  const outcome = await runBatch(
    project,
    scope,
    refs,
    batchDeps,
    request,
    progress,
    // Passed only when held or reported, so an ordinary one-preset export calls the workflow exactly as before.
    ...((part?.settled ? [part.recordHold, (value: SettledProjectExport) => { settledExport = value; }]
      : part?.recordHold ? [part.recordHold] : []) as [ProjectExportRecordHold?, ((settled: SettledProjectExport) => void)?]),
  ).finally(() => kept?.dispose());
  const settled = part?.settled ? settledPart(settledExport, writtenNameById, new Set(overCapById.keys()), destination.kind) : undefined;
  const writtenIds = outcome ? writtenPhotoIds(refs, outcome) : new Set<string>();
  const savedPictureNames = refs.flatMap(ref => (kept?.undrawn.has(ref.id) && writtenIds.has(ref.id)
    ? [writtenNameById.get(ref.id) ?? plannedById.get(ref.id) ?? ref.title] : []));
  let overCapSummary = null as string | null;
  if (outcome && overCapById.size > 0) {
    const over = refs.flatMap(ref => {
      const entry = writtenIds.has(ref.id) ? overCapById.get(ref.id) : undefined;
      return entry ? [{ ...entry, name: writtenNameById.get(ref.id) ?? entry.name }] : [];
    });
    if (over.length > 0) overCapSummary = COPY.fileSize.overCapSummary(over.map(entry => entry.name), over[0].capKb);
  }
  const earlierExportNames = destination.kind === 'folder'
    && batchExportConflictPolicy(settings) === 'replace'
    && outcome?.termination === 'completed'
    && outcome.summary.succeeded > 0
    && !input.onPartsSettled
    && !await leavesGoodFiles(project, refs)
    ? (await findEarlierExportFilesNotWritten(destination.directory, [...writtenFolderPaths, ...manifestNames]).catch(() => []))
      .map(name => `${recordPathPrefix}${name}`)
    : [];
  if (!downloadsDeliverer || !outcome || !deliveryOptions || outcome.summary.succeeded === 0) {
    return { outcome, overCapSummary, savedPictureNames, stayedNames, earlierExportNames, ...(settled === undefined ? {} : { settled }) };
  }
  if (outcome.termination === 'stopped' || !request.current() || !outcome.current()) {
    return { outcome: { ...outcome, manifestIssue: 'stopped' }, overCapSummary, savedPictureNames, stayedNames, earlierExportNames, ...(settled === undefined ? {} : { settled }) };
  }
  try {
    await downloadsDeliverer.finish();
  } catch {
    return { outcome: { ...outcome, manifestIssue: 'failed' }, overCapSummary, savedPictureNames, stayedNames, earlierExportNames, ...(settled === undefined ? {} : { settled }) };
  }
  return { outcome, overCapSummary, savedPictureNames, stayedNames, earlierExportNames, ...(settled === undefined ? {} : { settled }) };
}

function settledPart(
  settled: SettledProjectExport | null, writtenNames: ReadonlyMap<string, string>, overCap: ReadonlySet<string>,
  kind: BatchExportDestination['kind'],
): SingleExportResult['settled'] {
  if (!settled) return null;
  const delivered = new Set(settled.delivered);
  const problems = new Map<string, string>();
  for (const failure of [...settled.result?.summary.failed ?? [], ...settled.result?.delivery?.skipped ?? []]) {
    if (!delivered.has(failure.id) && !problems.has(failure.id)) {
      problems.set(failure.id, projectExportFailureMessage(failure, kind === 'downloads' ? undefined : kind));
    }
  }
  return {
    receiptId: settled.receiptId, delivered: settled.delivered, problems,
    names: new Map([...writtenNames].filter(([id]) => delivered.has(id))),
    overCap: new Set([...overCap].filter(id => delivered.has(id))),
  };
}
