import { expect, it } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { initialAskSetScope } from './askSetProjectScope';

const project: LibraryProject = { id: 'project', name: 'Spring', createdAt: 1, updatedAt: 1,
  documents: ['source', 'one', 'two'].map(id => ({ id, title: id, width: 4000, height: 3000, layerCount: 1, addedAt: 1, thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: id } })) };

it('starts with selected other project photos, including a selection made before visiting the editor', () => {
  expect(initialAskSetScope(project, ['source', 'two'], 'source')).toBe('selection');
});
it('starts with the project if only the source or stale references are selected', () => {
  expect(initialAskSetScope(project, ['source', 'removed'], 'source')).toBe('project');
  expect(initialAskSetScope(project, [], 'source')).toBe('project');
});
it('retains open photos for work outside a project', () => {
  expect(initialAskSetScope(undefined, [], undefined)).toBe('tabs');
});
