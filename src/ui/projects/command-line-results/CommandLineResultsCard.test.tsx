// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { CommandLineResultsCard } from './CommandLineResultsCard';
import { COMMAND_LINE_RESULTS_COPY as COPY } from './commandLineResultsCopy';
import { COMMAND_LINE_REVIEW_TEXT } from './commandLineResultsText';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useLibraryStore.setState({ projects: [] });
});

function renderCard(props: Partial<React.ComponentProps<typeof CommandLineResultsCard>> = {}) {
  const onClose = props.onClose ?? vi.fn();
  const onOpenFile = 'onOpenFile' in props ? props.onOpenFile! : vi.fn().mockResolvedValue(undefined);
  const writeClipboard = props.writeClipboard ?? vi.fn().mockResolvedValue(undefined);
  render(
    <TooltipProvider>
      <CommandLineResultsCard onClose={onClose} onOpenFile={onOpenFile} open writeClipboard={writeClipboard} />
    </TooltipProvider>,
  );
  return { onClose, onOpenFile, writeClipboard };
}

describe('CommandLineResultsCard', () => {

  it('copies exactly the constant once and reads Copied, then resets after 2 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { writeClipboard } = renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Copy the Command' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy());
    expect(writeClipboard).toHaveBeenCalledTimes(1);
    expect(writeClipboard).toHaveBeenCalledWith(COMMAND_LINE_REVIEW_TEXT);
    await vi.advanceTimersByTimeAsync(2100);
    expect(screen.getByRole('button', { name: 'Copy the Command' })).toBeTruthy();
  });

  it('shows the fallback sentence when the clipboard refuses', async () => {
    renderCard({ writeClipboard: vi.fn().mockRejectedValue(new Error('no')) });
    fireEvent.click(screen.getByRole('button', { name: 'Copy the Command' }));
    await waitFor(() => expect(screen.getByText('Couldn’t copy. Select the command and copy it.')).toBeTruthy());
  });

  it('closes the dialog, then calls Open File, once each', () => {
    const order: string[] = [];
    const onClose = vi.fn(() => { order.push('close'); });
    const onOpenFile = vi.fn(() => { order.push('open'); return Promise.resolve(); });
    renderCard({ onClose, onOpenFile });
    fireEvent.click(screen.getByRole('button', { name: 'Open File…' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenFile).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['close', 'open']);
  });

  it('keeps the Copy label width reserved and the well selectable', async () => {
    renderCard();
    const label = screen.getByRole('button', { name: 'Copy the Command' }).querySelector('[data-reserve]')!;
    fireEvent.click(screen.getByRole('button', { name: 'Copy the Command' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy());
    expect(label.getAttribute('data-reserve')).toBe(COPY.copy);
    const well = document.querySelector('[data-project-command-line-results-command]')!;
    expect(well.className).toContain('bg-inset');
    expect(well.className).toContain('select-all');
  });

  it('never shows or copies anything from a project', async () => {
    const sentinel = 'ZZ-LOCAL-ONLY';
    useLibraryStore.setState({
      projects: [{ id: 'p1', name: sentinel, documents: [{ id: 'd1', name: sentinel, title: sentinel }] }] as never,
    });
    const { writeClipboard } = renderCard();
    expect(document.body.textContent).not.toContain(sentinel);
    fireEvent.click(screen.getByRole('button', { name: 'Copy the Command' }));
    await waitFor(() => expect(writeClipboard).toHaveBeenCalled());
    expect(String((writeClipboard as ReturnType<typeof vi.fn>).mock.calls[0][0])).not.toContain(sentinel);
  });
});
