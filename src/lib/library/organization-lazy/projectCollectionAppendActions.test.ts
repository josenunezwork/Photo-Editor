import { expect, it } from 'vitest';
import { libraryThumbnailReference } from '@/lib/library/documentThumbnailStore';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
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
