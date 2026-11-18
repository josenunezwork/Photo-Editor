import { downloadBlob } from '@/lib/export/encode';
import { batchExportBaseName, type ProjectExportWriter } from '@/lib/library/batchExport';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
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
    readonly plannedNames?: readonly string[];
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
  for await (const name of directory.keys()) names.add(nameKey(name));
  const writeToDirectory = async (
    file: File,
    fileName: string,
    current: () => boolean,
    notifyWritten: boolean,
  ): Promise<boolean> => {
    const write = async () => {
      const dot = fileName.lastIndexOf('.');
      const stem = dot >= 0 ? fileName.slice(0, dot) : fileName;
      const extension = dot >= 0 ? fileName.slice(dot) : '';
      let name = fileName;
      for (let suffix = 2; current(); suffix++) {
        const key = nameKey(name);
        if (!names.has(key) && !await occupied(directory, name)) {
          if (!current()) return false;
          const handle = await directory.getFileHandle(name, { create: true });
          names.add(key);
          if (!current()) return false;
          // The create call can return a file placed here since the lookup.
          const emptyFile = await handle.getFile();
          if (emptyFile.size === 0 && current()) {
            if (!handle.createWritable) throw new Error(COPY.folderWriteUnavailable);
            const lockOptions = { mode: 'exclusive', keepExistingData: false };
            const writer = await handle.createWritable(lockOptions);
            let closed = false;
            try {
              if (!current()) return false;
              await writer.write(file);
              if (!current()) return false;
              const checkEmpty = await handle.getFile();
              if (checkEmpty.size === 0 && current()) {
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
    return navigator.locks ? navigator.locks.request(FOLDER_LOCK, write) : write();
  };
  return {
    write: (file, fileName, current) => writeToDirectory(file, fileName, current, true),
    ...(options?.buildManifest
      ? {
          async finish(current) {
            if (!current()) return false;
            const manifest = options.buildManifest?.();
            if (manifest) {
              if (!await writeToDirectory(manifest, manifest.name, current, false)) return false;
            }
            return current();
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
  const root = await navigator.storage.getDirectory().catch(() => {
    throw new Error(COPY.zipStorageUnavailable);
  });
  const directory = await root.getDirectoryHandle(ZIP_STAGING_DIRECTORY, { create: true });
  await pruneStagedZips(directory);
  const tempName = `${Date.now()}-${crypto.randomUUID()}.zip`;
  const handle = await directory.getFileHandle(tempName, { create: true });
  const remove = () => directory.removeEntry(tempName).catch(() => {});
  const writer = await (async () => {
    try {
      if (!handle.createWritable) throw new Error(COPY.zipStorageUnavailable);
      return await handle.createWritable();
    } catch (error) {
      await remove();
      throw error;
    }
  })();
  let closed = false;
  let requested = false;
  const writtenNames = new Set<string>();
  const zip = createStoredZip({
    write: bytes => writer.write(bytes),
    rewind: async offset => {
      await writer.truncate(offset);
      await writer.seek(offset);
    },
  });
  return {
    async write(file, name, current) {
      const actualName = reserveUniqueName(name, writtenNames);
      const ok = await zip.add(actualName, file, current);
      if (ok) {
        options?.onFileWritten?.(name, actualName, file);
      } else {
        writtenNames.delete(nameKey(actualName));
      }
      return ok;
    },
    async finish(current) {
      if (!current()) return false;
      const manifest = options?.buildManifest?.();
      if (manifest) {
        const manifestName = reserveUniqueName(manifest.name, writtenNames);
        if (!await zip.add(manifestName, manifest, current)) return false;
      }
      await zip.finish();
      if (!current()) return false;
      await writer.close();
      closed = true;
      const archive = await handle.getFile();
      if (!current()) return false;
      downloadBlob(archive, `${batchExportBaseName(projectName)}.zip`);
      requested = true;
      return true;
    },
    async dispose() {
      if (!closed) await writer.abort?.().catch(() => {});
      // The download still reads the disk-backed File after the anchor click.
      if (!requested) await remove();
    },
  };
}
