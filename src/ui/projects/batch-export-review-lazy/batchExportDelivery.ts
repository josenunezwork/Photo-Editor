import { downloadBlob } from '@/lib/export/encode';
import { batchExportBaseName, type BatchExportPlanEntry, type ProjectExportDeps, type ProjectExportFence, type ProjectExportWriter } from '@/lib/library/batchExport';
import {
  BATCH_EXPORT_LIST_FILE_NAME,
  resolveBatchExportLongEdgePx,
  serializeBatchExportListCsv,
  type BatchExportDestination,
  type BatchExportListRow,
  type BatchExportSettings,
} from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { STORAGE_FULL_OPERATION, storageFullErrorFor } from '@/lib/platform/storageFullCopy';
import type { ProjectBatchExportOutcome, ProjectExportReservation } from '@/ui/projects/useProjectBatchExportWorkflow';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { exportConfiguredProjectPhotoDetailed } from './convertBatchExportFile';
import { createStoredZip } from './storedZip';

const ZIP_STAGING_DIRECTORY = 'batch-export-zips';
const ZIP_STAGING_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const FOLDER_LOCK = 'gimpshop-batch-export-folder';

const errorNamed = (error: unknown, name: string) => error instanceof DOMException && error.name === name;
const nameKey = (name: string) => name.normalize('NFC').toLowerCase();

async function occupied(directory: FileSystemDirectoryHandle, name: string): Promise<boolean> {
  try {
    await directory.getFileHandle(name);
    return true;
  } catch (error) {
    if (errorNamed(error, 'NotFoundError')) return false;
    if (errorNamed(error, 'TypeMismatchError')) return true;
    throw error;
  }
}

export interface BatchExportDeliveryOptions {
  readonly plannedNames?: readonly string[];
  readonly onFileWritten?: (plannedName: string, actualName: string, file?: File) => void;
  readonly buildManifest?: () => File | null;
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
  const stem = dot >= 0 ? requestedName.slice(0, dot) : requestedName;
  const extension = dot >= 0 ? requestedName.slice(dot) : '';
  let candidate = requestedName;
  for (let suffix = 2; ; suffix += 1) {
    const key = nameKey(candidate);
    const collidesWithReserved =
      candidate !== requestedName && Boolean(reservedNames?.has(key));
    if (!seenNames.has(key) && !collidesWithReserved) {
      seenNames.add(key);
      return candidate;
    }
    candidate = `${stem} (${suffix.toString()})${extension}`;
  }
}

export interface DownloadsDeliverer {
  readonly download: (file: File, fileName: string) => void;
  readonly finish: () => void;
}

/**
 * De-collides filenames across individual browser downloads before handing them
 * over so the browser does not silently suffix duplicates behind the CSV manifest's back.
 */
export function createDownloadsDeliverer(
  downloadFn: (blob: Blob, fileName: string) => void,
  options?: BatchExportDeliveryOptions & {
    readonly seenNames?: Set<string>;
  },
): DownloadsDeliverer {
  const seen = options?.seenNames ?? sessionDownloadedNames;
  const reserved = new Set((options?.plannedNames ?? []).map((name) => nameKey(name)));
  if (options?.buildManifest) {
    reserved.add(nameKey('export-list.csv'));
  }
  return {
    download(file, fileName) {
      const actualName = reserveUniqueName(fileName, seen, reserved);
      const namedFile =
        file.name === actualName
          ? file
          : new File([file], actualName, { type: file.type, lastModified: file.lastModified });
      downloadFn(namedFile, actualName);
      options?.onFileWritten?.(fileName, actualName, file);
    },
    finish() {
      const manifest = options?.buildManifest?.();
      if (!manifest) return;
      const actualManifestName = reserveUniqueName(manifest.name, seen);
      const namedManifest =
        manifest.name === actualManifestName
          ? manifest
          : new File([manifest], actualManifestName, { type: manifest.type });
      downloadFn(namedManifest, actualManifestName);
    },
  };
}

