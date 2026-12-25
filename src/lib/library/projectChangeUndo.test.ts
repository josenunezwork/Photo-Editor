import { expect, it } from 'vitest';
import { projectChangeName } from './projectChangeNames';
import { invertedChange, undoneProject, type ProjectChange, type ProjectChangeField, type ProjectChangeValue } from './projectChangeUndo';
import type { LibraryDocumentRef, LibraryProject } from './types';

const photo = (id: string, extra: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef => ({
  id, title: `Photo ${id}`, width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `t-${id}` }, ...extra });
const door = { kind: 'family', id: 'door', label: 'Door' } as const;
const project = (): LibraryProject => ({ id: 'p', name: 'Doors', createdAt: 1, updatedAt: 5,
  documents: [photo('a', { rating: 3, flag: 'pick', product: { sku: 'A-1' }, productFamily: door }), photo('b')] });

/** Writes a field the way the store does: null clears it. */
function write(from: LibraryProject, field: Exclude<ProjectChangeField, 'name' | 'delivery' | 'products' | 'photos' | 'picture' | 'removal'>, after: Record<string, ProjectChangeValue>): { project: LibraryProject; change: ProjectChange } {
  const documents = from.documents.map(ref => {
    if (!(ref.id in after)) return ref;
    const next = { ...ref, [field]: after[ref.id] } as LibraryDocumentRef;
    if (after[ref.id] === null) delete next[field as 'rating'];
    return next;
  });
  return { project: { ...from, updatedAt: from.updatedAt + 1, documents }, change: { projectId: 'p', createdAt: 1, field,
    changes: Object.entries(after).map(([id, value]) => ({ id, before: (from.documents.find(ref => ref.id === id)![field] ?? null) as ProjectChangeValue, after: value })) } };
}
/** JSON with sorted keys: the same bytes whatever order a field was put back in. */
const bytes = (value: unknown) => JSON.stringify(value, (_, inner: unknown) => inner && typeof inner === 'object' && !Array.isArray(inner)
  ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => a < b ? -1 : 1)) : inner);

it.each([
  ['Rating', 'rating', { a: 5 }], ['Rating', 'rating', { a: null, b: 2 }],
  ['Flag', 'flag', { a: 'reject', b: 'reject' }], ['Flag', 'flag', { a: null }],
  ['Rename Photo', 'title', { a: 'Oak' }], ['Rename Photos', 'title', { a: 'One', b: 'Two' }],
  ['Product Details', 'product', { a: null }],
  ['Product Grouping', 'productFamily', { a: { kind: 'loose' }, b: door }], ['Rename Product', 'productFamily', { a: { ...door, label: 'Gate' } }],
] as const)('%s round-trips byte-identical records, both ways (%s %j)', (name, field, after) => {
  const before = project();
  const written = write(before, field, after);
  expect(projectChangeName(written.change)).toBe(name);
  const undone = undoneProject(written.project, written.change).project!;
  expect(bytes(undone.documents)).toBe(bytes(before.documents));
  expect(undone.updatedAt).toBeGreaterThan(written.project.updatedAt);
  expect(bytes(undoneProject(undone, invertedChange(written.change), undefined, true).project!.documents)).toBe(bytes(written.project.documents));
});

it('puts a project name back, and refuses once the name is another one', () => {
  const change: ProjectChange = { projectId: 'p', createdAt: 1, field: 'name', changes: [{ id: 'p', before: 'Doors', after: 'Gates' }] };
  const undone = undoneProject({ ...project(), name: 'Gates' }, change, 9);
  expect(bytes(undone.project)).toBe(bytes({ ...project(), updatedAt: 9 }));
  expect(undoneProject({ ...project(), name: 'Locks' }, change)).toEqual({ project: null, outcome: { status: 'done', restored: 0, changedSince: 1, missing: 0 } });
  expect(projectChangeName(change)).toBe('Rename Project');
});

it('with whole, writes nothing when one photo changed since or is gone', () => {
  const written = write(project(), 'rating', { a: 5, b: 5 });
  const changed = { ...written.project, documents: written.project.documents.map(ref => ref.id === 'b' ? { ...ref, rating: 1 } : ref) };
  const gone = { ...written.project, documents: written.project.documents.slice(0, 1) };
  for (const [moved, outcome] of [[changed, { changedSince: 1, missing: 0 }], [gone, { changedSince: 0, missing: 1 }]] as const) {
    expect(undoneProject(moved, written.change, undefined, true)).toEqual({ project: null, outcome: { status: 'done', restored: 0, ...outcome } });
    expect(undoneProject(moved, written.change).outcome.restored).toBe(1);
  }
});
