// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { loadFixes } from '@/ui/projects/projectMethodFixes';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { ProjectMethodNeedCheckGroups, type ProjectMethodNeedCheckGroupsProps } from './ProjectMethodNeedCheckGroups';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

const recorded = (id: string) => ({ headTileDocumentId: `tile-${id}`, revisionAtAdd: null, versionCount: 0 });

/** Photo `a` was edited by hand after the run: its saved head moved on from the recorded one. */
const project: LibraryProject = {
  id: 'shop', name: 'Catalogue', createdAt: 1, updatedAt: 1,
  documents: ['a', 'b'].map(id => ({
    id, title: `Photo ${id}`, width: 1000, height: 1000, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot' as const, tileDocumentId: id === 'a' ? 'tile-a-edited' : `tile-${id}` },
  })),
};
const staleRow = (ordinal: number, id: string): ProjectMethodResultRow =>
  ({ ordinal, documentRefId: id, state: 'stale', reason: 'This photo changed after the look read it.', recordedHead: recorded(id) });
const checkRow = (ordinal: number, id: string): ProjectMethodResultRow =>
  ({ ordinal, documentRefId: id, state: 'needs-check', reason: 'Needs check', recordedHead: recorded(id) });

const base: ProjectMethodNeedCheckGroupsProps = {
  jobId: 'job-1', project, rows: [staleRow(0, 'a'), checkRow(1, 'b')], terminal: true, busy: false, connected: false,
};
const retry = vi.fn();

describe('Edited since the run', () => {
  it('titles the group, offers Keep my edit beside Apply Look Again, and moves a kept photo to Fixed by you', () => {
    render(<ProjectMethodNeedCheckGroups {...base} onRetryChangedPhoto={retry} />);
    const group = document.querySelector('[data-project-method-check-group="source-changed"]') as HTMLElement;
    expect(group.querySelector('summary')?.textContent).toContain('Edited since the run');
    expect(within(group).getByRole('button', { name: 'Apply Look Again' })).toBeTruthy();
    expect(document.querySelector('[data-project-method-fixed-by-you]')).toBeNull();

    act(() => { fireEvent.click(within(group).getByRole('button', { name: 'Keep my edit' })); });

    const saved = loadFixes({ id: 'shop', createdAt: 1 });
    expect(saved.ok && saved.fixes.map(fix => [fix.jobId, fix.ordinal, fix.documentRefId, fix.kind])).toEqual([['job-1', 0, 'a', 'by-hand']]);
    expect(document.querySelector('[data-project-method-check-group="source-changed"]')).toBeNull();
    const fixed = document.querySelector('[data-project-method-fixed-by-you]') as HTMLElement;
    expect(within(fixed).getByText(/Fixed by you \(1\)/)).toBeTruthy();
    expect(fixed.querySelector('[data-project-method-fixed-photo="a"]')).toBeTruthy();
    // The other group is untouched.
    expect(document.querySelector('[data-project-method-check-group]:not([data-project-method-fixed-by-you])')).toBeTruthy();
  });

  it('takes the fix back and returns the photo to the group', () => {
    render(<ProjectMethodNeedCheckGroups {...base} onRetryChangedPhoto={retry} />);
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Keep my edit' })); });
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Take back' })); });
    expect(document.querySelector('[data-project-method-fixed-by-you]')).toBeNull();
    expect(document.querySelector('[data-project-method-check-group="source-changed"]')).toBeTruthy();
  });

  it('brings the photo back when it is edited again after the kept edit', () => {
    const view = render(<ProjectMethodNeedCheckGroups {...base} />);
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Keep my edit' })); });
    const later: LibraryProject = { ...project, documents: project.documents.map(ref => ref.id === 'a'
      ? { ...ref, versions: [{ id: 'v1' } as never] } : ref) };
    view.rerender(<ProjectMethodNeedCheckGroups {...base} project={later} />);
    expect(document.querySelector('[data-project-method-fixed-by-you]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Keep my edit' })).toBeTruthy();
  });

  it('offers no Keep my edit on other groups or before the run finishes', () => {
    const view = render(<ProjectMethodNeedCheckGroups {...base} rows={[checkRow(1, 'b')]} />);
    expect(screen.queryByRole('button', { name: 'Keep my edit' })).toBeNull();
    view.rerender(<ProjectMethodNeedCheckGroups {...base} terminal={false} />);
    expect(screen.queryByRole('button', { name: 'Keep my edit' })).toBeNull();
  });

  it('keeps nothing and says so when the ledger cannot be written', () => {
    render(<ProjectMethodNeedCheckGroups {...base} />);
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('full'); });
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Keep my edit' })); });
    expect(screen.getByText('Your edit could not be kept on this device. Nothing changed.')).toBeTruthy();
    expect(document.querySelector('[data-project-method-fixed-by-you]')).toBeNull();
  });
});
