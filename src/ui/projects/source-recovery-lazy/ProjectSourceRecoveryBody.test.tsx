// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LifeBuoy } from 'lucide-react';
import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { START_HELD_AFTER_STOP_MS } from '@/ui/primitives/startHeldAfterStop';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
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

  it('shows Open Local Source as a quiet secondary button with an icon', () => {
    mount(review([row('b', 'confirmed')]));
    const open = screen.getByRole('button', { name: COPY.open });
    expect(open.className).toContain('bg-button-fill');
    expect(open.className).not.toContain('bg-action');
    expect(open.className).not.toContain('border');
    expect(open.querySelector('svg')).not.toBeNull();
  });

  it('puts the selected count left and the primary right in the footer', () => {
    mount(review([row('a', 'ready', true), row('b', 'ready', true)]));
    const footer = screen.getByTestId('source-recovery-footer');
    expect(footer.className).toContain('justify-between');
    expect(footer.firstElementChild?.textContent).toBe(COPY.selected(2));
    expect(footer.lastElementChild).toBe(screen.getByRole('button', { name: COPY.start }));
  });

  it('has one filled primary, borderless rows and a quiet pager', () => {
    const controller = mount(review([row('a', 'ready', true), row('b', 'confirmed')]));
    const primary = screen.getByRole('button', { name: COPY.start });
    expect(primary.className).toContain('bg-action');
    expect(primary.getAttribute('aria-disabled')).toBe('false');
    const quiet = [screen.getByRole('button', { name: COPY.previous }), screen.getByRole('button', { name: COPY.next })];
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

  it('starts no new read on a late press aimed at Stop', () => {
    vi.useFakeTimers();
    let view: SourceRecoveryView = { phase: 'running', rows: [row('a', 'running', true)], message: COPY.running, stopping: false };
    let changed = () => {};
    const controller = { getSnapshot: () => view, subscribe: (listener: () => void) => { changed = listener; return () => {}; },
      toggle: vi.fn(), run: vi.fn(), review: vi.fn(), stop: vi.fn(), open: vi.fn(), dispose: vi.fn() };
    render(<ProjectSourceRecoveryBody controller={controller as unknown as SourceRecoveryController} />);
    const footer = screen.getByTestId('source-recovery-footer');
    const stop = screen.getByRole('button', { name: COPY.stop });
    expect(footer.firstElementChild).toBe(stop);
    stop.focus();
    act(() => { view = { ...view, phase: 'settled', rows: [row('a', 'confirmed')] }; changed(); });
    const again = screen.getByRole('button', { name: COPY.review });
    expect(footer.lastElementChild).toBe(again);
    expect(document.activeElement).toBe(again);
    fireEvent.click(again);
    expect(controller.review).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(START_HELD_AFTER_STOP_MS); });
    fireEvent.click(again);
    expect(controller.review).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('shows the empty state inside a status region', () => {
    mount({ ...review([]), phase: 'settled', message: COPY.empty });
    expect(screen.getByRole('status').textContent).toContain(COPY.empty);
    expect(screen.queryByText(COPY.sourcesLabel)).toBeNull();
    expect(screen.getByRole('button', { name: COPY.review }).className).toContain('bg-action');
  });

  it('leaves the host Dialog footer as the only tinted band and pads nothing below the row', () => {
    const view = review([row('a', 'ready', true)]);
    const controller = { getSnapshot: () => view, subscribe: () => () => {}, toggle: vi.fn(), run: vi.fn(), review: vi.fn(), stop: vi.fn(), open: vi.fn(), dispose: vi.fn() };
    render(<TooltipProvider><Dialog open icon={LifeBuoy} title="Recover" subtitle="x"
      footer={<button className={DIALOG_CANCEL_BUTTON_CLASS} type="button">Close</button>} onOpenChange={() => {}}>
      <ProjectSourceRecoveryBody controller={controller as unknown as SourceRecoveryController} />
    </Dialog></TooltipProvider>);
    expect(screen.getByRole('dialog').querySelectorAll('.bg-dialog-footer').length).toBe(1);
    const footer = screen.getByTestId('source-recovery-footer');
    expect(footer.className).not.toContain('bg-dialog-footer');
    expect(footer.className).toContain('justify-between');
    expect(footer.parentElement?.className.split(/\s+/)).not.toContain('py-3');
  });

  it('keeps the running Stop button at the 44px dialog action height', () => {
    mount({ phase: 'running', rows: [row('a', 'running', true)], message: COPY.running, stopping: false });
    expect(screen.getByRole('button', { name: COPY.stop }).className).toContain('min-h-11');
  });
});
