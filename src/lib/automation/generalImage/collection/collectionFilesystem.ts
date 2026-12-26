import { APP_SLUG } from '@/lib/brand';

/**
 * Browser-only collection destinations. Directory handles are device-local capabilities;
 * they must never enter a worker request, receipt, export or Cloud backup (ADR 0094).
 * A unique folder and absence checks prevent ordinary collisions. File System Access
 * has no atomic exclusive create, so an external writer can still race those checks.
 */
export interface CollectionFilesystem {
  readonly supported: boolean;
  pickDirectory(): Promise<FileSystemDirectoryHandle>;
  permission(directory: FileSystemDirectoryHandle): Promise<PermissionState>;
  requestPermission(directory: FileSystemDirectoryHandle): Promise<PermissionState>;
  hasEntry(directory: FileSystemDirectoryHandle, name: string): Promise<boolean>;
  createDirectory(directory: FileSystemDirectoryHandle, name: string): Promise<FileSystemDirectoryHandle>;
  createFile(directory: FileSystemDirectoryHandle, name: string): Promise<FileSystemFileHandle>;
  readFile(directory: FileSystemDirectoryHandle, name: string): Promise<File>;
  openWritable(file: FileSystemFileHandle): Promise<FileSystemWritableFileStream>;
}

export function createCollectionFilesystem(browser: Pick<Window, 'showDirectoryPicker'> | undefined): CollectionFilesystem {
  const picker = browser?.showDirectoryPicker;
  return {
    supported: typeof picker === 'function',
    async pickDirectory() {
      if (!picker) throw new Error('collection-directory-unsupported');
      return picker.call(browser, { id: 'gimpshop-collection-output', mode: 'readwrite' });
    },
    async permission(directory) {
      return directory.queryPermission?.({ mode: 'readwrite' }) ?? 'denied';
    },
    async requestPermission(directory) {
      return directory.requestPermission?.({ mode: 'readwrite' }) ?? 'denied';
    },
    async hasEntry(directory, name) {
      try { await directory.getFileHandle(name); return true; }
      catch (error) {
        if (error instanceof DOMException && error.name === 'NotFoundError') return false;
        if (error instanceof DOMException && error.name === 'TypeMismatchError') return true;
        throw error;
      }
    },
    createDirectory: (directory, name) => directory.getDirectoryHandle(name, { create: true }),
    createFile: (directory, name) => directory.getFileHandle(name, { create: true }),
    async readFile(directory, name) { return (await directory.getFileHandle(name)).getFile(); },
    async openWritable(file) {
      if (!file.createWritable) throw new Error('collection-writable-unsupported');
      return file.createWritable();
    },
  };
}

export interface CollectionDestinationBinding {
  readonly projectId: string;
  readonly projectIncarnation: string;
  readonly collectionId: string;
  readonly generation: number;
}

/** This record belongs only in the Library's local handle store. */
export interface CollectionDestinationRecord {
  readonly binding: CollectionDestinationBinding;
  readonly destinationId: string;
  readonly folderName: string;
  readonly directory: FileSystemDirectoryHandle;
}

export interface CollectionOutputEntry {
  readonly destinationId: string;
  readonly fileName: string;
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const uuidPattern = new RegExp(`^${UUID}$`);
/** A folder keeps the app's name of the day it was made. */
const folderPattern = new RegExp(`^[a-z0-9-]+-collection-${UUID}$`);
const filePattern = new RegExp(`^image-([0-9]{4})-${UUID}\\.png$`);

function nonce(value: string): string {
  if (!uuidPattern.test(value)) throw new Error('collection-invalid-nonce');
  return value;
}

export function validCollectionDestination(record: CollectionDestinationRecord): boolean {
  return folderPattern.test(record.folderName) && uuidPattern.test(record.destinationId)
    && record.directory.kind === 'directory' && record.directory.name === record.folderName
    && Number.isSafeInteger(record.binding.generation) && record.binding.generation >= 0;
}

export function validCollectionOutputEntry(entry: CollectionOutputEntry, destinationId: string): boolean {
  const match = filePattern.exec(entry.fileName);
  return entry.destinationId === destinationId && match !== null && Number(match[1]) >= 1 && Number(match[1]) <= 500;
}

export function planCollectionOutputEntry(destinationId: string, ordinal: number, randomUUID: () => string = () => crypto.randomUUID()): CollectionOutputEntry {
  if (!uuidPattern.test(destinationId) || !Number.isSafeInteger(ordinal) || ordinal < 1 || ordinal > 500) {
    throw new Error('collection-invalid-output-plan');
  }
  return Object.freeze({ destinationId, fileName: `image-${String(ordinal).padStart(4, '0')}-${nonce(randomUUID())}.png` });
}

/** Invoke directly from the destination button's user gesture, never on surface mount. */
export async function grantCollectionDestination(
  filesystem: CollectionFilesystem,
  binding: CollectionDestinationBinding,
  persist: (record: CollectionDestinationRecord) => Promise<void>,
  assertCurrent: () => Promise<void>,
  randomUUID: () => string = () => crypto.randomUUID(),
): Promise<CollectionDestinationRecord> {
  // Keep the picker before the first await so transient user activation is retained.
  const selected = filesystem.pickDirectory();
  const parent = await selected;
  await assertCurrent();
  if (await filesystem.permission(parent) !== 'granted') throw new Error('collection-destination-permission');
  const destinationId = nonce(randomUUID());
  const folderName = `${APP_SLUG}-collection-${destinationId}`;
  if (await filesystem.hasEntry(parent, folderName)) throw new Error('collection-destination-exists');
  await assertCurrent();
  const directory = await filesystem.createDirectory(parent, folderName);
  const record: CollectionDestinationRecord = Object.freeze({ binding: Object.freeze({ ...binding }), destinationId, folderName, directory });
  if (!validCollectionDestination(record)) throw new Error('collection-invalid-destination');
  await assertCurrent();
  await persist(record);
  return record;
}

/** Read-only inspection never requests permission or invokes a native picker. */
export async function inspectCollectionDestination(filesystem: CollectionFilesystem, destination: CollectionDestinationRecord | null): Promise<'unsupported' | 'missing' | PermissionState> {
  if (!filesystem.supported) return 'unsupported';
  if (!destination || !validCollectionDestination(destination)) return 'missing';
  return filesystem.permission(destination.directory);
}

/** Invoke only from an explicit permission-renewal gesture. */
export function renewCollectionDestinationPermission(filesystem: CollectionFilesystem, destination: CollectionDestinationRecord): Promise<PermissionState> {
  if (!validCollectionDestination(destination)) return Promise.reject(new Error('collection-invalid-destination'));
  return filesystem.requestPermission(destination.directory);
}
