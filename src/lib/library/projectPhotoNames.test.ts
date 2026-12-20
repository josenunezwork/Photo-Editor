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
  it('supports {title}, {sku}, {handle}, and zero-padded {nnnn} in one pass and undoes atomically', () => {
    const catalogue: LibraryProject = {
      ...project,
      documents: [
        {
          ...project.documents[0]!,
          id: 'p1',
          title: 'IMG_{sku}_01',
          product: { sku: '61362GY-A', handle: 'locker-gray', title: 'Gray Locker' },
        },
        {
          ...project.documents[1]!,
          id: 'p2',
          title: 'IMG_02',
          product: { sku: 'MB-3705D', handle: 'mailbox-3d', title: 'Mailbox' },
        },
      ],
    };
    const changes = photoNameChanges(catalogue.documents, '{sku}_{handle}_{title}_{nnnn}');
    // Single-pass substitution does not expand literal "{sku}" inside the original title.
    expect(changes.map(change => change.after)).toEqual([
      '61362GY-A_locker-gray_IMG_{sku}_01_0001',
      'MB-3705D_mailbox-3d_IMG_02_0002',
    ]);
    const request = { projectId: catalogue.id, createdAt: 1, changes };
    const renamed = renamedProject(catalogue, request)!;
    expect(renamed.documents.map(ref => ref.title)).toEqual([
      '61362GY-A_locker-gray_IMG_{sku}_01_0001',
      'MB-3705D_mailbox-3d_IMG_02_0002',
    ]);
    expect(renamedProject(renamed, request, true)?.documents).toEqual(catalogue.documents);
  });
  it('refuses patterns that would leave any photo empty and handles missing product fields cleanly', () => {
    const mixed = [
      { id: '1', title: 'One', product: { sku: 'SKU-1', handle: 'handle-1' } },
      { id: '2', title: 'Two' },
    ];
    expect(photoNameChanges(mixed, '{sku}')).toEqual([]);
    expect(photoNameChanges(mixed, '{handle}')).toEqual([]);
    expect(photoNameChanges(mixed, '{sku} {nnnn}').map(c => c.after)).toEqual(['SKU-1 0001', '0002']);
  });
  it('refuses name tokens that would give two photos the same name', () => {
    const shared = [
      { id: '1', title: 'One', product: { sku: 'S' } },
      { id: '2', title: 'Two', product: { sku: 'S' } },
    ];
    expect(photoNameChanges(shared, '{sku}')).toEqual([]);
    expect(photoNameChanges(shared, '{sku}-{n}').map(c => c.after)).toEqual(['S-1', 'S-2']);
  });
});
