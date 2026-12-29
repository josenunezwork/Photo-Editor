import { expect, it } from 'vitest';
import { libraryThumbnailReference } from '@/lib/library/documentThumbnailStore';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { createProjectSubset } from './projectSubsetActions';
import { appendProjectCollection, type ProjectCollectionAppendRequest } from './projectCollectionAppendActions';

function ref(projectId: string, id: string): LibraryDocumentRef {
  return { id, title: id, width: 8, height: 6, layerCount: 1, addedAt: 1, thumbnail: libraryThumbnailReference(projectId, id, `rev-${id}`),
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}`, fidelity: 'editable' } };
}

it('confirms a lost-response append whose copied thumbnails were stored under the destination', async () => {
  const source: LibraryProject = { id: 'source', name: 'Source', createdAt: 1, updatedAt: 2, documents: [ref('source', 'a')] };
  const destination: LibraryProject = { id: 'destination', name: 'Destination', createdAt: 1, updatedAt: 2, documents: [ref('destination', 'existing')] };
  const request: ProjectCollectionAppendRequest = { sourceProjectId: 'source', sourceIncarnation: 'si',
    destination: { id: 'destination', name: 'Destination', count: 1, createdAt: 1, updatedAt: 2, eligible: true, incarnation: 'di', documentIds: ['existing'] },
    members: [{ sourceId: 'a', destinationId: 'copied-a' }] };
  // As read back after the commit: the copy names its own thumbnail record.
  const stored: LibraryProject = { ...destination, updatedAt: 3, documents: [...destination.documents,
    { ...source.documents[0]!, id: 'copied-a', thumbnail: libraryThumbnailReference('destination', 'copied-a', 'fresh-rev') }] };

  const result = await appendProjectCollection(request, {
    transact: async (work) => {
      work([source, destination], [], (id) => (id === 'source' ? 'si' : 'di'), (project) => project);
      throw new Error('The commit response was lost.');
    },
    read: async () => stored,
  });

  expect(result).toEqual({ status: 'added', project: stored, recovered: true });
});

it('brings the details of the copied photos’ products, and never writes over those of the destination', async () => {
  const inFamily = (id: string, family: string): LibraryDocumentRef => ({ ...ref('source', id), productFamily: { kind: 'family', id: family, label: family } });
  const mug = { id: 'mug', name: 'Mug', code: 'M-1', note: 'Photograph the handle again' };
  const source: LibraryProject = { id: 'source', name: 'Source', createdAt: 1, updatedAt: 2, documents: [inFamily('a', 'mug'), inFamily('b', 'vase')],
    productSheet: { version: 1, shots: [{ id: 'box', label: 'In its box' }], products: [mug, { id: 'vase', name: 'Vase' }, { id: 'lamp', name: 'Lamp' }] } };

  const part = await createProjectSubset({ sourceProjectId: 'source', sourceIncarnation: 'i', destinationId: 'part', destinationIncarnation: 'p', name: 'Part',
    members: [{ sourceId: 'a', destinationId: 'a2' }] }, { transact: async work => work([source], () => 'i', project => project) });
  expect(part).toMatchObject({ status: 'created', project: { productSheet: { version: 1, shots: [{ id: 'box', label: 'In its box' }], products: [mug] } } });

  const own = { id: 'vase', name: 'My vase', code: 'V-9' };
  const target: LibraryProject = { id: 'target', name: 'Target', createdAt: 1, updatedAt: 2, documents: [], productSheet: { version: 1, products: [own] } };
  const added = await appendProjectCollection({ sourceProjectId: 'source', sourceIncarnation: 'i',
    destination: { id: 'target', name: 'Target', count: 0, createdAt: 1, updatedAt: 2, eligible: true, incarnation: 'i', documentIds: [] },
    members: [{ sourceId: 'a', destinationId: 'a3' }, { sourceId: 'b', destinationId: 'b3' }] },
  { transact: async work => work([source, target], [], () => 'i', project => project), read: async () => null });
  expect(added).toMatchObject({ status: 'added', project: { productSheet: { version: 1, products: [own, mug] } } });
});
