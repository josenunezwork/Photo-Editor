/** A folder on disk for tests: a write shows only once it is closed, as the browser does it. */
export class Disk {
  readonly files = new Map<string, Uint8Array>();
  /** The space left for one write. */
  room = Infinity;
  /** How often a file's contents were read. */
  reads = 0;
  /** Files whose contents cannot be read now, as a cloud file while offline. */
  readonly unreadable = new Set<string>();
  /** The drive answers nothing any more. */
  silent = false;
  private readonly dates = new Map<string, number>();
  private readonly folders = new Set<string>(['']);
  private clock = 1;

  put(path: string, text: string): void {
    const parts = path.split('/').slice(1, -1);
    parts.forEach((_, index) => this.folders.add(`/${parts.slice(0, index + 1).join('/')}`));
    this.write(path, new TextEncoder().encode(text));
  }
  private write(path: string, bytes: Uint8Array): void { this.files.set(path, bytes); this.dates.set(path, this.clock += 1); }

  directory(path = ''): FileSystemDirectoryHandle {
    const { files, folders } = this;
    const at = (name: string) => `${path}/${name}`;
    const missing = () => new DOMException('Not found.', 'NotFoundError');
    const otherKind = () => new DOMException('Another kind.', 'TypeMismatchError');
    const file = (name: string) => ({
      kind: 'file', name,
      getFile: async () => {
        const bytes = this.files.get(at(name));
        if (!bytes) throw missing();
        const found = new File([bytes as Uint8Array<ArrayBuffer>], name, { lastModified: this.dates.get(at(name)) ?? 0 });
        const read = found.arrayBuffer.bind(found);
        const readText = found.text.bind(found);
        const refuse = () => Promise.reject(new DOMException('Offline.', 'NotReadableError'));
        found.arrayBuffer = () => { this.reads += 1; return this.unreadable.has(at(name)) ? refuse() : read(); };
        found.text = () => this.unreadable.has(at(name)) ? refuse() : readText();
        return found;
      },
      createWritable: async () => {
        let next = new Uint8Array();
        return {
          write: async (bytes: Uint8Array<ArrayBuffer>) => { if (bytes.length > this.room) throw new DOMException('Full.', 'QuotaExceededError'); next = bytes; },
          close: async () => { this.write(at(name), next); },
          abort: async () => undefined,
        };
      },
    });
    return {
      kind: 'directory', name: path.slice(path.lastIndexOf('/') + 1), path,
      isSameEntry: async (other: { path?: string }) => other.path === path,
      keys: async function* () {
        const inside = [...files.keys(), ...folders].filter(entry => entry.startsWith(`${path}/`)).map(entry => entry.slice(path.length + 1).split('/')[0]!);
        yield* new Set(inside);
      },
      getDirectoryHandle: async (name: string, options?: { create?: boolean }) => {
        if (this.silent) await new Promise(() => undefined);
        if (this.files.has(at(name))) throw otherKind();
        if (!this.folders.has(at(name))) { if (!options?.create) throw missing(); this.folders.add(at(name)); }
        return this.directory(at(name));
      },
      getFileHandle: async (name: string, options?: { create?: boolean }) => {
        if (this.silent) await new Promise(() => undefined);
        if (this.folders.has(at(name))) throw otherKind();
        if (!this.files.has(at(name))) { if (!options?.create) throw missing(); this.write(at(name), new Uint8Array()); }
        return file(name);
      },
      removeEntry: async (name: string) => { if (!this.files.delete(at(name))) throw missing(); },
    } as unknown as FileSystemDirectoryHandle;
  }
}
