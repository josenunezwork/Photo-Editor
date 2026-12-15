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
  it('has one filled primary, borderless rows and a quiet pager', () => {
    const controller = mount(review([row('a', 'ready', true), row('b', 'confirmed')]));
    const primary = screen.getByRole('button', { name: COPY.start });
    expect(primary.className).toContain('bg-action');
    expect(primary.getAttribute('aria-disabled')).toBe('false');
    const quiet = [screen.getByRole('button', { name: COPY.previous }), screen.getByRole('button', { name: COPY.next }), screen.getByRole('button', { name: COPY.open })];
    for (const button of quiet) {
      expect(button.className).not.toContain('border');
      expect(button.className).not.toContain('bg-action');
      expect(button.className).toContain('text-secondary');
    }
    const item = screen.getByText('Sample a').closest('li');
    expect(item?.className).toContain('bg-control-fill');
    expect(item?.className).not.toContain('border');
    expect(screen.getByText(COPY.sourcesLabel).className).toContain('text-[11px]');
    fireEvent.click(primary);
    expect(controller.run).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('checkbox', { name: COPY.choose('Sample a') }));
    expect(controller.toggle).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: COPY.open }));
    expect(controller.open).toHaveBeenCalledTimes(1);
  });

  it('keeps the primary inert when nothing is selected', () => {
    const controller = mount(review([row('a', 'ready', false)]));
    const primary = screen.getByRole('button', { name: COPY.start });
    expect(primary.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(primary);
    expect(controller.run).not.toHaveBeenCalled();
  });

  it('demotes Stop to a quiet button while running', () => {
    const controller = mount({ phase: 'running', rows: [row('a', 'running', true)], message: COPY.running, stopping: false });
    const stop = screen.getByRole('button', { name: COPY.stop });
    expect(stop.className).not.toContain('bg-action');
    fireEvent.click(stop);
    expect(controller.stop).toHaveBeenCalledTimes(1);
  });

  it('shows the empty state inside a status region', () => {
    mount({ ...review([]), phase: 'settled', message: COPY.empty });
    expect(screen.getByRole('status').textContent).toContain(COPY.empty);
    expect(screen.queryByText(COPY.sourcesLabel)).toBeNull();
    expect(screen.getByRole('button', { name: COPY.review }).className).toContain('bg-action');
  });
});
