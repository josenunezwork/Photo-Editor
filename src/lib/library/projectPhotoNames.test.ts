import { describe, expect, it } from 'vitest';
import type { LibraryProject } from './types';
import { photoNameChanges, renamedProject } from './projectPhotoNames';
const project: LibraryProject = { id: 'a', createdAt: 1, updatedAt: 1, name: 'Shoot', documents: ['One', 'Two'].map((title, index) => ({
  id: String(index), title, addedAt: 1, width: 12, height: 10, layerCount: 1, thumbnail: null,
  source: { kind: 'snapshot', tileDocumentId: `pixels-${index}` },
})) };

describe('atomic photo display names', () => {
  it('renames the entire selection in order and restores every original name in one Undo', () => {
    const changes = photoNameChanges(project.documents, 'Spring {n}');
    const request = { projectId: project.id, createdAt: 1, changes };
    const renamed = renamedProject(project, request)!;
    expect(renamed.documents.map(ref => ref.title)).toEqual(['Spring 1', 'Spring 2']);
    expect(renamed.documents[0].source).toBe(project.documents[0].source);
    expect(renamed.documents[1].thumbnail).toBe(project.documents[1].thumbnail);
    expect(renamedProject(renamed, request, true)?.documents).toEqual(project.documents);
    expect(project.documents[0].title).toBe('One');
  });
  it('refuses the whole operation if any target changed, vanished or belongs to another project incarnation', () => {
    const request = { projectId: 'a', createdAt: 1, changes: photoNameChanges(project.documents, 'Spring {n}') };
    expect(renamedProject({ ...project, documents: project.documents.slice(0, 1) }, request)).toBeNull();
    expect(renamedProject({ ...project, createdAt: 2 }, request)).toBeNull();
    const renamed = renamedProject(project, request)!;
    const changed = { ...renamed, documents: renamed.documents.map(ref => ref.id === '1' ? { ...ref, title: 'Later edit' } : ref) };
    expect(renamedProject(changed, request, true)).toBeNull();
    expect(changed.documents[0].title).toBe('Spring 1');
  });
  it('bounds names, refuses empty names and preserves unrelated metadata during Undo', () => {
    expect(photoNameChanges(project.documents, '   ')).toEqual([]);
    const request = { projectId: 'a', createdAt: 1, changes: photoNameChanges(project.documents, 'Photo {n}') };
    const renamed = renamedProject(project, request)!;
    const rated = { ...renamed, documents: renamed.documents.map(ref => ({ ...ref, rating: 5 })) };
    expect(renamedProject(rated, request, true)?.documents[0].rating).toBe(5);
  });
});
