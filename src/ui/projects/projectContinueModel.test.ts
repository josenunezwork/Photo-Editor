import { expect, it, vi } from 'vitest';
import type { LibraryProject, LibraryDocumentRef } from '@/lib/library/types';
import { hasProjectContinueHistory, projectContinueSources, projectContinueTarget, reopenProjectSources } from './projectContinueModel';
import type { ProjectOpenSessionTarget } from './projectOpenSessionModel';
const ref = (id: string, lastOpenedAt = 0): LibraryDocumentRef => ({ id, title: id, addedAt: 1, lastOpenedAt, width: 4000, height: 3000, layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: id } });
const unopenedRef = (id: string): LibraryDocumentRef => ({ id, title: id, addedAt: 1, width: 4000, height: 3000, layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: id } });
const project: LibraryProject = { id: 'p', name: 'Project', createdAt: 1, updatedAt: 1, documents: [ref('one', 10), ref('two', 20)] };

it('detects continue history only from editingSession, live sessions, or previously opened photos', () => {
  const fresh: LibraryProject = { id: 'fresh', name: 'Fresh', createdAt: 1, updatedAt: 1, documents: [unopenedRef('a'), unopenedRef('b')] };
  const emptySessions = new Map<string, readonly ProjectOpenSessionTarget[]>();
  expect(hasProjectContinueHistory(fresh, emptySessions)).toBe(false);
  expect(hasProjectContinueHistory({ ...fresh, editingSession: { documentIds: ['a'] } }, emptySessions)).toBe(true);
  expect(hasProjectContinueHistory(fresh, new Map([['a', [{ refId: 'a', current: false } as ProjectOpenSessionTarget]]]))).toBe(true);
  expect(hasProjectContinueHistory({ ...fresh, documents: [unopenedRef('a'), ref('b', 100)] }, emptySessions)).toBe(true);
});
const placeholderRef = (id: string, lastOpenedAt?: number): LibraryDocumentRef => ({ ...unopenedRef(id), ...(lastOpenedAt === undefined ? {} : { lastOpenedAt }), source: { kind: 'placeholder', reason: 'remote-pending' } });
it('hides continue when nothing remembered or opened can be reopened', () => {
  const emptySessions = new Map<string, readonly ProjectOpenSessionTarget[]>();
  const cases: [LibraryProject, boolean][] = [
    // Every opened or remembered photo is now a placeholder.
    [{ id: 'ph', name: 'Ph', createdAt: 1, updatedAt: 1, documents: [placeholderRef('a', 10), placeholderRef('b', 20), unopenedRef('c')], editingSession: { documentIds: ['a', 'b'] } }, false],
    // Remembered ids were all removed and no photo was ever opened.
    [{ id: 'gone', name: 'Gone', createdAt: 1, updatedAt: 1, documents: [unopenedRef('c')], editingSession: { documentIds: ['x', 'y'] } }, false],
    // One real opened photo alongside placeholders.
    [{ id: 'real', name: 'Real', createdAt: 1, updatedAt: 1, documents: [placeholderRef('a', 30), ref('b', 10)], editingSession: { documentIds: ['a'] } }, true],
    // A remembered photo still present.
    [{ id: 'kept', name: 'Kept', createdAt: 1, updatedAt: 1, documents: [unopenedRef('c'), unopenedRef('d')], editingSession: { documentIds: ['gone', 'd'] } }, true],
  ];
  for (const [item, expected] of cases) {
    expect(hasProjectContinueHistory(item, emptySessions)).toBe(expected);
    // The gate never shows a button the click cannot act on.
    expect(projectContinueSources(item).length > 0 || !expected).toBe(true);
  }
  const placeholdersOnly = cases[0][0];
  expect(hasProjectContinueHistory(placeholdersOnly, new Map([['a', [{ refId: 'a', current: true } as ProjectOpenSessionTarget]]]))).toBe(true);
});
it('reopens the remembered photos with the last active photo last', async () => {
  const sources = projectContinueSources({ ...project, editingSession: { documentIds: ['one', 'two'], activeDocumentId: 'one' } });
  expect(sources.map(item => item.id)).toEqual(['two', 'one']);
  const open = vi.fn(async () => true);
  await reopenProjectSources(sources, () => true, open);
  expect(open.mock.calls).toEqual([[sources[0], true], [sources[1], false]]);
});
it('falls back to the last edited source without opening the whole project', () => {
  expect(projectContinueSources(project).map(item => item.id)).toEqual(['two']);
});
it('continues the live current tab, preserving its existing edits', () => {
  const one = { refId: 'one', current: false } as ProjectOpenSessionTarget;
  const two = { refId: 'two', current: true } as ProjectOpenSessionTarget;
  expect(projectContinueTarget(project, new Map([['one', [one]], ['two', [two]]]))).toBe(two);
});
it('does not publish further photos after departure or an opening refusal', async () => {
  const sources = projectContinueSources({ ...project, editingSession: { documentIds: ['one', 'two'] } });
  let current = true;
  const open = vi.fn(async () => { current = false; return true; });
  await reopenProjectSources(sources, () => current, open);
  expect(open).toHaveBeenCalledTimes(1);
  const refused = vi.fn(async () => false);
  await reopenProjectSources(sources, () => true, refused);
  expect(refused).toHaveBeenCalledTimes(1);
});
