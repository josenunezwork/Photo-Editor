import { describe, expect, it, vi } from 'vitest';

import {
  FileHandleWriteError,
  ensureReadPermission,
  ensureReadWritePermission,
  getHandleFromDataTransferItem,
  isFsAccessAbort,
  listOpenableFilesInDirectory,
  pickDirectory,
  pickOpenFile,
  pickOpenFiles,
  pickSaveFile,
  isFsAccessGestureRefusal,
  supportsDirectoryPicker,
  supportsFileSystemAccess,
  supportsSaveFilePicker,
  writeFileHandle,
} from './fsAccess';

// ---- fakes (Node vitest env has no DOM; inject structural stand-ins) ---------

function fakeFile(name: string): File {
  return { name, size: name.length } as unknown as File;
}

function fileHandle(name: string): FileSystemFileHandle {
  return {
    kind: 'file',
    name,
    getFile: () => Promise.resolve(fakeFile(name)),
  } as unknown as FileSystemFileHandle;
}

function dirHandle(
  name: string,
  entries: Array<FileSystemFileHandle | FileSystemDirectoryHandle>,
): FileSystemDirectoryHandle {
  return {
    kind: 'directory',
    name,
    async *values() {
      for (const entry of entries) {
        yield entry;
      }
    },
  } as unknown as FileSystemDirectoryHandle;
}

function abortError(): Error {
  const error = new Error('user cancelled');
  error.name = 'AbortError';
  return error;
}

// ---- feature detection -------------------------------------------------------

describe('supportsFileSystemAccess / supportsDirectoryPicker', () => {
  it('are false when the API is absent (Safari/Firefox path)', () => {
    expect(supportsFileSystemAccess({})).toBe(false);
    expect(supportsDirectoryPicker({})).toBe(false);
  });

  it('are false with the ambient (undefined) window in the Node test env', () => {
    expect(supportsFileSystemAccess()).toBe(false);
    expect(supportsDirectoryPicker()).toBe(false);
  });

  it('are true when the matching picker exists', () => {
    expect(supportsFileSystemAccess({ showOpenFilePicker: vi.fn() })).toBe(true);
    expect(supportsDirectoryPicker({ showDirectoryPicker: vi.fn() })).toBe(true);
  });

  it('are independent — one picker present does not imply the other', () => {
    expect(supportsDirectoryPicker({ showOpenFilePicker: vi.fn() })).toBe(false);
    expect(supportsFileSystemAccess({ showDirectoryPicker: vi.fn() })).toBe(false);
  });
});

// ---- pickOpenFile ------------------------------------------------------------

describe('pickOpenFile', () => {
  it('returns null when unsupported', async () => {
    expect(await pickOpenFile(undefined, {})).toBeNull();
  });

  it('resolves the picked file paired with its handle', async () => {
    const handle = fileHandle('photo.png');
    const showOpenFilePicker = vi.fn().mockResolvedValue([handle]);
    const result = await pickOpenFile(undefined, { showOpenFilePicker });

    expect(result?.handle).toBe(handle);
    expect(result?.file.name).toBe('photo.png');
  });

  it('forwards accept types and forces a single selection', async () => {
    const showOpenFilePicker = vi.fn().mockResolvedValue([fileHandle('a.jpg')]);
    const types: FilePickerAcceptType[] = [
      { description: 'Images', accept: { 'image/*': ['.png', '.jpg'] } },
    ];
    await pickOpenFile(types, { showOpenFilePicker });

    expect(showOpenFilePicker).toHaveBeenCalledTimes(1);
    expect(showOpenFilePicker).toHaveBeenCalledWith(
      expect.objectContaining({ multiple: false, types }),
    );
  });

  it('omits the types option when no accept types are given', async () => {
    const showOpenFilePicker = vi.fn().mockResolvedValue([fileHandle('a.jpg')]);
    await pickOpenFile([], { showOpenFilePicker });

    expect(showOpenFilePicker).toHaveBeenCalledWith(
      expect.objectContaining({ types: undefined }),
    );
  });

  it('returns null when the user cancels the picker', async () => {
    const showOpenFilePicker = vi.fn().mockRejectedValue(abortError());
    expect(await pickOpenFile(undefined, { showOpenFilePicker })).toBeNull();
  });

  it('propagates non-cancel errors', async () => {
    const showOpenFilePicker = vi.fn().mockRejectedValue(new Error('disk on fire'));
    await expect(pickOpenFile(undefined, { showOpenFilePicker })).rejects.toThrow(
      'disk on fire',
    );
  });
});

