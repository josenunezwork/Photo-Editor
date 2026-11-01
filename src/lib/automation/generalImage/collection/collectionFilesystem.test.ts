import { describe, expect, it, vi } from 'vitest';
import { createCollectionFilesystem, grantCollectionDestination, inspectCollectionDestination, planCollectionOutputEntry, validCollectionOutputEntry } from './collectionFilesystem';

const id = '11111111-1111-4111-8111-111111111111';
const binding = { projectId: 'project', projectIncarnation: 'incarnation', collectionId: 'collection', generation: 1 };

describe('browser collection destination authority', () => {
  it('separates passive inspection from picker and permission renewal', async () => {
    const picker = vi.fn();
    const filesystem = createCollectionFilesystem({ showDirectoryPicker: picker });
    expect(await inspectCollectionDestination(filesystem, null)).toBe('missing');
    expect(picker).not.toHaveBeenCalled();
  });

  it('reports unsupported without opening anything', async () => {
    expect(await inspectCollectionDestination(createCollectionFilesystem(undefined), null)).toBe('unsupported');
  });

  it('calls the picker synchronously in the gesture and persists only a new child', async () => {
    const child = { kind: 'directory', name: `gimpshop-collection-${id}` } as FileSystemDirectoryHandle;
    const parent = {
      queryPermission: vi.fn(async () => 'granted'),
      getFileHandle: vi.fn(async () => { throw new DOMException('missing', 'NotFoundError'); }),
      getDirectoryHandle: vi.fn(async () => child),
    } as unknown as FileSystemDirectoryHandle;
    const picker = vi.fn(async () => parent);
    const persist = vi.fn(async () => undefined);
    const promise = grantCollectionDestination(createCollectionFilesystem({ showDirectoryPicker: picker }), binding, persist, async () => undefined, () => id);
    expect(picker).toHaveBeenCalledOnce();
    const record = await promise;
    expect(record.directory).toBe(child);
    expect(record.directory).not.toBe(parent);
    expect(parent.getDirectoryHandle).toHaveBeenCalledWith(record.folderName, { create: true });
    expect(persist).toHaveBeenCalledWith(record);
  });

  it('treats a same-named directory as occupied', async () => {
    const directory = { getFileHandle: vi.fn(async () => { throw new DOMException('directory', 'TypeMismatchError'); }) } as unknown as FileSystemDirectoryHandle;
    expect(await createCollectionFilesystem(undefined).hasEntry(directory, `gimpshop-collection-${id}`)).toBe(true);
  });

  it('limits planned names to fresh bounded PNG entries without source names or paths', () => {
    const entry = planCollectionOutputEntry(id, 500, () => id);
    expect(entry.fileName).toBe(`image-0500-${id}.png`);
    expect(validCollectionOutputEntry({ ...entry, fileName: '../source.png' }, id)).toBe(false);
    expect(() => planCollectionOutputEntry(id, 501, () => id)).toThrow();
    expect(() => planCollectionOutputEntry(id, 1, () => '../source')).toThrow();
  });
});
