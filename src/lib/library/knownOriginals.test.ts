import { expect, it, vi } from 'vitest';

import { loadProjectsStrict } from '@/lib/library/libraryDb';

import { loadKnownOriginals } from './knownOriginals';

vi.mock('@/lib/library/libraryDb', () => ({ loadProjectsStrict: vi.fn(), loadRecentAssetsStrict: async () => [] }));

it.each([
  ['every project is read', {}, [], false],
  ['a photo of a project is damaged', { unreadablePhotos: [{ index: 0 }] }, [], true],
  ['a project is damaged', {}, [{ id: 'closed' }], true],
])('a file without a receipt, when %s', async (_when, project, closed, stays) => {
  vi.mocked(loadProjectsStrict).mockImplementation(async onClosed => {
    onClosed?.(closed as never);
    return [{ documents: [], ...project }] as never;
  });
  const originals = await loadKnownOriginals();
  const found = { name: 'clay.jpg', file: new File(['clay'], 'clay.jpg') };
  expect(await originals.has(found, true)).toBe(stays);
  // An earlier export with a receipt is still ours.
  expect(await originals.has(found, false)).toBe(false);
});
