// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ExportWidthSetOwner, type ExportWidthSetContext } from './ExportWidthSetOwner';
import { EXPORT_WIDTH_SET_OWNER_COPY as COPY } from './exportWidthSetOwnerCopy';
import type { ExportQueueDraft } from './exportWorkspaceModel';

vi.mock('@/ui/dialogs/export-size-set-lazy/ExportWidthSetReview', () => ({
  ExportWidthSetReview: () => <section>Review</section>,
}));

afterEach(() => {
  cleanup();
});

const visit = { active: true };
const queue: ExportQueueDraft = { activeId: 1, items: [{ id: 1, included: true, scale: 1, suffix: '' }], nextId: 2 };

function makeContext(overrides: Partial<ExportWidthSetContext> = {}): ExportWidthSetContext {
  return {
    visit, review: null, queue, scope: 'document', width: 1000, height: 500, fileName: 'photo', format: 'png',
    unavailableReason: null, isLive: () => true, ...overrides,
  };
}

function setup() {
  let current = makeContext();
  const ui = (context: ExportWidthSetContext) => <ExportWidthSetOwner context={context} getCurrent={() => current} onApply={() => null}>
    {(launcher) => launcher}
  </ExportWidthSetOwner>;
  const view = render(ui(current));
  const rerender = (context: ExportWidthSetContext) => {
    current = context;
    view.rerender(ui(context));
  };
  return { rerender };
}

function goStale(rerender: (context: ExportWidthSetContext) => void) {
  fireEvent.click(screen.getByRole('button', { name: COPY.launch }));
  expect(screen.getByRole('status').textContent).toBe(COPY.loading);
  // The export settings change while the review is still loading.
  const staleContext = makeContext({ fileName: 'renamed' });
  rerender(staleContext);
  expect(screen.getByRole('status').textContent).toBe(COPY.stale);
  return staleContext;
}

describe('ExportWidthSetOwner status line', () => {
  it('shows the unavailable reason over the stale copy', async () => {
    const { rerender } = setup();
    goStale(rerender);
    rerender(makeContext({ fileName: 'renamed', unavailableReason: COPY.pending }));
    expect(screen.getByRole('status').textContent).toBe(COPY.pending);
    expect(screen.getByRole('button', { name: COPY.launch }).getAttribute('aria-disabled')).toBe('true');
    await Promise.resolve();
    expect(screen.queryByText('Review')).toBeNull();
  });

  it('clears the stale copy once a new live context arrives', () => {
    const { rerender } = setup();
    goStale(rerender);
    rerender(makeContext({ fileName: 'renamed again' }));
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('keeps the stale copy while the context that made it stale is unchanged', () => {
    const { rerender } = setup();
    const staleContext = goStale(rerender);
    rerender(staleContext);
    expect(screen.getByRole('status').textContent).toBe(COPY.stale);
  });
});
