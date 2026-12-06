import { downloadBlob } from '@/lib/export/encode';
import { batchExportPrepareWindow } from '@/lib/export/exportEncodePool';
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

import { BATCH_EXPORT_AUDIT_FILE_NAME, buildExportAuditCsv, type BatchExportAuditContext } from './batchExportAudit';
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
  const manifestNames = options?.manifestNames ?? (options?.buildManifests
    ? [BATCH_EXPORT_LIST_FILE_NAME, BATCH_EXPORT_AUDIT_FILE_NAME]
    : options?.buildManifest ? [BATCH_EXPORT_LIST_FILE_NAME] : []);
  manifestNames.forEach(name => reserved.add(nameKey(name)));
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
      for (const manifest of resolveManifests(options)) {
        const actualManifestName = reserveUniqueName(manifest.name, seen);
        const namedManifest =
          manifest.name === actualManifestName
            ? manifest
            : new File([manifest], actualManifestName, { type: manifest.type });
        downloadFn(namedManifest, actualManifestName);
      }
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
      for (const manifest of resolveManifests(options)) {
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
  readonly auditContext?: BatchExportAuditContext;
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
  type ResolvedPhoto = Omit<BatchExportListRow, 'fileName'> & { readonly refId: string };
  const resolvedByFile = new WeakMap<File, ResolvedPhoto>();
  const resolvedByPlannedName = new Map<string, ResolvedPhoto>();
  const writtenRows: BatchExportListRow[] = [];
  const written = new Map<string, string>();
  const auditContext = settings.includeExportAuditCsv === true ? input.auditContext : undefined;
  const manifestNames = [
    ...(settings.includeExportListCsv ? [BATCH_EXPORT_LIST_FILE_NAME] : []),
    ...(auditContext ? [BATCH_EXPORT_AUDIT_FILE_NAME] : []),
  ];
  const recordWritten = (plannedName: string, actualName: string, file?: File) => {
    const meta = (file ? resolvedByFile.get(file) : undefined) ?? resolvedByPlannedName.get(plannedName);
    if (!meta) return;
    const { refId, sku, width, height } = meta;
    if (settings.includeExportListCsv) writtenRows.push({ fileName: actualName, sku, width, height });
    if (auditContext) written.set(refId, actualName);
  };
  const buildManifests = () => {
    const csv = { type: 'text/csv;charset=utf-8' };
    const manifests: File[] = [];
    if (writtenRows.length > 0) {
      manifests.push(new File([serializeBatchExportListCsv(writtenRows)], BATCH_EXPORT_LIST_FILE_NAME, csv));
    }
    if (auditContext && written.size > 0) {
      manifests.push(new File([buildExportAuditCsv({ ...auditContext, written })], BATCH_EXPORT_AUDIT_FILE_NAME, csv));
    }
    return manifests;
  };
  const deliveryOptions = manifestNames.length > 0
    ? { onFileWritten: recordWritten, buildManifests, manifestNames }
    : undefined;
  const downloadsDeliverer = destination.kind === 'downloads'
    ? createDownloadsDeliverer(downloadBlob, {
      plannedNames,
      ...deliveryOptions,
    })
    : null;
  const delivery = destination.kind === 'downloads'
    ? { download: downloadsDeliverer!.download }
    : {
      delivery: {
        kind: destination.kind,
        open: () => destination.kind === 'folder'
          ? createFolderDelivery(destination.directory, { ...deliveryOptions, plannedNames })
          : createZipDelivery(project.name, deliveryOptions),
      },
    };
  // Downloads hand files to the browser one by one, so it gains nothing from preparing ahead.
  const prepareWindow = destination.kind === 'downloads' ? 0 : batchExportPrepareWindow(longEdge);
  const outcome = await runBatch(
    project,
    scope,
    refs,
    {
      planFileNames: () => [...plan],
      prepareAhead: prepareWindow > 0,
      ...(prepareWindow > 0 ? { prepareWindow } : {}),
      resolveFile: async (ref, current) => {
        const plannedName = plannedById.get(ref.id) ?? ref.title;
        const detailed = await exportConfiguredProjectPhotoDetailed(
          ref, plannedName, settings, resolveDocumentFile, current,
        );
        if (!detailed) return null;
        if (deliveryOptions) {
          const meta = {
            refId: ref.id,
            sku: ref.product?.sku ?? ref.product?.handle ?? '',
            width: detailed.width,
            height: detailed.height,
          };
          resolvedByFile.set(detailed.file, meta);
          resolvedByPlannedName.set(plannedName, meta);
        }
        return detailed.file;
      },
      ...delivery,
    },
    request,
    progress,
  );
  if (!downloadsDeliverer || !outcome || !deliveryOptions || outcome.summary.succeeded === 0) {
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