// ---- pickOpenFiles -----------------------------------------------------------

describe('pickOpenFiles', () => {
  it('returns null when unsupported', async () => {
    expect(await pickOpenFiles(undefined, {})).toBeNull();
  });

  it('resolves every picked file paired with its handle', async () => {
    const handles = [fileHandle('a.png'), fileHandle('b.jpg')];
    const showOpenFilePicker = vi.fn().mockResolvedValue(handles);
    const result = await pickOpenFiles(undefined, { showOpenFilePicker });

    expect(result?.map((picked) => picked.file.name)).toEqual(['a.png', 'b.jpg']);
    expect(result?.[0]?.handle).toBe(handles[0]);
  });

  it('requests a multiple selection', async () => {
    const showOpenFilePicker = vi.fn().mockResolvedValue([fileHandle('a.jpg')]);
    await pickOpenFiles(undefined, { showOpenFilePicker });

    expect(showOpenFilePicker).toHaveBeenCalledWith(
      expect.objectContaining({ multiple: true }),
    );
  });

  it('returns null when the user cancels the picker', async () => {
    const showOpenFilePicker = vi.fn().mockRejectedValue(abortError());
    expect(await pickOpenFiles(undefined, { showOpenFilePicker })).toBeNull();
  });

  it('propagates non-cancel errors', async () => {
    const showOpenFilePicker = vi.fn().mockRejectedValue(new Error('disk on fire'));
    await expect(pickOpenFiles(undefined, { showOpenFilePicker })).rejects.toThrow(
      'disk on fire',
    );
  });
});

// ---- pickDirectory -----------------------------------------------------------

describe('pickDirectory', () => {
  it('returns null when unsupported', async () => {
    expect(await pickDirectory({})).toBeNull();
  });

  it('resolves the directory handle in read mode', async () => {
    const handle = dirHandle('album', []);
    const showDirectoryPicker = vi.fn().mockResolvedValue(handle);
    expect(await pickDirectory({ showDirectoryPicker })).toBe(handle);
    expect(showDirectoryPicker).toHaveBeenCalledWith({ mode: 'read' });
  });

  it('returns null when the user cancels', async () => {
    const showDirectoryPicker = vi.fn().mockRejectedValue(abortError());
    expect(await pickDirectory({ showDirectoryPicker })).toBeNull();
  });

  it('propagates non-cancel errors', async () => {
    const showDirectoryPicker = vi.fn().mockRejectedValue(new Error('nope'));
    await expect(pickDirectory({ showDirectoryPicker })).rejects.toThrow('nope');
  });
});

// ---- listOpenableFilesInDirectory -------------------------------------------

const isOpenable = (name: string): boolean => /\.(png|jpg)$/i.test(name);

describe('listOpenableFilesInDirectory', () => {
  it('returns only files that pass the isOpenable filter', async () => {
    const root = dirHandle('root', [
      fileHandle('keep.png'),
      fileHandle('notes.txt'),
      fileHandle('keep2.jpg'),
    ]);
    const files = await listOpenableFilesInDirectory(root, isOpenable);

    expect(files.map((f) => f.path)).toEqual(['keep.png', 'keep2.jpg']);
    expect(files[0].handle.name).toBe('keep.png');
    expect(files[0].file.name).toBe('keep.png');
  });

  it('descends sub-directories and records slash-joined relative paths', async () => {
    const nested = dirHandle('sub', [fileHandle('deep.png')]);
    const root = dirHandle('root', [fileHandle('top.png'), nested]);
    const files = await listOpenableFilesInDirectory(root, isOpenable, {
      maxDepth: 2,
    });

    expect(files.map((f) => f.path)).toEqual(['top.png', 'sub/deep.png']);
  });

  it('respects maxDepth — a level-3 file is skipped when maxDepth is 2', async () => {
    const level3 = dirHandle('c', [fileHandle('tooDeep.png')]);
    const level2 = dirHandle('b', [fileHandle('ok.png'), level3]);
    const root = dirHandle('a', [level2]);
    const files = await listOpenableFilesInDirectory(root, isOpenable, {
      maxDepth: 2,
    });

    expect(files.map((f) => f.path)).toEqual(['b/ok.png']);
  });

  it('honors maxDepth of 1 by not descending at all', async () => {
    const nested = dirHandle('sub', [fileHandle('deep.png')]);
    const root = dirHandle('root', [fileHandle('top.png'), nested]);
    const files = await listOpenableFilesInDirectory(root, isOpenable, {
      maxDepth: 1,
    });

    expect(files.map((f) => f.path)).toEqual(['top.png']);
  });

  it('stops collecting once maxFiles is reached', async () => {
    const root = dirHandle('root', [
      fileHandle('1.png'),
      fileHandle('2.png'),
      fileHandle('3.png'),
    ]);
    const files = await listOpenableFilesInDirectory(root, isOpenable, {
      maxFiles: 2,
    });

    expect(files.map((f) => f.path)).toEqual(['1.png', '2.png']);
  });

  it('returns empty for maxFiles of 0 without iterating', async () => {
    const values = vi.fn();
    const root = { kind: 'directory', name: 'root', values } as unknown as
      FileSystemDirectoryHandle;
    expect(
      await listOpenableFilesInDirectory(root, isOpenable, { maxFiles: 0 }),
    ).toEqual([]);
    expect(values).not.toHaveBeenCalled();
  });

  it('returns empty when the handle cannot be iterated', async () => {
    const root = { kind: 'directory', name: 'root' } as unknown as
      FileSystemDirectoryHandle;
    expect(await listOpenableFilesInDirectory(root, isOpenable)).toEqual([]);
  });
});

