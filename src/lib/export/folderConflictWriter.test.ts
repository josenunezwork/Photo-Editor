import { describe, expect, it } from 'vitest';

import type { BatchExportConflictPolicy } from '@/lib/library/batchExportSettings';

import {
  FOLDER_EXPORT_LOCK,
  FolderConflictWriteError,
  folderNameKey,
  writeFolderFile,
  type FolderWriteOptions,
} from './folderConflictWriter';

/** In-memory folder: `null` is a sub-directory. Writables stage bytes and commit only on close. */
function memoryFolder(initial: readonly (readonly [string, string | null])[]) {
  const entries = new Map<string, string | null>(initial);
  const calls: string[] = [];
  const directory = {
    async removeEntry(name: string) {
      calls.push(`removeEntry ${name}`);
      if (!entries.delete(name)) throw new DOMException('Missing', 'NotFoundError');
    },
    async *keys() {
      calls.push('keys');
      yield* entries.keys();
    },
    async getFileHandle(name: string, options?: FileSystemGetFileOptions) {
      calls.push(`getFileHandle ${name}${options?.create ? ' create' : ''}`);
      if (!entries.has(name) && !options?.create) throw new DOMException('Missing', 'NotFoundError');
      if (entries.get(name) === null) throw new DOMException('Directory', 'TypeMismatchError');
      if (!entries.has(name)) entries.set(name, '');
      return {
        getFile: async () => {
          calls.push(`getFile ${name}`);
          return new File([entries.get(name) ?? ''], name, { lastModified: 1 });
        },
        createWritable: async (options?: { mode?: string; keepExistingData?: boolean }) => {
          calls.push(`createWritable ${name} ${options?.mode ?? '-'} ${String(options?.keepExistingData)}`);
          let pending = '';
          return {
            write: async (file: Blob) => {
              calls.push(`write ${name}`);
              pending = await file.text();
              if (pending === 'disk-full') throw new DOMException('Full', 'QuotaExceededError');
            },
            close: async () => {
              calls.push(`close ${name}`);
              entries.set(name, pending);
            },
            abort: async () => {
              calls.push(`abort ${name}`);
            },
          };
        },
      };
    },
  } as unknown as FileSystemDirectoryHandle;
  return { entries, calls, directory };
}

async function knownNames(directory: FileSystemDirectoryHandle) {
  const names = new Set<string>();
  for await (const name of directory.keys()) names.add(folderNameKey(name));
  return names;
}

async function write(
  folder: ReturnType<typeof memoryFolder>,
  policy: BatchExportConflictPolicy,
  plannedName: string,
  bytes = 'new',
  overrides: Partial<FolderWriteOptions> = {},
) {
  const names = await knownNames(folder.directory);
  folder.calls.length = 0;
  return writeFolderFile(folder.directory, new File([bytes], plannedName), plannedName, {
    policy,
    mayReplace: async () => true,
    current: () => true,
    names,
    plannedNames: new Set([folderNameKey(plannedName)]),
    ...overrides,
  } as FolderWriteOptions);
}

