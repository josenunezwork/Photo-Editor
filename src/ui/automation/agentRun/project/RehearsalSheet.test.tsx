// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  RehearsalSheet,
  REHEARSAL_SHEET_COPY_V1,
  rehearsalBeforeControlLabelV1,
  rehearsalExcludeLabelV1,
  rehearsalIncludeLabelV1,
  rehearsalPendingSentenceV1,
  rehearsalProgressSentenceV1,
  rehearsalShouldAnnounceV1,
  rehearsalTileFigureLabelV1,
} from './RehearsalSheet';
import type {
  ProjectLookRehearsalHostV1,
  ProjectLookRehearsalStateV1,
  ProjectLookRehearsalTileV1,
} from './agentProjectRehearsalHost';

afterEach(cleanup);

function tile(overrides: Partial<ProjectLookRehearsalTileV1> = {}): ProjectLookRehearsalTileV1 {
  return {
    documentRefId: 'doc-a',
    title: 'sunset.png',
    status: 'ready',
    afterUrl: 'blob:after-a',
    ...overrides,
  };
}

function fakeHost(state: Partial<ProjectLookRehearsalStateV1> = {}): ProjectLookRehearsalHostV1 & {
  readonly excluded: string[];
  readonly included: string[];
} {
  const excluded: string[] = [];
  const included: string[] = [];
  let current: ProjectLookRehearsalStateV1 = {
    generation: 1,
    status: 'running',
    done: 1,
    total: 2,
    tiles: [tile(), tile({ documentRefId: 'doc-b', title: 'harbour.png', status: 'pending', afterUrl: null })],
    ...state,
  };
  const listeners = new Set<(next: ProjectLookRehearsalStateV1) => void>();
  return {
    excluded,
    included,
    start: vi.fn(),
    exclude: (documentRefId) => {
      excluded.push(documentRefId);
      current = {
        ...current,
        total: current.total - 1,
        tiles: current.tiles.map((entry) => entry.documentRefId === documentRefId
          ? { ...entry, status: 'excluded', afterUrl: null }
          : entry),
      };
      for (const listener of listeners) listener(current);
    },
    include: (documentRefId) => {
      included.push(documentRefId);
      current = {
        ...current,
        total: current.total + 1,
        tiles: current.tiles.map((entry) => entry.documentRefId === documentRefId
          ? { ...entry, status: 'pending' }
          : entry),
      };
      for (const listener of listeners) listener(current);
    },
    release: vi.fn(),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getState: () => current,
  };
}

describe('rehearsalShouldAnnounceV1', () => {
  it('speaks at the first tile, every fourth, and completion only', () => {
    expect(rehearsalShouldAnnounceV1(1, 10)).toBe(true);
    expect(rehearsalShouldAnnounceV1(2, 10)).toBe(false);
    expect(rehearsalShouldAnnounceV1(3, 10)).toBe(false);
    expect(rehearsalShouldAnnounceV1(4, 10)).toBe(true);
    expect(rehearsalShouldAnnounceV1(10, 10)).toBe(true);
    expect(rehearsalShouldAnnounceV1(0, 0)).toBe(false);
  });
});

describe('RehearsalSheet', () => {
  const thumbnails = { 'doc-a': 'data:image/png;base64,BEFORE-A', 'doc-b': null };

  it('renders one labelled figure per target with the progress sentence', () => {
    render(<RehearsalSheet beforeThumbnails={thumbnails} host={fakeHost()} />);

    expect(screen.getByText(rehearsalProgressSentenceV1(1, 2))).toBeTruthy();
    expect(screen.getByLabelText(rehearsalTileFigureLabelV1('sunset.png'))).toBeTruthy();
    expect(screen.getByLabelText(rehearsalTileFigureLabelV1('harbour.png'))).toBeTruthy();
    expect(screen.getByText(rehearsalPendingSentenceV1('harbour.png'))).toBeTruthy();
    expect(screen.getByTestId('agent-run-rehearsal-footer').textContent)
      .toBe(REHEARSAL_SHEET_COPY_V1.footer);
  });

  it('gives every hover affordance a labelled, pressed, tappable twin', () => {
    render(<RehearsalSheet beforeThumbnails={thumbnails} host={fakeHost()} />);

    const before = screen.getByLabelText(rehearsalBeforeControlLabelV1('sunset.png'));
    expect(before.getAttribute('type')).toBe('button');
    expect(before.getAttribute('aria-pressed')).toBe('false');
    expect(before.className).toContain('min-h-11');
    expect(screen.getByTestId('agent-run-rehearsal-tile-doc-a').querySelector('img')?.getAttribute('src'))
      .toBe('blob:after-a');

    fireEvent.click(before);

    expect(screen.getByLabelText(rehearsalBeforeControlLabelV1('sunset.png')).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('agent-run-rehearsal-tile-doc-a').querySelector('img')?.getAttribute('src'))
      .toBe(thumbnails['doc-a']);
  });

  it('exclusion is a labelled button that narrows the count and can be undone', () => {
    const host = fakeHost();
    render(<RehearsalSheet beforeThumbnails={thumbnails} host={host} />);

    fireEvent.click(screen.getByLabelText(rehearsalExcludeLabelV1('sunset.png')));

    expect(host.excluded).toEqual(['doc-a']);
    expect(screen.getByText(rehearsalProgressSentenceV1(1, 1))).toBeTruthy();
    expect(screen.getByTestId('agent-run-rehearsal-tile-doc-a').getAttribute('data-tile-status')).toBe('excluded');

    fireEvent.click(screen.getByLabelText(rehearsalIncludeLabelV1('sunset.png')));

    expect(host.included).toEqual(['doc-a']);
    expect(screen.getByText(rehearsalProgressSentenceV1(1, 2))).toBeTruthy();
  });

  it('renders the honest unavailable sentence and no grid after context loss', () => {
    render(<RehearsalSheet
      beforeThumbnails={thumbnails}
      host={fakeHost({ status: 'unavailable', done: 0, total: 0, tiles: [] })}
    />);

    expect(screen.getByTestId('agent-run-rehearsal-unavailable').textContent)
      .toBe(REHEARSAL_SHEET_COPY_V1.unavailable);
    expect(screen.queryByTestId('agent-run-rehearsal-grid')).toBeNull();
    // The footer still says the run is exact: the rollout remains available.
    expect(screen.getByTestId('agent-run-rehearsal-footer').textContent).toBe(REHEARSAL_SHEET_COPY_V1.footer);
  });

  it('announces at settled batches through the caller, not through a region of its own', () => {
    const announce = vi.fn();
    const host = fakeHost({ done: 1, total: 2 });
    const { container } = render(
      <RehearsalSheet beforeThumbnails={thumbnails} host={host} onAnnounce={announce} />,
    );

    expect(announce).toHaveBeenCalledWith(rehearsalProgressSentenceV1(1, 2));
    // No live region is mounted here; the surface that owns one is told instead.
    expect(container.querySelector('[aria-live]')).toBeNull();
  });

  it('disables the before toggle when no thumbnail exists, with the label still readable', () => {
    render(<RehearsalSheet beforeThumbnails={{ 'doc-a': null, 'doc-b': null }} host={fakeHost()} />);

    const before = screen.getByLabelText(rehearsalBeforeControlLabelV1('harbour.png'));
    expect((before as HTMLButtonElement).disabled).toBe(true);
    // A disabled control keeps adjacent explanatory text; colour carries nothing.
    expect(within(screen.getByTestId('agent-run-rehearsal-tile-doc-b')).getByText(rehearsalPendingSentenceV1('harbour.png'))).toBeTruthy();
  });
});
