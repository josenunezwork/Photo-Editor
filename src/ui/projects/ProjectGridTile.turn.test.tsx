// @vitest-environment jsdom
import { createRef } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { fakeRunJob } from './catalogue-flow/runJobFixture';
import { ProjectGridTile, type ProjectGridTileHost, type ProjectGridTileProps } from './ProjectGridTile';
import { PROJECT_GRID_COPY } from './projectGridCopy';

vi.mock('./useProjectPhotoLookStates', async importOriginal => ({
  ...await importOriginal<typeof import('./useProjectPhotoLookStates')>(),
  useProjectReadyDraft: (_project: string, _photo: string, ready: boolean) => ready ? 'blob:after-b' : null,
}));

const animate = vi.fn(() => ({ finished: new Promise<void>(() => {}) }));
let reduced = false;

beforeEach(() => {
  reduced = false;
  animate.mockClear();
  useAutomationJobsStore.setState({ jobs: [] });
  Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate });
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('reduce'), addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (Element.prototype as { animate?: unknown }).animate;
});

const photo: LibraryDocumentRef = { id: 'b', title: 'Photo b.png', width: 8, height: 6, layerCount: 1, thumbnail: 'data:image/png;base64,AAAA',
  addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-b' } };

function tile(lookState: ProjectGridTileProps['lookState']) {
  const host = createRef<ProjectGridTileHost>() as { current: ProjectGridTileHost | null };
  const pane = createRef<HTMLDivElement>() as { current: HTMLDivElement | null };
  return <ProjectGridTile host={host as ProjectGridTileProps['host']} photo={photo} projectId="project" pane={pane as ProjectGridTileProps['pane']}
    selected={false} searchHit={false} tabStop={false} working={false} selectionMode={false} square={false} thumbnailHeight={120}
    triageReason={undefined} preview={null} edited={false} edits={null} lookState={lookState} detailsOpen={false} details={null} />;
}
const run = (nextOrdinal: number, activeOrdinal: number | null, status: 'running' | 'paused' = 'running') =>
  act(() => useAutomationJobsStore.setState({ jobs: [fakeRunJob(['a', 'b', 'c'], { nextOrdinal, activeOrdinal }, status)] }));
const wipes = () => animate.mock.calls.filter(call => JSON.stringify((call as unknown[])[0]).includes('clipPath'));

describe('a tile turning to its After while the run goes on', () => {
  it('shows the After in place once its photo is settled and ready, wiping across because it watched the run', () => {
    const { container, rerender } = render(tile('none'));
    run(1, 1);
    expect(container.querySelector('[data-project-doc-draft]')).toBeNull();
    run(2, 2);
    rerender(tile('ready'));
    const after = container.querySelector<HTMLImageElement>('[data-project-doc-draft="b"]')!;
    expect(after.getAttribute('src')).toBe('blob:after-b');
    fireEvent.load(after);
    expect(wipes()).toHaveLength(1);
    expect(container.querySelector('[data-project-look-state="ready"]')).not.toBeNull();
  });

  it('under reduced motion ends at the final state at once: the After whole, the original hidden, nothing animated', () => {
    reduced = true;
    const { container, rerender } = render(tile('none'));
    run(1, 1);
    run(2, 2);
    rerender(tile('ready'));
    const after = container.querySelector<HTMLImageElement>('[data-project-doc-draft="b"]')!;
    fireEvent.load(after);
    expect(animate).not.toHaveBeenCalled();
    expect(after.className).not.toContain('clip-path');
    expect(after.className).not.toContain('opacity-0');
    expect(container.querySelector<HTMLImageElement>('[data-project-doc-thumbnail="b"]')!.className).toContain('opacity-0');
  });

  it('keeps the light on the tile through the moment between the run moving on and its result being read', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(tile('none'));
    run(1, 1);
    expect(container.querySelector('[data-project-run-edge]')).not.toBeNull();
    // The run has moved past this photo; the page has not read its result yet.
    run(2, 2);
    expect(container.querySelector('[data-project-run-edge]')).not.toBeNull();
    expect(container.querySelector('[data-project-run-state]')?.textContent).toBe(PROJECT_GRID_COPY.runStates.working);
    rerender(tile('ready'));
    expect(container.querySelector('[data-project-run-edge]')).toBeNull();
    expect(container.querySelector('[data-project-run-state]')).toBeNull();
    expect(container.querySelector('[data-project-look-state="ready"] [data-project-run-glyph="done"]')).not.toBeNull();
  });

  it('lets the light go after a moment when no result comes, and at once when the run stops or holds the photo', () => {
    vi.useFakeTimers();
    const first = render(tile('none'));
    run(1, 1);
    run(2, 2);
    act(() => { vi.advanceTimersByTime(1300); });
    expect(first.container.querySelector('[data-project-run-edge]')).toBeNull();
    first.unmount();
    const held = render(tile('none'));
    run(1, 1);
    run(2, 2);
    held.rerender(tile('needs-check'));
    expect(held.container.querySelector('[data-project-run-edge]')).toBeNull();
    expect(held.container.querySelector('[data-project-run-glyph="done"]')).toBeNull();
    held.unmount();
    const stopped = render(tile('none'));
    run(1, 1);
    run(1, null, 'paused');
    expect(stopped.container.querySelector('[data-project-run-edge]')).toBeNull();
    expect(stopped.container.querySelector('[data-project-run-state]')).toBeNull();
  });
});