describe('writeFolderFile', () => {
  it('shares the delivery lock name', () => {
    expect(FOLDER_EXPORT_LOCK).toBe('gimpshop-batch-export-folder');
  });

  it('keep-both writes a (2).jpg with the same directory calls as the delivery loop and leaves a.jpg alone', async () => {
    const folder = memoryFolder([['a.jpg', 'old']]);
    await expect(write(folder, 'keep-both', 'a.jpg')).resolves.toEqual({ status: 'written', name: 'a (2).jpg' });
    expect([...folder.entries]).toEqual([['a.jpg', 'old'], ['a (2).jpg', 'new']]);
    // Recorded from createFolderDelivery(...).write in batchExportDelivery.ts against this folder.
    expect(folder.calls).toEqual([
      'getFileHandle a.jpg',
      'getFile a.jpg',
      'getFileHandle a (2).jpg',
      'getFileHandle a (2).jpg create',
      'getFile a (2).jpg',
      'createWritable a (2).jpg exclusive false',
      'write a (2).jpg',
      'getFile a (2).jpg',
      'close a (2).jpg',
    ]);
  });

  it('keep-both never takes another planned name and never writes into a file that appeared after the lookup', async () => {
    const folder = memoryFolder([['a.jpg', 'old']]);
    const names = await knownNames(folder.directory);
    const result = await writeFolderFile(folder.directory, new File(['new'], 'a.jpg'), 'a.jpg', {
      policy: 'keep-both',
      current: () => true,
      names,
      plannedNames: new Set(['a.jpg', 'a (2).jpg']),
    });
    expect(result).toEqual({ status: 'written', name: 'a (3).jpg' });
    expect(folder.entries.get('a.jpg')).toBe('old');
    expect(folder.entries.has('a (2).jpg')).toBe(false);
  });

  it('skip writes nothing when the planned name exists', async () => {
    const folder = memoryFolder([['a.jpg', 'old']]);
    await expect(write(folder, 'skip', 'a.jpg')).resolves.toEqual({ status: 'skipped-existing', name: 'a.jpg' });
    expect([...folder.entries]).toEqual([['a.jpg', 'old']]);
    expect(folder.calls.some((call) => call.includes('create') || call.startsWith('write'))).toBe(false);
  });

  it('skip treats a case or normalization variant and a directory as existing', async () => {
    const folder = memoryFolder([['A.JPG', 'old'], ['dir.jpg', null]]);
    await expect(write(folder, 'skip', 'a.jpg')).resolves.toEqual({ status: 'skipped-existing', name: 'a.jpg' });
    await expect(write(folder, 'skip', 'dir.jpg')).resolves.toEqual({ status: 'skipped-existing', name: 'dir.jpg' });
    expect([...folder.entries]).toEqual([['A.JPG', 'old'], ['dir.jpg', null]]);
  });

  it('skip writes a planned name that is free', async () => {
    const folder = memoryFolder([['a.jpg', 'old']]);
    await expect(write(folder, 'skip', 'b.jpg')).resolves.toEqual({ status: 'written', name: 'b.jpg' });
    expect(folder.entries.get('b.jpg')).toBe('new');
  });

  it('replace writes the new bytes to the exact name and touches nothing else', async () => {
    const folder = memoryFolder([['a.jpg', 'old'], ['notes.txt', 'keep me']]);
    await expect(write(folder, 'replace', 'a.jpg')).resolves.toEqual({ status: 'written', name: 'a.jpg' });
    expect([...folder.entries]).toEqual([['a.jpg', 'new'], ['notes.txt', 'keep me']]);
    expect([...folder.entries.keys()].some((name) => name.includes(' (2)'))).toBe(false);
    expect(folder.calls.filter((call) => !call.endsWith('a.jpg') && !call.includes('a.jpg '))).toEqual([]);
  });

  it('replace leaves a file alone that changed between the look and the commit, and writes beside it', async () => {
    const folder = memoryFolder([['a.jpg', 'old']]);
    await expect(write(folder, 'replace', 'a.jpg', 'new', {
      mayReplace: async () => { folder.entries.set('a.jpg', 'saved by the person just now'); return true; },
    })).resolves.toEqual({ status: 'written', name: 'a (2).jpg' });
    expect([...folder.entries]).toEqual([['a.jpg', 'saved by the person just now'], ['a (2).jpg', 'new']]);
  });

  it('replace aborts and keeps the old bytes when the fence fails after the writable opens', async () => {
    const folder = memoryFolder([['a.jpg', 'old']]);
    let live = true;
    const names = await knownNames(folder.directory);
    folder.calls.length = 0;
    const result = await writeFolderFile(folder.directory, new File(['new'], 'a.jpg'), 'a.jpg', {
      policy: 'replace',
      mayReplace: async () => true,
      current: () => {
        if (folder.calls.some((call) => call.startsWith('createWritable'))) live = false;
        return live;
      },
      names,
      plannedNames: new Set(['a.jpg']),
    });
    expect(result).toEqual({ status: 'stopped' });
    expect(folder.entries.get('a.jpg')).toBe('old');
    expect(folder.calls).toContain('abort a.jpg');
    expect(folder.calls).not.toContain('close a.jpg');
  });

  it('replace refuses a directory at the planned name instead of choosing another name', async () => {
    const folder = memoryFolder([['a.jpg', null]]);
    const refusal = write(folder, 'replace', 'a.jpg');
    await expect(refusal).rejects.toBeInstanceOf(FolderConflictWriteError);
    await expect(refusal).rejects.toMatchObject({ code: 'target-is-directory' });
    expect([...folder.entries]).toEqual([['a.jpg', null]]);
  });

  it('refuses unsafe names under every policy with zero directory calls', async () => {
    const tooLong = `${'é'.repeat(127)}.jpg`;
    for (const policy of ['keep-both', 'skip', 'replace'] as const) {
      for (const name of ['../a.jpg', 'a/b.jpg', 'a\\b.jpg', '..', '.', '', 'a\u0000.jpg', 'a\n.jpg', tooLong]) {
        const folder = memoryFolder([['a.jpg', 'old']]);
        const refusal = writeFolderFile(folder.directory, new File(['x'], 'x'), name, {
          policy, mayReplace: async () => true,
          current: () => true,
          names: new Set(),
          plannedNames: new Set(),
        });
        await expect(refusal).rejects.toMatchObject({ code: 'invalid-name' });
        expect(folder.calls).toEqual([]);
        expect([...folder.entries]).toEqual([['a.jpg', 'old']]);
      }
    }
    // 254 bytes plus four is 258; 251 bytes plus four is the 255-byte limit and is accepted.
    const folder = memoryFolder([]);
    const atLimit = `${'b'.repeat(251)}.jpg`;
    await expect(write(folder, 'skip', atLimit)).resolves.toEqual({ status: 'written', name: atLimit });
  });

  it('stops before any call when the fence is already down', async () => {
    for (const policy of ['keep-both', 'skip', 'replace'] as const) {
      const folder = memoryFolder([['a.jpg', 'old']]);
      await expect(write(folder, policy, 'a.jpg', 'new', { current: () => false })).resolves.toEqual({ status: 'stopped' });
      expect(folder.calls).toEqual([]);
    }
  });

  it('leaves no empty file behind when Stop lands during the write, and the next export reuses the name', async () => {
    for (const policy of ['keep-both', 'skip', 'replace'] as const) {
      const folder = memoryFolder([['other.jpg', 'old']]);
      const names = await knownNames(folder.directory);
      const stopped = await writeFolderFile(folder.directory, new File(['new'], 'a.jpg'), 'a.jpg', {
        policy, mayReplace: async () => true,
        current: () => !folder.calls.includes('write a.jpg'),
        names,
        plannedNames: new Set(['a.jpg']),
      });
      expect(stopped).toEqual({ status: 'stopped' });
      expect([...folder.entries]).toEqual([['other.jpg', 'old']]);
      expect(names.has('a.jpg')).toBe(false);
      await expect(write(folder, policy, 'a.jpg')).resolves.toEqual({ status: 'written', name: 'a.jpg' });
    }
  });

  it('leaves no empty file behind when the write fails', async () => {
    for (const policy of ['keep-both', 'skip', 'replace'] as const) {
      const folder = memoryFolder([]);
      await expect(write(folder, policy, 'a.jpg', 'disk-full')).rejects.toMatchObject({ name: 'QuotaExceededError' });
      expect([...folder.entries]).toEqual([]);
    }
  });

  it('skip reports a stop as stopped, not as an existing file', async () => {
    const folder = memoryFolder([]);
    const result = await write(folder, 'skip', 'a.jpg', 'new', {
      current: () => !folder.calls.includes('getFile a.jpg'),
    });
    expect(result).toEqual({ status: 'stopped' });
    expect([...folder.entries]).toEqual([]);
  });

  it('never removes a file that was there before a failed replace, even an empty one', async () => {
    for (const old of ['old', '']) {
      const folder = memoryFolder([['a.jpg', old]]);
      await expect(write(folder, 'replace', 'a.jpg', 'disk-full')).rejects.toMatchObject({ name: 'QuotaExceededError' });
      expect([...folder.entries]).toEqual([['a.jpg', old]]);
      expect(folder.calls.some((call) => call.startsWith('removeEntry'))).toBe(false);
    }
  });

  it('never removes a file another writer filled at the name it had just created', async () => {
    const folder = memoryFolder([]);
    const result = await write(folder, 'skip', 'a.jpg', 'new', {
      current: () => {
        if (folder.calls.includes('write a.jpg')) folder.entries.set('a.jpg', 'theirs');
        return true;
      },
    });
    expect(result).toEqual({ status: 'skipped-existing', name: 'a.jpg' });
    expect([...folder.entries]).toEqual([['a.jpg', 'theirs']]);
  });

  it('fills a 0-byte planned file under skip and keep-both, never a non-planned empty file, and removes it on failed write', async () => {
    const skipFolder = memoryFolder([['A.jpg', '']]);
    await expect(write(skipFolder, 'skip', 'A.jpg', 'photo-bytes')).resolves.toEqual({ status: 'written', name: 'A.jpg' });
    expect([...skipFolder.entries]).toEqual([['A.jpg', 'photo-bytes']]);

    const keepFolder = memoryFolder([['A.jpg', '']]);
    await expect(write(keepFolder, 'keep-both', 'A.jpg', 'photo-bytes')).resolves.toEqual({ status: 'written', name: 'A.jpg' });
    expect([...keepFolder.entries]).toEqual([['A.jpg', 'photo-bytes']]);

    // A 0-byte file at a de-collided name ("A (2).jpg") was not planned by name and is left alone.
    const otherEmpty = memoryFolder([['A.jpg', 'old'], ['A (2).jpg', '']]);
    await expect(write(otherEmpty, 'keep-both', 'A.jpg', 'new')).resolves.toEqual({ status: 'written', name: 'A (3).jpg' });
    expect([...otherEmpty.entries]).toEqual([['A.jpg', 'old'], ['A (2).jpg', ''], ['A (3).jpg', 'new']]);

    // If filling a pre-existing 0-byte planned file fails, the empty placeholder is cleaned up.
    const failing = memoryFolder([['A.jpg', '']]);
    await expect(write(failing, 'skip', 'A.jpg', 'disk-full')).rejects.toMatchObject({ name: 'QuotaExceededError' });
    expect([...failing.entries]).toEqual([]);
  });
});
