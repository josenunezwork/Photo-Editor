import type { Directory } from './delivery';

/** Only the gesture's freshly chosen directory enters this adapter; handles are never stored. */
export function browserDirectory(handle: FileSystemDirectoryHandle): Directory {
  return {
    values: () => handle.values(),
    getDirectoryHandle: async (name, options) => browserDirectory(await handle.getDirectoryHandle(name, options)),
    getFileHandle: async (name, options) => {
      const file = await handle.getFileHandle(name, options);
      return {
        getFile: () => file.getFile(),
        createWritable: async () => {
          if (!file.createWritable) throw new Error('write-unavailable');
          const writer = await file.createWritable();
          return { write: bytes => writer.write(bytes), close: () => writer.close(), abort: async () => { await writer.abort?.(); } };
        },
      };
    },
  };
}
