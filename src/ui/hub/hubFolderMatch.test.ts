import { describe, expect, it } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';
import { findProjectContainingPhotos } from './hubFolderMatch';

// A fake handle whose identity is `key`; same key means the same file on disk.
function handle(name: string, key = name, throws = false): FileSystemFileHandle {
  return {
    kind: 'file',
    name,
    isSameEntry: async (other: { key?: string }) => {
      if (throws) throw new Error('denied');
      return other.key === key;
    },
    key,
  } as unknown as FileSystemFileHandle;
}

function project(id: string, handles: FileSystemFileHandle[], extra: Partial<LibraryProject> = {}): LibraryProject {
  return {
    id, name: `Project ${id}`, createdAt: 1, updatedAt: 1,
    documents: handles.map((h, i) => ({
      id: `${id}-${i}`, title: h.name, width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'handle' as const, handle: h },
    })),
    ...extra,
  } as LibraryProject;
}

const names = ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'];
const fresh = () => names.map((n) => handle(n));

describe('findProjectContainingPhotos', () => {
  it('matches a project that holds every incoming photo', async () => {
    expect(await findProjectContainingPhotos([project('p1', fresh())], fresh())).toEqual({ projectId: 'p1', name: 'Project p1' });
  });

  it('matches when the project holds more photos than the folder', async () => {
    expect(await findProjectContainingPhotos([project('p1', [...fresh(), handle('e.jpg')])], fresh())).not.toBeNull();
  });

  it('does not match a partial overlap, even at 95 percent', async () => {
    const incoming = Array.from({ length: 20 }, (_, i) => handle(`p${i}.jpg`));
    const stored = incoming.slice(0, 19).map((h) => handle(h.name));
    expect(await findProjectContainingPhotos([project('p1', stored)], incoming)).toBeNull();
    expect(await findProjectContainingPhotos([project('p1', fresh().slice(0, 2))], fresh())).toBeNull();
  });

  it('does not match same-named files that are different files', async () => {
    const other = names.map((n) => handle(n, `other-${n}`));
    expect(await findProjectContainingPhotos([project('p1', other)], fresh())).toBeNull();
  });

  it('answers null when a comparison throws, a handle is missing or the project is not linked', async () => {
    expect(await findProjectContainingPhotos([project('p1', names.map((n) => handle(n, n, true)))], fresh())).toBeNull();
    expect(await findProjectContainingPhotos([project('p1', fresh())], [...fresh().slice(0, 3), null])).toBeNull();
    expect(await findProjectContainingPhotos([project('p1', fresh())], [])).toBeNull();
    const snapshotOnly = { ...project('p1', []), documents: names.map((n, i) => ({ id: String(i), title: n, width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: n } })) } as LibraryProject;
    expect(await findProjectContainingPhotos([snapshotOnly], fresh())).toBeNull();
  });

  it('skips archived and deleted projects and picks the right one among several', async () => {
    const projects = [
      project('old', fresh(), { archivedAt: 5 }),
      project('gone', fresh(), { deletedAt: 5 }),
      project('other', [handle('z.jpg')]),
      project('hit', fresh()),
    ];
    expect((await findProjectContainingPhotos(projects, fresh()))?.projectId).toBe('hit');
  });
});
