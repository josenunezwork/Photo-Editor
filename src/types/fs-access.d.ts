// Ambient typings for the File System Access API surface that our configured
// `lib` set (DOM, DOM.Iterable, ES2020 — see tsconfig.json) does not ship.
//
// The base handle interfaces (FileSystemHandle / FileSystemFileHandle /
// FileSystemDirectoryHandle) already live in lib.dom.d.ts, so the blocks below
// are *augmentations* via declaration merging, not re-declarations:
//   - queryPermission/requestPermission on FileSystemHandle (permission re-grant),
//   - the async-iterator members (values/entries/keys) on
//     FileSystemDirectoryHandle — these live in lib.dom.asynciterable.d.ts,
//     which is outside our lib set, hence spelled out here,
//   - showOpenFilePicker/showDirectoryPicker on Window (open + folder import),
//   - getAsFileSystemHandle on DataTransferItem (drop captures handles).
//
// Everything is declared optional (`?`) so callers must feature-detect before
// use, matching the repo's typeof-guard idiom (eyeDropper.ts, encode.ts). This
// file has no imports/exports so it stays a global script and merges cleanly.

interface FileSystemHandlePermissionDescriptor {
  mode?: 'read' | 'readwrite';
}

interface FileSystemHandle {
  queryPermission?(
    descriptor?: FileSystemHandlePermissionDescriptor,
  ): Promise<PermissionState>;
  requestPermission?(
    descriptor?: FileSystemHandlePermissionDescriptor,
  ): Promise<PermissionState>;
}

interface FileSystemFileHandle {
  createWritable?(): Promise<FileSystemWritableFileStream>;
}

interface FileSystemWritableFileStream {
  write(data: BufferSource | Blob | string): Promise<void>;
  close(): Promise<void>;
  abort?(reason?: unknown): Promise<void>;
}

interface FileSystemDirectoryHandle {
  values(): AsyncIterableIterator<FileSystemFileHandle | FileSystemDirectoryHandle>;
  entries(): AsyncIterableIterator<
    [string, FileSystemFileHandle | FileSystemDirectoryHandle]
  >;
  keys(): AsyncIterableIterator<string>;
  [Symbol.asyncIterator](): AsyncIterableIterator<
    [string, FileSystemFileHandle | FileSystemDirectoryHandle]
  >;
}

interface FilePickerAcceptType {
  description?: string;
  accept: Record<string, string | string[]>;
}

interface OpenFilePickerOptions {
  multiple?: boolean;
  excludeAcceptAllOption?: boolean;
  types?: FilePickerAcceptType[];
  id?: string;
  startIn?: FileSystemHandle | string;
}

interface SaveFilePickerOptions {
  suggestedName?: string;
  excludeAcceptAllOption?: boolean;
  types?: FilePickerAcceptType[];
  id?: string;
  startIn?: FileSystemHandle | string;
}

interface DirectoryPickerOptions {
  id?: string;
  mode?: 'read' | 'readwrite';
  startIn?: FileSystemHandle | string;
}

interface Window {
  showOpenFilePicker?(
    options?: OpenFilePickerOptions,
  ): Promise<FileSystemFileHandle[]>;
  showDirectoryPicker?(
    options?: DirectoryPickerOptions,
  ): Promise<FileSystemDirectoryHandle>;
}

interface DataTransferItem {
  getAsFileSystemHandle?(): Promise<
    FileSystemFileHandle | FileSystemDirectoryHandle | null
  >;
}