// ---- ensureReadPermission ----------------------------------------------------

describe('ensureReadPermission', () => {
  it('returns true and never prompts when permission is already granted', async () => {
    const queryPermission = vi.fn().mockResolvedValue('granted');
    const requestPermission = vi.fn();
    const handle = { queryPermission, requestPermission } as unknown as
      FileSystemHandle;

    expect(await ensureReadPermission(handle)).toBe(true);
    expect(queryPermission).toHaveBeenCalledWith({ mode: 'read' });
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it('queries first, then requests, and returns true when granted', async () => {
    const order: string[] = [];
    const queryPermission = vi.fn(async () => {
      order.push('query');
      return 'prompt';
    });
    const requestPermission = vi.fn(async () => {
      order.push('request');
      return 'granted';
    });
    const handle = { queryPermission, requestPermission } as unknown as
      FileSystemHandle;

    expect(await ensureReadPermission(handle)).toBe(true);
    expect(order).toEqual(['query', 'request']);
    expect(requestPermission).toHaveBeenCalledWith({ mode: 'read' });
  });

  it('returns false when the user denies the request', async () => {
    const handle = {
      queryPermission: vi.fn().mockResolvedValue('prompt'),
      requestPermission: vi.fn().mockResolvedValue('denied'),
    } as unknown as FileSystemHandle;

    expect(await ensureReadPermission(handle)).toBe(false);
  });

  it('returns false when not granted and no request API exists', async () => {
    const handle = {
      queryPermission: vi.fn().mockResolvedValue('prompt'),
    } as unknown as FileSystemHandle;

    expect(await ensureReadPermission(handle)).toBe(false);
  });

  it('returns true when the permission API is absent (cannot gate)', async () => {
    const handle = { kind: 'file', name: 'x.png' } as unknown as FileSystemHandle;
    expect(await ensureReadPermission(handle)).toBe(true);
  });
});

describe('ensureReadWritePermission / writeFileHandle', () => {
  it('requests readwrite permission when it is not already granted', async () => {
    const requestPermission = vi.fn().mockResolvedValue('granted');
    const handle = {
      ...fileHandle('draft.gimpshop'),
      queryPermission: vi.fn().mockResolvedValue('prompt'),
      requestPermission,
    };

    await expect(ensureReadWritePermission(handle)).resolves.toBe(true);
    expect(requestPermission).toHaveBeenCalledWith({ mode: 'readwrite' });
  });

  it('requires close success before reporting a file write', async () => {
    const close = vi.fn().mockResolvedValue(undefined);
    const write = vi.fn().mockResolvedValue(undefined);
    const handle = { ...fileHandle('draft.gimpshop'), createWritable: vi.fn().mockResolvedValue({ write, close }) };

    await expect(writeFileHandle(handle, new Uint8Array([1, 2]))).resolves.toBeUndefined();
    expect(new Uint8Array(write.mock.calls[0]?.[0] as ArrayBuffer)).toEqual(new Uint8Array([1, 2]));
    expect(close).toHaveBeenCalledOnce();
  });

  it('does not hide a writable close failure', async () => {
    const abort = vi.fn().mockResolvedValue(undefined);
    const handle = {
      ...fileHandle('draft.gimpshop'),
      createWritable: vi.fn().mockResolvedValue({ write: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockRejectedValue(new Error('disk full')), abort }),
    };

    await expect(writeFileHandle(handle, new Uint8Array([1]))).rejects.toThrow('disk full');
    expect(abort).toHaveBeenCalledOnce();
  });

  it.each([
    ['create-writable', { createWritable: vi.fn().mockRejectedValue(new Error('locked')) }],
    ['write', { createWritable: vi.fn().mockResolvedValue({ write: vi.fn().mockRejectedValue(new Error('full')), close: vi.fn(), abort: vi.fn() }) }],
  ] as const)('reports the actionable %s failure stage', async (stage, overrides) => {
    const handle = { ...fileHandle('draft.gimpshop'), ...overrides } as FileSystemFileHandle;
    try {
      await writeFileHandle(handle, new Uint8Array([1]));
      throw new Error('expected write failure');
    } catch (error) {
      expect(error).toBeInstanceOf(FileHandleWriteError);
      expect((error as FileHandleWriteError).stage).toBe(stage);
    }
  });
});

// ---- getHandleFromDataTransferItem ------------------------------------------

describe('getHandleFromDataTransferItem', () => {
  it('returns null when the API is unavailable', async () => {
    const item = { kind: 'file' } as unknown as DataTransferItem;
    expect(await getHandleFromDataTransferItem(item)).toBeNull();
  });

  it('resolves the handle when present', async () => {
    const handle = fileHandle('drop.png');
    const item = {
      getAsFileSystemHandle: vi.fn().mockResolvedValue(handle),
    } as unknown as DataTransferItem;

    expect(await getHandleFromDataTransferItem(item)).toBe(handle);
  });

  it('returns null when the item yields no handle', async () => {
    const item = {
      getAsFileSystemHandle: vi.fn().mockResolvedValue(null),
    } as unknown as DataTransferItem;

    expect(await getHandleFromDataTransferItem(item)).toBeNull();
  });

  it('swallows errors and returns null', async () => {
    const item = {
      getAsFileSystemHandle: vi.fn().mockRejectedValue(new Error('boom')),
    } as unknown as DataTransferItem;

    expect(await getHandleFromDataTransferItem(item)).toBeNull();
  });
});

// ---- isFsAccessAbort ---------------------------------------------------------

describe('isFsAccessAbort', () => {
  it('recognizes the AbortError cancel case', () => {
    expect(isFsAccessAbort(abortError())).toBe(true);
  });

  it('is false for other errors and non-errors', () => {
    expect(isFsAccessAbort(new Error('boom'))).toBe(false);
    expect(isFsAccessAbort('nope')).toBe(false);
    expect(isFsAccessAbort(null)).toBe(false);
  });
});

describe('supportsSaveFilePicker / pickSaveFile', () => {
  const types = [{ description: 'GIMPshop documents', accept: { 'application/x-gimpshop': ['.gimpshop'] } }];
  const named = (name: string) => Object.assign(new Error(name), { name });

  it('returns the chosen handle and suggests the name', async () => {
    const chosen = fileHandle('chosen.gimpshop');
    const showSaveFilePicker = vi.fn().mockResolvedValue(chosen);

    expect(supportsSaveFilePicker({ showSaveFilePicker })).toBe(true);
    await expect(pickSaveFile('poster.gimpshop', types, { showSaveFilePicker })).resolves.toBe(chosen);
    expect(showSaveFilePicker).toHaveBeenCalledWith({ suggestedName: 'poster.gimpshop', excludeAcceptAllOption: true, types });
  });

  it('resolves null when unsupported or cancelled, and rethrows anything else', async () => {
    expect(supportsSaveFilePicker({})).toBe(false);
    await expect(pickSaveFile('a.gimpshop', types, {})).resolves.toBeNull();
    await expect(pickSaveFile('a.gimpshop', types, { showSaveFilePicker: () => Promise.reject(named('AbortError')) })).resolves.toBeNull();
    const refused = named('SecurityError');
    await expect(pickSaveFile('a.gimpshop', types, { showSaveFilePicker: () => Promise.reject(refused) })).rejects.toBe(refused);
    expect(isFsAccessGestureRefusal(refused)).toBe(true);
    expect(isFsAccessGestureRefusal(named('AbortError'))).toBe(false);
  });
});
