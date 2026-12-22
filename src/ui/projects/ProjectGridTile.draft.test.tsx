// @vitest-environment jsdom
import { createRef } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { ProjectGridTile, TILE_DRAFT_COPY, type ProjectGridTileHost, type ProjectGridTileProps } from './ProjectGridTile';

const draftFor = vi.hoisted(() => ({ url: 'blob:draft-b' as string | null }));
vi.mock('./useProjectPhotoLookStates', async importOriginal => ({
  ...await importOriginal<typeof import('./useProjectPhotoLookStates')>(),
  useProjectReadyDraft: (_project: string, _photo: string, ready: boolean) => ready ? draftFor.url : null,
}));

// jsdom has no PointerEvent; a MouseEvent carries the `button` the hold reads.
if (typeof window.PointerEvent === 'undefined') (window as { PointerEvent?: unknown }).PointerEvent = class extends MouseEvent {};

beforeEach(() => { vi.useFakeTimers(); useAutomationJobsStore.setState({ jobs: [] }); draftFor.url = 'blob:draft-b'; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const photo: LibraryDocumentRef = { id: 'b', title: 'Photo b.png', width: 8, height: 6, layerCount: 1, thumbnail: null,
  addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-b' } };

function renderTile(lookState: ProjectGridTileProps['lookState'] = 'ready', extra: Partial<ProjectGridTileProps> = {}, subject: LibraryDocumentRef = photo) {
  const activate = vi.fn();
  const host = { current: { activate } as unknown as ProjectGridTileHost };
  const pane = createRef<HTMLDivElement>() as { current: HTMLDivElement | null };
  const view = render(<ProjectGridTile host={host as ProjectGridTileProps['host']} photo={subject} projectId="project" pane={pane as ProjectGridTileProps['pane']}
    selected={false} searchHit={false} tabStop working={false} selectionMode={false} square={false} thumbnailHeight={120}
    triageReason={undefined} preview={null} edited={false} edits={null} lookState={lookState} detailsOpen={false} details={null} {...extra} />);
  const target = view.container.querySelector('[data-project-photo-target]') as HTMLButtonElement;
  const badge = () => view.container.querySelector('[data-project-doc-draft-badge]');
  return { ...view, activate, target, badge };
}

it('shows a Ready photo\'s run draft over its thumbnail with no corner word', () => {
  const { container, badge } = renderTile();
  expect(container.querySelector('[data-project-doc-draft="b"]')?.getAttribute('src')).toBe('blob:draft-b');
  expect(badge()).toBeNull();
});

it('shows no draft for a kept photo', () => {
  const { container, badge } = renderTile('kept');
  expect(container.querySelector('[data-project-doc-draft]')).toBeNull();
  expect(badge()).toBeNull();
});

it('shows the original while held, and the click that ends the hold does not select', () => {
  const { container, target, badge, activate } = renderTile();
  fireEvent.pointerDown(target, { button: 0 });
  act(() => { vi.advanceTimersByTime(250); });
  expect(TILE_DRAFT_COPY).toEqual({ original: 'Before', holdHint: 'Hold to see Before' });
  expect(badge()?.textContent).toBe('Before');
  expect(container.querySelector('[data-project-doc-draft="b"]')?.className).toContain('opacity-0');
  fireEvent.pointerUp(target);
  fireEvent.click(target, { detail: 1 });
  expect(badge()).toBeNull();
  expect(activate).not.toHaveBeenCalled();
});

it('still selects on a short click', () => {
  const { target, badge, activate } = renderTile();
  fireEvent.pointerDown(target, { button: 0 });
  act(() => { vi.advanceTimersByTime(100); });
  fireEvent.pointerUp(target);
  fireEvent.click(target, { detail: 1 });
  expect(badge()).toBeNull();
  expect(activate).toHaveBeenCalledTimes(1);
});

it('does not swallow a later keyboard activation after a hold that ended off the tile', () => {
  const { target, activate } = renderTile();
  fireEvent.pointerDown(target, { button: 0 });
  act(() => { vi.advanceTimersByTime(250); });
  expect(activate).not.toHaveBeenCalled();
  fireEvent.pointerLeave(target);
  fireEvent.click(target, { detail: 0 });
  expect(activate).toHaveBeenCalledTimes(1);
});

it('hides the Not This One corner while the original is held, and shows it again after', () => {
  const { container, target } = renderTile('ready', { offerSetAside: true });
  expect(container.querySelector('[data-project-doc-corner]')).not.toBeNull();
  fireEvent.pointerDown(target, { button: 0 });
  act(() => { vi.advanceTimersByTime(250); });
  expect(container.querySelector('[data-project-doc-draft-badge]')).not.toBeNull();
  expect(container.querySelector('[data-project-doc-corner]')).toBeNull();
  fireEvent.pointerUp(target);
  expect(container.querySelector('[data-project-doc-corner]')).not.toBeNull();
});

it('centres the unavailable-source badge so it never shares a corner', () => {
  const placeholder: LibraryDocumentRef = { ...photo, source: { kind: 'placeholder', reason: 'remote-pending' } as LibraryDocumentRef['source'] };
  const { container } = renderTile('none', {}, placeholder);
  const badge = container.querySelector('[data-project-doc-badge]');
  expect(badge?.className).toContain('left-1/2');
  expect(badge?.className).toContain('top-1/2');
  expect(badge?.className).toContain('truncate');
  expect(badge?.className).not.toContain('left-1.5');
});

it('keeps the bottom badges short: a number and one star, and "Edited" with no count', () => {
  const rated: LibraryDocumentRef = { ...photo, rating: 5 } as LibraryDocumentRef;
  const { container } = renderTile('none', { edited: true, edits: 3 }, rated);
  const rating = container.querySelector('[data-project-doc-rating-badge]');
  expect(rating?.querySelector('[aria-hidden="true"]')?.textContent).toBe('5★');
  const edited = container.querySelector('[data-project-doc-edits-badge]');
  expect(edited?.textContent).toBe('Edited');
  // Yellow on a tile means the photo needs the person; a rating is only a fact, so it shares the Edited pill's look.
  expect(rating?.className).not.toContain('warn');
  for (const look of ['bg-panel-raised', 'text-secondary', 'rounded-full']) {
    expect(rating?.className).toContain(look);
    expect(edited?.className).toContain(look);
  }
});
