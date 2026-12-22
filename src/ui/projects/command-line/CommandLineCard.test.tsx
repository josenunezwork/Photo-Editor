// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { CommandLineCard } from './CommandLineCard';
import { COMMAND_LINE_COPY as COPY } from './commandLineCopy';
import { COMMAND_LINE_RUN_TEXT } from './commandLineText';

const SENTINEL = 'ZZ-LOCAL-ONLY';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useLibraryStore.setState({ projects: [] });
});

function renderCard(writeClipboard: (text: string) => Promise<void>) {
  return render(
    <TooltipProvider>
      <CommandLineCard open onClose={() => undefined} writeClipboard={writeClipboard} />
    </TooltipProvider>,
  );
}

describe('CommandLineCard', () => {
  it('shows its words exactly', () => {
    renderCard(vi.fn().mockResolvedValue(undefined));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByText(COPY.title)).toBeTruthy();
    for (const line of [COPY.stepSave, COPY.placeholders, COPY.reads, COPY.writes, COPY.sends, COPY.nothingFromProject]) {
      expect(screen.getByText(line)).toBeTruthy();
    }
    for (const label of [COPY.readsLabel, COPY.writesLabel, COPY.sendsLabel]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.getByText(COPY.stepRun, { exact: false })).toBeTruthy();
    expect(screen.getByText(COMMAND_LINE_RUN_TEXT).tagName).toBe('CODE');
  });

  it('has one quiet Close in the footer and a filled Copy right under the well', () => {
    renderCard(vi.fn().mockResolvedValue(undefined));
    const footerButtons = document.querySelectorAll('[data-command-line-footer] button');
    expect(footerButtons).toHaveLength(1);
    expect(footerButtons[0].textContent).toBe(COPY.close);
    const well = document.querySelector('[data-command-line-text]')!;
    expect(well.nextElementSibling?.querySelector('[data-command-line-copy]')).toBeTruthy();
    expect(well.className).toContain('bg-inset');
    expect(well.className).toContain('select-all');
  });

  it('keeps the idle label reserved after a copy', async () => {
    renderCard(vi.fn().mockResolvedValue(undefined));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: COPY.copy }));
    });
    const label = screen.getByRole('button', { name: COPY.copied }).querySelector('[data-reserve]')!;
    expect(label.getAttribute('data-reserve')).toBe(COPY.copy);
  });

  it('copies exactly the command once and reads Copied for two seconds', async () => {
    vi.useFakeTimers();
    const writeClipboard = vi.fn().mockResolvedValue(undefined);
    renderCard(writeClipboard);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: COPY.copy }));
    });
    expect(writeClipboard).toHaveBeenCalledTimes(1);
    expect(writeClipboard).toHaveBeenCalledWith(COMMAND_LINE_RUN_TEXT);
    expect(screen.getByRole('button', { name: COPY.copied })).toBeTruthy();
    await act(async () => {
      vi.advanceTimersByTime(2100);
    });
    expect(screen.getByRole('button', { name: COPY.copy })).toBeTruthy();
  });

  it('says so and selects the command when the clipboard refuses', async () => {
    renderCard(vi.fn().mockRejectedValue(new Error('denied')));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: COPY.copy }));
    });
    expect(screen.getByText(COPY.copyFailed)).toBeTruthy();
    expect(window.getSelection()?.toString()).toBe(COMMAND_LINE_RUN_TEXT);
  });

  it('knows nothing of the project in the tree', async () => {
    useLibraryStore.setState({
      projects: [{ id: 'p1', name: SENTINEL, documents: [{ id: 'd1', name: SENTINEL, title: SENTINEL }] }] as never,
    });
    const writeClipboard = vi.fn().mockResolvedValue(undefined);
    renderCard(writeClipboard);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: COPY.copy }));
    });
    expect(document.body.textContent).not.toContain(SENTINEL);
    expect(writeClipboard.mock.calls.flat().join('')).not.toContain(SENTINEL);
  });
});
