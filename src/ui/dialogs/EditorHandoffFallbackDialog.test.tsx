// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { EditorHandoffFallbackDialog } from './EditorHandoffFallbackDialog';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderDialog(overrides: Partial<Parameters<typeof EditorHandoffFallbackDialog>[0]> = {}) {
  const onCopyAgain = vi.fn();
  const onDownload = vi.fn();
  const onOpenChange = vi.fn();
  const props = {
    onCopyAgain,
    onDownload,
    onOpenChange,
    open: true,
    text: 'Editor handoff pack\nSections: Workspace, Document status',
    ...overrides,
  };

  render(
    <TooltipProvider>
      <EditorHandoffFallbackDialog {...props} />
    </TooltipProvider>,
  );

  return { onCopyAgain, onDownload, onOpenChange };
}

describe('EditorHandoffFallbackDialog', () => {

  it('moves initial focus from the header close button to the primary Copy Again action', () => {
    renderDialog();

    const copyAgain = screen.getByRole('button', { name: 'Copy Again' });
    const headerClose = screen.getByRole('button', { name: 'Close Full Editor Report dialog' });

    expect(document.activeElement).toBe(copyAgain);
    expect(document.activeElement).not.toBe(headerClose);
  });

  it('wires Copy Again, Save Text, Close, and Escape callbacks cleanly', async () => {
    const user = userEvent.setup();
    const { onCopyAgain, onDownload, onOpenChange } = renderDialog();

    await user.click(screen.getByRole('button', { name: 'Copy Again' }));
    expect(onCopyAgain).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Save Text' }));
    expect(onDownload).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);

    onOpenChange.mockClear();
    await user.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
