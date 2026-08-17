// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LocalSegmentationSourceBinding } from '@/lib/automation/spatial/localSegmentation';
import { TooltipProvider } from '@/ui/primitives';
import { LocalSegmentationSelectionDialog } from './segmentation-lazy/LocalSegmentationSelectionDialog';

afterEach(cleanup);

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

Object.defineProperty(globalThis, 'ResizeObserver', { value: ResizeObserverMock, writable: true });

function binding(): LocalSegmentationSourceBinding {
  return {
    source: {}, document: {}, documentId: 'document-1', revision: 1, generation: 1,
    sourceDigest: 'a'.repeat(64), width: 3, height: 1,
  };
}

describe('LocalSegmentationSelectionDialog cancellation', () => {
  it('moves focus to Generate, returns it after Cancel, and applies no selection or mask work', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const onAccept = vi.fn(() => true);
    render(
      <TooltipProvider>
        <LocalSegmentationSelectionDialog
          binding={binding()}
          initialKind="subject"
          onAccept={onAccept}
          onOpenChange={onOpenChange}
          open={true}
          rgba={new Uint8Array(12).fill(255)}
        />
      </TooltipProvider>,
    );

    const generate = screen.getByRole('button', { name: 'Generate Locally' });
    await waitFor(() => expect(document.activeElement).toBe(generate));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onAccept).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(generate));
  });

  it('disposes the dialog through Escape without applying reviewed selection work', async () => {
    const user = userEvent.setup(); const onOpenChange = vi.fn(); const onAccept = vi.fn(() => true);
    render(<TooltipProvider><LocalSegmentationSelectionDialog binding={binding()} initialKind="subject" onAccept={onAccept} onOpenChange={onOpenChange} open rgba={new Uint8Array(12).fill(255)} /></TooltipProvider>);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Generate Locally' })));
    await user.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onAccept).not.toHaveBeenCalled();
  });
});
