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
  readonly onFileWritten?: (plannedName: string, actualName: string) => void;
  readonly buildManifest?: () => File | null;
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
                if (notifyWritten) options?.onFileWritten?.(fileName, name);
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
      const ok = await zip.add(name, file, current);
      if (ok) {
        writtenNames.add(nameKey(name));
        options?.onFileWritten?.(name, name);
      }
      return ok;
    },
    async finish(current) {
      if (!current()) return false;
      const manifest = options?.buildManifest?.();
      if (manifest) {
        const dot = manifest.name.lastIndexOf('.');
        const stem = dot >= 0 ? manifest.name.slice(0, dot) : manifest.name;
        const extension = dot >= 0 ? manifest.name.slice(dot) : '';
        let manifestName = manifest.name;
        for (let suffix = 2; writtenNames.has(nameKey(manifestName)); suffix += 1) {
          manifestName = `${stem}-${suffix.toString()}${extension}`;
        }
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
