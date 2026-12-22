// @vitest-environment jsdom
import { beforeEach, expect, it } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { writeProjectGridView } from './projectGridViewState';
import { nextProjectPhoto, rememberProjectShownOrder } from './projectShownOrder';

const photo = (title: string, addedAt: number, extra: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef => ({
  id: title, title, width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt,
  source: { kind: 'snapshot', tileDocumentId: `tile-${title}`, fidelity: 'editable' }, ...extra,
});
let created = 0;
const projectOf = (documents: LibraryDocumentRef[]): LibraryProject => ({ id: `project-${(created += 1).toString()}`, name: 'Shop', createdAt: 1, updatedAt: 1, documents });
/** Every photo the step reaches, starting at `from`. */
const walk = (project: LibraryProject, from: string): string[] => {
  const ids = [from];
  for (let next = nextProjectPhoto(project, from); next && ids.length < 20; next = nextProjectPhoto(project, next.id)) ids.push(next.id);
  return ids;
};

beforeEach(() => { localStorage.clear(); });

it('follows the grid, not the order the photos were imported in', () => {
  const project = projectOf([photo('a', 1), photo('b', 2), photo('c', 3), photo('d', 4)]);
  const [a, b, c, d] = project.documents;
  rememberProjectShownOrder(project, [c!, a!, d!, b!]);
  expect(walk(project, 'c')).toEqual(['c', 'a', 'd', 'b']);
});

it('stops at a reject the grid shows, and keeps to a filter that hides one', () => {
  const project = projectOf([photo('a', 1), photo('b', 2, { flag: 'reject' }), photo('c', 3)]);
  const [a, b, c] = project.documents;
  rememberProjectShownOrder(project, [a!, b!, c!]);
  expect(walk(project, 'a')).toEqual(['a', 'b', 'c']);
  rememberProjectShownOrder(project, [a!, c!]);
  expect(walk(project, 'a')).toEqual(['a', 'c']);
});

it('uses the saved sort until the page has been seen, newest first by default', () => {
  const project = projectOf([photo('b', 1), photo('c', 2), photo('a', 3)]);
  expect(walk(project, 'a')).toEqual(['a', 'c', 'b']);
  writeProjectGridView(project.id, { sort: 'title' });
  expect(walk(project, 'a')).toEqual(['a', 'b', 'c']);
});

it('drops removed photos, reaches ones added since, and passes a photo that is on another device', () => {
  const project = projectOf([photo('a', 1), photo('b', 2), photo('c', 3)]);
  const [a, b, c] = project.documents;
  rememberProjectShownOrder(project, [a!, b!, c!]);
  const later = { ...project, documents: [a!, { ...c!, source: { kind: 'placeholder' } } as unknown as LibraryDocumentRef, photo('new', 9)] };
  expect(walk(later, 'a')).toEqual(['a', 'new']);
});

it('ignores an order remembered for a deleted project that had the same id', () => {
  const project = projectOf([photo('a', 1), photo('b', 2)]);
  rememberProjectShownOrder(project, [project.documents[0]!, project.documents[1]!]);
  expect(walk({ ...project, createdAt: 2 }, 'b')).toEqual(['b', 'a']);
});
