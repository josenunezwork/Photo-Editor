import { describe, expect, it } from 'vitest';

import {
  DIRECTORY_SCAN_MAX_DEPTH,
  DIRECTORY_SCAN_MAX_FILES,
  PROJECT_DIRECTORY_SCAN_MAX_DEPTH,
  listOpenableFilesInDirectory,
  scanOpenableFilesInDirectory,
} from './fsAccess';

// Three components used to repeat `{ maxDepth: 2, maxFiles: 200 }` as literals
// while every folder tooltip in the product promised "every image". The caps are
// exported so the tooltip, the truncation notice and the walk read one number;
// these tests prove the exported values are the ones the default walk enforces,
// so a change to either side cannot quietly desynchronize them.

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

const isOpenable = (name: string) => name.endsWith('.png');

describe('the exported directory-scan caps', () => {
  it('are the bounds the default walk applies', async () => {
    const over = Array.from({ length: DIRECTORY_SCAN_MAX_FILES + 5 }, (_unused, index) =>
      fileHandle(`${index.toString()}.png`),
    );
    const files = await listOpenableFilesInDirectory(dirHandle('root', over), isOpenable);

    expect(files).toHaveLength(DIRECTORY_SCAN_MAX_FILES);
  });

  it('honors the larger ingest limit and reports incremental matches', async () => {
    const entries = Array.from({ length: 5_010 }, (_, index) => fileHandle(`${index.toString()}.png`));
    const progress: number[] = [];

    const files = await listOpenableFilesInDirectory(dirHandle('root', entries), isOpenable, {
      maxFiles: 5_000,
      onProgress: (found) => progress.push(found),
    });

    expect(files).toHaveLength(5_000);
    expect(files.at(-1)?.path).toBe('4999.png');
    expect(progress[0]).toBe(0);
    expect(progress.at(-1)).toBe(5_000);
    expect(progress.some((found) => found > 0 && found < 5_000)).toBe(true);
    expect(progress).toEqual([...new Set(progress)].sort((a, b) => a - b));
  });

  it('yields to Stop while walking entries even when none match', async () => {
    const controller = new AbortController();
    let visited = 0;
    let closed = false;
    const directory = {
      async *values() {
        try {
          while (visited < 1_200) {
            visited += 1;
            yield fileHandle('notes.txt');
          }
        } finally {
          closed = true;
        }
      },
    } as unknown as FileSystemDirectoryHandle;
    const stop = setTimeout(() => controller.abort(), 0);
    try {
      await expect(listOpenableFilesInDirectory(directory, isOpenable, {
        signal: controller.signal,
      })).rejects.toMatchObject({ name: 'AbortError' });
    } finally {
      clearTimeout(stop);
    }
    expect(visited).toBeGreaterThan(0);
    expect(visited).toBeLessThan(1_200);
    expect(closed).toBe(true);
  });

  it('stop the default walk one level past the exported depth', async () => {
    const deepest = dirHandle('level-3', [fileHandle('deep.png')]);
    const middle = dirHandle('level-2', [fileHandle('mid.png'), deepest]);
    const root = dirHandle('root', [fileHandle('top.png'), middle]);

    const files = await listOpenableFilesInDirectory(root, isOpenable);

    expect(DIRECTORY_SCAN_MAX_DEPTH).toBe(2);
    expect(files.map((entry) => entry.path)).toEqual(['top.png', 'level-2/mid.png']);
  });

  it('finds eight project photos through depth six and counts the unentered depth-seven folder', async () => {
    const depthSeven = dirHandle('seven', [fileHandle('hidden.png')]);
    const depthSix = dirHandle('six', [fileHandle('six.png'), depthSeven]);
    const depthFive = dirHandle('five', [depthSix]);
    const depthFour = dirHandle('four', [fileHandle('four.png'), depthFive]);
    const depthThree = dirHandle('three', [fileHandle('three-a.png'), fileHandle('three-b.png'), depthFour]);
    const depthTwo = dirHandle('two', [fileHandle('two-a.png'), fileHandle('two-b.png'), depthThree]);
    const root = dirHandle('root', [fileHandle('one-a.png'), fileHandle('one-b.png'), depthTwo]);

    const tabEntries = await listOpenableFilesInDirectory(root, isOpenable);
    expect(tabEntries).toHaveLength(4);
    expect(PROJECT_DIRECTORY_SCAN_MAX_DEPTH).toBe(6);
    const scan = await scanOpenableFilesInDirectory(root, isOpenable, { maxDepth: PROJECT_DIRECTORY_SCAN_MAX_DEPTH });
    expect(scan.entries.map((entry) => entry.path)).toEqual([
      ...tabEntries.map((entry) => entry.path),
      'two/three/three-a.png', 'two/three/three-b.png', 'two/three/four/four.png', 'two/three/four/five/six/six.png',
    ]);
    expect(scan.skippedDirectoriesAtMaxDepth).toBe(1);
    expect(scan.unreadableFiles).toEqual([]);
    expect(scan.unreadableDirectories).toBe(0);
  });

  it('isolates unreadable files and subfolders so readable entries still return', async () => {
    const readError = Object.assign(new Error('Unreadable file'), { name: 'NotReadableError' });
    const permError = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
    const badFile = {
      kind: 'file',
      name: 'broken.png',
      getFile: () => Promise.reject(readError),
    } as unknown as FileSystemFileHandle;
    const lockedSubfolder = {
      kind: 'directory',
      name: 'restricted',
      values: () => ({
        [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(permError) }),
      }),
    } as unknown as FileSystemDirectoryHandle;
    const root = dirHandle('root', [
      fileHandle('first.png'),
      badFile,
      lockedSubfolder,
      dirHandle('sub', [fileHandle('second.png')]),
    ]);

    const scan = await scanOpenableFilesInDirectory(root, isOpenable);
    expect(scan.entries.map((entry) => entry.path)).toEqual(['first.png', 'sub/second.png']);
    expect(scan.unreadableFiles).toEqual([{ name: 'broken.png', path: 'broken.png', error: readError }]);
    expect(scan.unreadableDirectories).toBe(1);
  });

  it('still rejects when the root directory itself cannot be read', async () => {
    const permError = Object.assign(new Error('Root denied'), { name: 'NotAllowedError' });
    const root = {
      kind: 'directory',
      name: 'root',
      values: () => ({
        [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(permError) }),
      }),
    } as unknown as FileSystemDirectoryHandle;

    await expect(scanOpenableFilesInDirectory(root, isOpenable)).rejects.toBe(permError);
  });

  it('rethrows immediately when signal aborts during a failing file or subfolder read', async () => {
    const controller = new AbortController();
    const badFile = {
      kind: 'file',
      name: 'broken.png',
      getFile: () => {
        controller.abort();
        return Promise.reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
      },
    } as unknown as FileSystemFileHandle;
    const root = dirHandle('root', [badFile, fileHandle('after.png')]);

    await expect(scanOpenableFilesInDirectory(root, isOpenable, {
      signal: controller.signal,
    })).rejects.toMatchObject({ name: 'AbortError' });

    const subController = new AbortController();
    const failingSub = {
      kind: 'directory',
      name: 'sub',
      values: () => ({
        [Symbol.asyncIterator]: () => ({
          next: () => {
            subController.abort();
            return Promise.reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          },
        }),
      }),
    } as unknown as FileSystemDirectoryHandle;
    await expect(scanOpenableFilesInDirectory(dirHandle('root', [failingSub]), isOpenable, {
      signal: subController.signal,
    })).rejects.toMatchObject({ name: 'AbortError' });
  });
});
