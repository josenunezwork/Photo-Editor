// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LocalSegmentationSourceBinding } from '@/lib/automation/spatial/localSegmentation';
import { TooltipProvider } from '@/ui/primitives';
import { LocalSegmentationSelectionDialog } from './LocalSegmentationSelectionDialog';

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
  it('lets the person cancel after opening the local review without applying selection or mask work', async () => {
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

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onAccept).not.toHaveBeenCalled();
  });
});
