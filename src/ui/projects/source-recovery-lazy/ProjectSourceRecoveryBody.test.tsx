// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectSourceRecoveryBody } from './ProjectSourceRecoveryBody';
import { SOURCE_RECOVERY_COPY as COPY } from './sourceRecoveryCopy';
import type { SourceRecoveryController } from './sourceRecoveryCoordinator';
import type { SourceRecoveryRow, SourceRecoveryView } from './sourceRecoveryModel';

afterEach(cleanup);

const row = (id: string, status: SourceRecoveryRow['status'], selected = false): SourceRecoveryRow => ({
  selected, status,
  target: { id, title: `Sample ${id}`, addedAt: 1, width: 10, height: 10, layerCount: 1, reason: 'remote-pending', reviewable: true },
});

function mount(view: SourceRecoveryView) {
  const controller = {
    getSnapshot: () => view, subscribe: () => () => {},
    toggle: vi.fn(), run: vi.fn(), review: vi.fn(), stop: vi.fn(), open: vi.fn(), dispose: vi.fn(),
  };
  render(<ProjectSourceRecoveryBody controller={controller as unknown as SourceRecoveryController} />);
  return controller;
}
const review = (rows: SourceRecoveryRow[]): SourceRecoveryView => ({ phase: 'review', rows, message: COPY.reviewReady, stopping: false });

describe('ProjectSourceRecoveryBody', () => {
  it('folds the two long caveats into a collapsed About recovery disclosure', () => {
    mount(review([row('a', 'ready', true)]));
    expect(screen.getByRole('status').textContent).toBe(COPY.reviewReady);
    const details = screen.getByText(COPY.aboutRecovery).closest('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details.textContent).toContain(COPY.description);
    expect(details.textContent).toContain(COPY.stopHelp);
    expect(screen.getByText(COPY.reviewReady).closest('details')).toBeNull();
  });

  it('keeps the primary inert when nothing is selected', () => {
    const controller = mount(review([row('a', 'ready', false)]));
    const primary = screen.getByRole('button', { name: COPY.start });
    expect(primary.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(primary);
    expect(controller.run).not.toHaveBeenCalled();
  });

  it('keeps the running Stop button at the 44px dialog action height', () => {
    mount({ phase: 'running', rows: [row('a', 'running', true)], message: COPY.running, stopping: false });
    expect(screen.getByRole('button', { name: COPY.stop }).className).toContain('min-h-11');
  });
});
