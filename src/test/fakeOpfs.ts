/** The browser's private file storage in memory, for tests of what is stored there. Handles are plain, so fake-indexeddb can clone them. */
export interface FakeOpfs {
  readonly getDirectory: () => Promise<FileSystemDirectoryHandle>;
  /** Writes `folder/name`; `lastModified` defaults to long ago. */
  readonly write: (folder: string, name: string, lastModified?: number) => void;
  /** Every file as `folder/name`, sorted. */
  readonly files: () => string[];
  /** Files whose removal the browser refuses, as `folder/name`. */
  readonly locked: Set<string>;
  /** Called before each removal. */
  onRemove?: () => void;
}

export function createFakeOpfs(): FakeOpfs {
  const folders = new Map<string, Map<string, number>>();
  const locked = new Set<string>();
  const missing = () => new DOMException('Not found.', 'NotFoundError');
  const directory = (folder: string) => {
    const files = folders.get(folder)!;
    return {
      kind: 'directory', name: folder,
      async *keys() { yield* [...files.keys()]; },
      async getFileHandle(name: string) {
        if (!files.has(name)) throw missing();
        return { kind: 'file', name, getFile: async () => new File(['x'], name, { lastModified: files.get(name)! }) };
      },
      async removeEntry(name: string) {
        opfs.onRemove?.();
        if (!files.has(name)) throw missing();
        if (locked.has(`${folder}/${name}`)) throw new DOMException('In use.', 'NoModificationAllowedError');
        files.delete(name);
      },
    };
  };
  const root = {
    async *keys() { yield* [...folders.keys()]; },
    async getDirectoryHandle(name: string) {
      if (!folders.has(name)) throw missing();
      return directory(name);
    },
  };
  const opfs: FakeOpfs = {
    getDirectory: async () => root as unknown as FileSystemDirectoryHandle,
    write(folder, name, lastModified = 1_000) {
      if (!folders.has(folder)) folders.set(folder, new Map());
      folders.get(folder)!.set(name, lastModified);
    },
    files: () => [...folders].flatMap(([folder, files]) => [...files.keys()].map(name => `${folder}/${name}`)).sort(),
    locked,
  };
  return opfs;
}
