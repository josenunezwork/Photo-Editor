// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ProjectMutationResult } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';

vi.mock('@/lib/library/projectDocuments', () => ({ loadProjectDocumentComposite: vi.fn(async () => null) }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useOptionalCanvasActions: () => null }));

import { CullMode } from './CullMode';
import { cullCompleteHeading, cullTally, cullTallySummary } from './cullModeCopy';
import { PROJECT_GRID_VIEW_STORAGE_PREFIX } from './projectGridScrollState';

Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: () => undefined, configurable: true });

type Flag = 'pick' | 'reject' | undefined;

function documentRef(id: string, flag?: Flag): LibraryDocumentRef {
  const ref = {
    id,
    title: `Photo ${id}`,
    width: 1,
    height: 1,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'placeholder', reason: 'remote-pending' },
    addedAt: 1,
  } as LibraryDocumentRef;
  return flag ? ({ ...ref, flag } as LibraryDocumentRef) : ref;
}

function project(documents: LibraryDocumentRef[]): LibraryProject {
  return { id: 'project', name: 'Cull', createdAt: 1, updatedAt: 1, documents };
}

const initialLibrary = useLibraryStore.getState();

afterEach(() => {
  cleanup();
  useLibraryStore.setState(initialLibrary);
  localStorage.removeItem(PROJECT_GRID_VIEW_STORAGE_PREFIX + 'project');
});

/**
 * Opens cull on the last of `documents`, then picks it: the write lands the
 * pick in the store (as the real store does) and the end band appears.
 */
async function cullToTheEnd(documents: LibraryDocumentRef[]) {
  const last = documents[documents.length - 1]!;
  const setDocumentFlag = vi.fn(async (_projectId: string, documentId: string, flag: 'pick' | 'reject' | null) => {
    const next = documents.map((ref) => (ref.id === documentId ? documentRef(ref.id, flag ?? undefined) : ref));
    useLibraryStore.setState({ projects: [project(next)] });
    return { status: 'changed', project: project(next) } satisfies ProjectMutationResult;
  });
  useLibraryStore.setState({
    projects: [project(documents)],
    cullRequest: {
      source: 'library',
      projectId: 'project',
      initialIndex: documents.length - 1,
      documentIds: documents.map(({ id }) => id),
    },
    setDocumentFlag,
    setDocumentRating: vi.fn(async () => ({ status: 'changed', project: project(documents) }) satisfies ProjectMutationResult),
  });
  render(<CullMode />);
  const root = screen.getByRole('dialog', { name: 'Cull' });
  root.focus();
  await act(async () => { fireEvent.keyDown(root, { key: 'p' }); });
  expect(setDocumentFlag).toHaveBeenCalledExactlyOnceWith('project', last.id, 'pick');
  return document.querySelector<HTMLElement>('[data-cull-complete]');
}

