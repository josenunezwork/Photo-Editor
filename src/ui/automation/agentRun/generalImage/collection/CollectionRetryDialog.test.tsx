// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { CollectionRetryDialog } from './CollectionRetryDialog';
import { COLLECTION_COPY as COPY } from './collectionCopy';

afterEach(cleanup);
describe('uncertain delivery retry cancellation', () => {
  it('keeps a reachable enabled Stop action inside the modal while a write is pending', () => {
    const stop = vi.fn(); const confirm = vi.fn(); const close = vi.fn();
    render(<TooltipProvider><CollectionRetryDialog open busy fileName="new-output.png" onStop={stop} onConfirm={confirm} onClose={close} /></TooltipProvider>);
    expect((screen.getByRole('button', { name: COPY.retryConfirm }) as HTMLButtonElement).disabled).toBe(true);
    const button = screen.getByRole('button', { name: COPY.stopWrite }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(stop).toHaveBeenCalledOnce();
    expect(confirm).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });
  it('opens with the ask-toned header tile', () => {
    render(<TooltipProvider><CollectionRetryDialog open busy={false} fileName="new-output.png" onStop={vi.fn()} onConfirm={vi.fn()} onClose={vi.fn()} /></TooltipProvider>);
    expect(screen.getByRole('dialog').querySelector('[data-dialog-icon-tile="ask"]')).not.toBeNull();
  });
  it('keeps cancellation separate from write confirmation before dispatch', () => {
    const stop = vi.fn(); const close = vi.fn(); const confirm = vi.fn();
    render(<TooltipProvider><CollectionRetryDialog open busy={false} fileName="new-output.png" onStop={stop} onConfirm={confirm} onClose={close} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: COPY.cancel }));
    expect(close).toHaveBeenCalledOnce(); expect(stop).not.toHaveBeenCalled(); expect(confirm).not.toHaveBeenCalled();
  });
});