export async function createFolderDelivery(
  directory: FileSystemDirectoryHandle,
  options?: BatchExportDeliveryOptions,
): Promise<ProjectExportWriter> {
  const names = new Set<string>();
  const plannedNames = new Set(options?.plannedNames?.map(nameKey));
  for await (const name of directory.keys()) names.add(nameKey(name));
  const writeToDirectory = async (
    file: File,
    fileName: string,
    current: ProjectExportFence,
    notifyWritten: boolean,
  ): Promise<boolean> => {
    const write = async () => {
      const dot = fileName.lastIndexOf('.');
      const stem = dot >= 0 ? fileName.slice(0, dot) : fileName;
      const extension = dot >= 0 ? fileName.slice(dot) : '';
      let name = fileName;
      for (let suffix = 2; await current(); suffix++) {
        const key = nameKey(name);
        if (!names.has(key) && (name === fileName || !plannedNames.has(key)) && !await occupied(directory, name)) {
          if (!await current()) return false;
          const handle = await directory.getFileHandle(name, { create: true });
          names.add(key);
          if (!await current()) return false;
          // The create call can return a file placed here since the lookup.
          const emptyFile = await handle.getFile();
          if (emptyFile.size === 0 && await current()) {
            if (!handle.createWritable) throw new Error(COPY.folderWriteUnavailable);
            const lockOptions = { mode: 'exclusive', keepExistingData: false };
            const writer = await handle.createWritable(lockOptions);
            let closed = false;
            try {
              if (!await current()) return false;
              await writer.write(file);
              if (!await current()) return false;
              const checkEmpty = await handle.getFile();
              if (checkEmpty.size === 0 && await current()) {
                if (!handle.createWritable) throw new Error(COPY.folderWriteUnavailable);
                await writer.close();
                closed = true;
                if (notifyWritten) options?.onFileWritten?.(fileName, name, file);
                return true;
              }
            } finally {
              if (!closed) await writer.abort?.().catch(() => {});
            }
          }
        }
        name = `${stem} (${suffix})${extension}`;
      }
      return false;
    };
    // The picker has no create-if-absent operation. Serialize the lookup and write across app tabs.
    try {
      return await (navigator.locks ? navigator.locks.request(FOLDER_LOCK, write) : write());
    } catch (error) {
      throw storageFullErrorFor(error, STORAGE_FULL_OPERATION.exportFile, file.size, 'drive') ?? error;
    }
  };
  return {
    write: (file, fileName, current) => writeToDirectory(file, fileName, current, true),
    ...(options?.buildManifest
      ? {
          async finish(current) {
            if (!await current()) return false;
            const manifest = options.buildManifest?.();
            return !manifest || await writeToDirectory(manifest, manifest.name, current, false);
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

export async function createZipDelivery(
  projectName: string,
  options?: BatchExportDeliveryOptions,
): Promise<ProjectExportWriter> {
  if (typeof navigator.storage?.getDirectory !== 'function') throw new Error(COPY.zipStorageUnavailable);
  const root = await navigator.storage.getDirectory().catch((error: unknown) => {
    throw storageFullErrorFor(error, STORAGE_FULL_OPERATION.exportArchive) ?? new Error(COPY.zipStorageUnavailable);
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
      if (!handle.createWritable) throw new Error(COPY.zipStorageUnavailable);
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
  const writtenNames = new Set<string>();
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
  });
  const add = async (name: string, file: File, current: ProjectExportFence) => {
    const estimatedBytes = stagedBytes + file.size;
    try { return await zip.add(name, file, current); }
    catch (error) {
      throw storageFullErrorFor(error, STORAGE_FULL_OPERATION.exportArchive, Math.max(estimatedBytes, attemptedBytes)) ?? error;
    }
  };
  return {
    async write(file, name, current) {
      const actualName = reserveUniqueName(name, writtenNames);
      const ok = await add(actualName, file, current);
      if (ok) {
        options?.onFileWritten?.(name, actualName, file);
      } else {
        writtenNames.delete(nameKey(actualName));
      }
      return ok;
    },
    async finish(current) {
      if (!await current()) return false;
      const manifest = options?.buildManifest?.();
      if (manifest) {
        const manifestName = reserveUniqueName(manifest.name, writtenNames);
        if (!await add(manifestName, manifest, current)) return false;
      }
      try {
        await zip.finish();
        if (!await current()) return false;
        await writer.close();
        closed = true;
        const archive = await handle.getFile();
        if (!await current()) return false;
        downloadBlob(archive, `${batchExportBaseName(projectName)}.zip`);
        requested = true;
        return true;
      } catch (error) {
        throw storageFullErrorFor(error, STORAGE_FULL_OPERATION.exportArchive, attemptedBytes) ?? error;
      }
    },
    async dispose() {
      if (!closed) await writer.abort?.().catch(() => {});
      // The download still reads the disk-backed File after the anchor click.
      if (!requested) await remove();
    },
  };
}

export async function runConfiguredBatchExport(input: {
  readonly project: LibraryProject;
  readonly scope: string;
  readonly refs: readonly LibraryDocumentRef[];
  readonly names: readonly BatchExportPlanEntry[];
  readonly settings: BatchExportSettings;
  readonly destination: BatchExportDestination;
  readonly resolveDocumentFile: (ref: LibraryDocumentRef) => Promise<File | null>;
  readonly runBatch: (
    project: Pick<LibraryProject, 'id' | 'name' | 'createdAt'>,
    scope: string,
    documents: readonly LibraryDocumentRef[],
    deps: ProjectExportDeps,
    reservation: ProjectExportReservation,
    onProgress?: (done: number) => void,
  ) => Promise<ProjectBatchExportOutcome | null>;
  readonly request: ProjectExportReservation;
  readonly progress?: (done: number) => void;
}): Promise<ProjectBatchExportOutcome | null> {
  const { project, scope, refs, names: plan, settings, destination, resolveDocumentFile, runBatch, request, progress } = input;
  const longEdge = resolveBatchExportLongEdgePx(settings);
  const plannedNames = plan.map(entry => entry.fileName);
  const plannedById = new Map(plan.map(entry => [entry.id, entry.fileName]));
  const resolvedByFile = new WeakMap<File, { sku: string; width: number; height: number }>();
  const resolvedByPlannedName = new Map<string, { sku: string; width: number; height: number }>();
  const writtenRows: BatchExportListRow[] = [];
  const recordWritten = (plannedName: string, actualName: string, file?: File) => {
    const meta = (file ? resolvedByFile.get(file) : undefined) ?? resolvedByPlannedName.get(plannedName);
    if (meta) writtenRows.push({ fileName: actualName, ...meta });
  };
  const buildManifest = settings.includeExportListCsv
    ? () => writtenRows.length > 0
      ? new File([serializeBatchExportListCsv(writtenRows)], BATCH_EXPORT_LIST_FILE_NAME, { type: 'text/csv;charset=utf-8' })
      : null
    : undefined;
  const downloadsDeliverer = destination.kind === 'downloads'
    ? createDownloadsDeliverer(downloadBlob, {
      plannedNames,
      ...(settings.includeExportListCsv ? { onFileWritten: recordWritten, buildManifest } : {}),
    })
    : null;
  const delivery = destination.kind === 'downloads'
    ? { download: downloadsDeliverer!.download }
    : {
      delivery: {
        kind: destination.kind,
        open: async () => {
          const deliveryOptions = settings.includeExportListCsv
            ? { onFileWritten: recordWritten, buildManifest }
            : undefined;
          return destination.kind === 'folder'
            ? createFolderDelivery(destination.directory, { ...deliveryOptions, plannedNames })
            : createZipDelivery(project.name, deliveryOptions);
        },
      },
    };
  const outcome = await runBatch(
    project,
    scope,
    refs,
    {
      planFileNames: () => [...plan],
      prepareAhead: destination.kind !== 'downloads' && longEdge !== null && longEdge <= 2048,
      resolveFile: async (ref, current) => {
        const plannedName = plannedById.get(ref.id) ?? ref.title;
        const detailed = await exportConfiguredProjectPhotoDetailed(
          ref, plannedName, settings, resolveDocumentFile, current,
        );
        if (!detailed) return null;
        const meta = {
          sku: ref.product?.sku ?? ref.product?.handle ?? '',
          width: detailed.width,
          height: detailed.height,
        };
        resolvedByFile.set(detailed.file, meta);
        resolvedByPlannedName.set(plannedName, meta);
        return detailed.file;
      },
      ...delivery,
    },
    request,
    progress,
  );
  if (!downloadsDeliverer || !outcome || !settings.includeExportListCsv || outcome.summary.succeeded === 0) {
    return outcome;
  }
  if (outcome.termination === 'stopped' || !request.current() || !outcome.current()) {
    return { ...outcome, manifestIssue: 'stopped' };
  }
  try {
    downloadsDeliverer.finish();
  } catch {
    return { ...outcome, manifestIssue: 'failed' };
  }
  return outcome;
}