describe('CullMode end band', () => {
  it('names the photo count and tallies picks, rejects and unflagged from the photos in view', async () => {
    const band = await cullToTheEnd([
      documentRef('a', 'pick'),
      documentRef('b', 'reject'),
      documentRef('c'),
      documentRef('d', 'reject'),
      documentRef('e'),
    ]);
    expect(band).not.toBeNull();
    expect(band?.querySelector('h2')?.textContent).toBe('End of 5 photos');
    // No green tick while photos are still unflagged.
    expect(band?.querySelector('[data-spot="setDone"]')).toBeNull();
    // The final pick is counted: the tally reads the store after the write.
    expect(band?.querySelector('[data-cull-complete-tally]')?.textContent).toBe('2 picks · 2 rejects · 1 unflagged');
    // The header carried the same marks all along.
    expect(document.querySelector('[data-cull-counter]')?.textContent).toBe('5 of 5 · 2 picks · 2 rejects');
    // The sentence is the one summary: visible secondary text under the heading, no stat block beside it.
    expect(band?.querySelector('[data-cull-complete-tally]')?.className).not.toContain('sr-only');
    expect(band?.querySelector('[data-cull-complete-tally]')?.className).toContain('text-[12px]');
    expect(band?.querySelector('dl[aria-label="Cull summary"]')).toBeNull();
  });

  it('says all photos are sorted only when every photo is flagged', async () => {
    const band = await cullToTheEnd([documentRef('a', 'pick'), documentRef('b', 'reject'), documentRef('c', 'pick'), documentRef('d', 'reject'), documentRef('e')]);
    expect(band?.querySelector('h2')?.textContent).toBe('All 5 photos sorted');
    expect(band?.querySelector('[data-spot="setDone"]')).not.toBeNull();
    expect(band?.querySelector('[data-cull-complete-tally]')?.textContent).toBe('3 picks · 2 rejects');
  });

  it('moves focus to Done when the band appears, and Done closes cull', async () => {
    const band = await cullToTheEnd([documentRef('a'), documentRef('b')]);
    expect(band).not.toBeNull();
    const done = screen.getByRole('button', { name: 'Done' });
    expect(document.activeElement).toBe(done);
    expect(band?.querySelector('[data-cull-complete-tally]')?.textContent).toBe('1 pick · 1 unflagged');
    fireEvent.click(done);
    expect(useLibraryStore.getState().cullRequest).toBeNull();
  });

  it('offers the picks and rejects in the grid (no counts) when non-zero and sets the matching exit filter', async () => {
    await cullToTheEnd([
      documentRef('a', 'pick'),
      documentRef('b', 'reject'),
      documentRef('c', 'reject'),
      documentRef('d'),
    ]);
    const showPicks = screen.getByRole('button', { name: 'Show Picks in Grid' });
    const showRejects = screen.getByRole('button', { name: 'Show Rejects in Grid' });
    expect(showPicks).toBeTruthy();
    expect(showRejects).toBeTruthy();

    fireEvent.click(showRejects);
    expect(useLibraryStore.getState().cullRequest).toBeNull();
    expect(useLibraryStore.getState().cullExitAction).toEqual({
      projectId: 'project',
      kind: 'filter-flag',
      flag: 'reject',
    });
  });

  it('lays the end band out as Show Rejects in Grid, Show Picks in Grid, Done, with Done filled and the way back in words', async () => {
    const band = await cullToTheEnd([documentRef('a', 'pick'), documentRef('b', 'reject'), documentRef('c')]);
    const names = [...band!.querySelectorAll('button')].map((button) => button.textContent);
    expect(names).toEqual(['Show Rejects in Grid', 'Show Picks in Grid', 'Done']);
    expect(band!.textContent).toContain('← goes back to the last photo');
    expect(band!.querySelector('[data-cull-done]')!.className).toContain('btn-solid');
  });

  it('goes from the end band to the first photo passed by without a flag', async () => {
    const band = await cullToTheEnd([documentRef('a', 'pick'), documentRef('b'), documentRef('c')]);
    expect([...band!.querySelectorAll('button')].map((button) => button.textContent)).toEqual(['Go to Unflagged', 'Show Picks in Grid', 'Done']);
    fireEvent.click(screen.getByRole('button', { name: 'Go to Unflagged' }));
    expect(document.querySelector('[data-cull-complete]')).toBeNull();
    expect(document.querySelector('[data-cull-film-current="true"]')?.getAttribute('data-cull-film-item')).toBe('b');
    expect(document.activeElement).toBe(screen.getByRole('dialog', { name: 'Cull' }));
  });

  it('keeps the last photo’s Pick lit under the end band, whose buttons are disabled', async () => {
    await cullToTheEnd([documentRef('a', 'reject'), documentRef('b')]);
    const pick = document.querySelector('[data-cull-flag-pick]')!;
    expect([pick.getAttribute('aria-pressed'), pick.getAttribute('aria-disabled')]).toEqual(['true', 'true']);
    // `!` outranks the disabled button's own fill.
    expect(pick.classList).toContain('!bg-accent-surface-strong');
  });

  it('shows the result one step past the last photo too, without putting Space on Done', async () => {
    await cullToTheEnd([documentRef('a', 'reject'), documentRef('b')]);
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(document.querySelector('[data-cull-complete]')).toBeNull();
    const root = screen.getByRole('dialog', { name: 'Cull' });
    fireEvent.keyDown(root, { key: ' ' });
    expect(document.querySelector('[data-cull-complete] h2')?.textContent).toBe('All 2 photos sorted');
    expect(document.querySelector('[data-cull-current-status]')?.textContent).toBe('All 2 photos sorted. 1 pick · 1 reject.');
    expect(document.activeElement).toBe(root);
    fireEvent.keyDown(root, { key: ' ' });
    expect(useLibraryStore.getState().cullRequest).not.toBeNull();

    // The last photo is still open under the band, so a key pressed one step late still marks it.
    await act(async () => { fireEvent.keyDown(root, { key: 'x' }); });
    expect(document.querySelector('[data-cull-complete-tally]')?.textContent).toBe('2 rejects');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Done' }));

    // Previous has nowhere to go on the first photo, and says so.
    fireEvent.keyDown(root, { key: 'Home' });
    expect(screen.getByRole('button', { name: 'Previous photo' }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('button', { name: 'Next photo' }).getAttribute('aria-disabled')).toBe('false');
  });

  it('omits Show Rejects when there are no rejects, and allows ArrowLeft and filmstrip clicks to return to a photo', async () => {
    await cullToTheEnd([documentRef('a', 'pick'), documentRef('b')]);
    expect(screen.queryByRole('button', { name: /Show Rejects/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Show Picks in Grid' })).toBeTruthy();

    // ArrowLeft leaves End-of-Cull for the last photo; a second one steps to the photo before it.
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(document.querySelector('[data-cull-complete]')).toBeNull();
    expect(document.querySelector('[data-cull-film-current="true"]')?.getAttribute('data-cull-film-item')).toBe('b');
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(document.querySelector('[data-cull-film-current="true"]')?.getAttribute('data-cull-film-item')).toBe('a');

    // Navigate back to the end and verify clicking a filmstrip thumbnail also leaves End-of-Cull.
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await act(async () => { fireEvent.keyDown(window, { key: 'p' }); });
    expect(document.querySelector('[data-cull-complete]')).not.toBeNull();

    const firstThumb = document.querySelector<HTMLButtonElement>('[data-cull-film-item="a"]')!;
    expect(firstThumb.getAttribute('aria-disabled')).toBe('false');
    fireEvent.click(firstThumb);
    expect(document.querySelector('[data-cull-complete]')).toBeNull();
    expect(document.querySelector('[data-cull-film-current="true"]')?.getAttribute('data-cull-film-item')).toBe('a');
  });
});

describe('cull end band copy', () => {
  it('leaves out zero parts and handles a single photo', () => {
    expect(cullTallySummary(cullTally(['pick', 'pick', 'pick']))).toBe('3 picks');
    expect(cullTallySummary(cullTally([null, 'reject']))).toBe('1 reject · 1 unflagged');
    expect(cullTallySummary(cullTally([]))).toBe('');
    expect(cullCompleteHeading(1, cullTally(['pick']))).toBe('1 photo sorted');
    expect(cullCompleteHeading(12, cullTally(Array(12).fill('pick')))).toBe('All 12 photos sorted');
    expect(cullCompleteHeading(12, cullTally(['pick', ...Array(11).fill(null)]))).toBe('End of 12 photos');
  });
});
