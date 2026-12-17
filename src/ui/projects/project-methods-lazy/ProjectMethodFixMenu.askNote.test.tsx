// @vitest-environment jsdom
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { projectAskFixNoteFor, resetProjectAskFixNotes } from '@/lib/library/projectAskFixNote';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { openProjectMethodFixMenu, ProjectMethodFixMenu, resetPendingProjectMethodFixes, useProjectMethodFixes } from './ProjectMethodFixMenu';
import type { ProjectMethodResultRow } from './projectMethodFlow';

const photo = { id: 'p0', title: 'Photo', width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: 't-0' } } as LibraryDocumentRef;
const project = { id: 'proj', name: 'P', createdAt: 1, updatedAt: 1, documents: [photo] } as LibraryProject;
const head = { headTileDocumentId: 't-0', revisionAtAdd: null, versionCount: 0 };
const row = (failures: readonly string[], extra: Partial<ProjectMethodResultRow> = {}) => ({
  ordinal: 0, documentRefId: 'p0', state: 'needs-check', reason: 'x', recordedHead: head,
  failure: { failures, subjectRoute: 'busy-scene' }, ...extra,
}) as unknown as ProjectMethodResultRow;

beforeEach(() => { localStorage.clear(); resetPendingProjectMethodFixes(); resetProjectAskFixNotes(); });
afterEach(() => { cleanup(); resetProjectAskFixNotes(); });

it('Fix with Ask leaves Ask a note naming why the photo was held; Edit by hand does not', () => {
  const { result } = renderHook(() => useProjectMethodFixes(project, 'job'));
  result.current.begin(row(['not-separated']), 'by-hand');
  expect(projectAskFixNoteFor('proj', photo)).toBeNull();
  result.current.begin(row(['not-separated']), 'ask');
  // The note names the run, so Ask's Back to Review returns to this run's Review.
  expect(projectAskFixNoteFor('proj', photo)).toMatchObject({ projectId: 'proj', documentRefId: 'p0', kind: 'busy-background', jobId: 'job' });
  result.current.begin(row(['more-than-one-product']), 'ask');
  expect(projectAskFixNoteFor('proj', photo)?.kind).toBe('multiple-products');
});

it('writes the note even when the run recorded no head for the ledger to settle against', () => {
  const { result } = renderHook(() => useProjectMethodFixes(project, 'job'));
  result.current.begin(row(['more-than-one-product'], { recordedHead: undefined }), 'ask');
  expect(projectAskFixNoteFor('proj', photo)?.kind).toBe('multiple-products');
});

it('the note ends once the photo has a new saved head', () => {
  const { result } = renderHook(() => useProjectMethodFixes(project, 'job'));
  result.current.begin(row(['not-separated']), 'ask');
  const edited = { ...photo, source: { kind: 'snapshot', tileDocumentId: 't-0-v1' }, versions: [{ id: 'v1' }] } as unknown as LibraryDocumentRef;
  expect(projectAskFixNoteFor('proj', edited)).toBeNull();
  expect(projectAskFixNoteFor('proj', photo)).toBeNull();
});

it('marks the Ask choice with the Ask spark and keeps every label on one start line', () => {
  const view = render(<div data-card="true"><ProjectMethodFixMenu onEditByHand={vi.fn()} onAsk={vi.fn()} onOriginal={vi.fn()} onLeftOut={vi.fn()} /></div>);
  act(() => { openProjectMethodFixMenu(view.container.querySelector<HTMLElement>('[data-card]')!); });
  const choice = (kind: string) => document.querySelector(`[data-project-method-fix-choice="${kind}"]`)!;
  const spark = choice('ask').querySelector('svg[data-ask-mark]');
  expect(spark?.getAttribute('aria-hidden')).toBe('true');
  expect(spark?.getAttribute('width')).toBe('14');
  expect(spark?.getAttribute('class')).toContain('text-ask');
  // The other rows hold an empty 14 px slot instead of a mark, and carry no spark of their own.
  for (const kind of ['by-hand', 'original', 'left-out']) {
    expect(choice(kind).querySelector('svg')).toBeNull();
    expect(choice(kind).querySelector('span[aria-hidden="true"]')?.className).toContain('w-3.5');
  }
});
