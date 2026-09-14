import { describe, expect, it } from 'vitest';

import {
  DIRECTORY_SCAN_MAX_DEPTH,
  DIRECTORY_SCAN_MAX_FILES,
  listOpenableFilesInDirectory,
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

  it('stop the default walk one level past the exported depth', async () => {
    const deepest = dirHandle('level-3', [fileHandle('deep.png')]);
    const middle = dirHandle('level-2', [fileHandle('mid.png'), deepest]);
    const root = dirHandle('root', [fileHandle('top.png'), middle]);

    const files = await listOpenableFilesInDirectory(root, isOpenable);

    expect(DIRECTORY_SCAN_MAX_DEPTH).toBe(2);
    expect(files.map((entry) => entry.path)).toEqual(['top.png', 'level-2/mid.png']);
  });
});
